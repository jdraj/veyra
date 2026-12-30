import { anySolo, channelAudible, padAudible } from '../project/audible';
import { ChannelStrip } from './mixer/channel';
import { DelayBus, MasterBus, ReverbBus } from './mixer/effects';
import { InsertChain } from './mixer/inserts';
import { DrumSampler } from './instruments/sampler';
import { PolySynth } from './instruments/synth';
import { VioletSynth } from './instruments/violet/violet';
import { MultiSampler } from './instruments/multisampler';
import { instrumentInfo } from './instruments/recorded';
import { Scheduler, type EventSource, type SchedEvent } from './scheduler/scheduler';
import { WorkerClock } from './scheduler/clock';
import { MetronomeSource, type ClickEvent } from './transport/metronome';
import { PatternSource, type DrumHit, type PlayMode, type SynthNote } from './sequencer/patterns';
import { MidiClockSource } from './transport/midiClock';
import { AudioClipSource, type AudioClipStart } from './sequencer/audioClips';
import { PPQ, secondsPerTick, ticksPerBeat } from './transport/timing';
import type { SampledParams, SynthParams } from '../project/model';
import type { VioletParams } from '../project/violet';
import type { LoadedKit } from './samples';
import { audioClipTicks, defaultSampled, delayTicks, faderToGain, isInstrument, padOfKey, trackChannel, type Channel, type Project } from '../project/model';

type Instrument = PolySynth | VioletSynth | MultiSampler;

/**
 * The Veyra audio engine. The UI talks to the engine only through the public
 * methods below; it never touches audio nodes. The engine works with any
 * BaseAudioContext, so the same code plays live and renders offline (WAV
 * export and timing tests).
 */

export type EngineEvent =
  | { type: 'pad'; pad: number; velocity: number }
  | { type: 'notes'; notes: number[] }
  | { type: 'transport'; playing: boolean };

type Listener = (e: EngineEvent) => void;

const CHOKE_GROUPS: Record<string, number> = { 'hat-closed': 1, 'hat-open': 1 };

/** Clicking a sample plays at most this long, so a whole song never runs on with no way to stop it. */
export const PREVIEW_SECONDS = 5;
const PREVIEW_FADE_IN = 0.008;
const PREVIEW_FADE_OUT = 0.6;

const NO_LOOP = { enabled: false, start: 0, end: 0 };

export class Engine {
  readonly scheduler: Scheduler;
  readonly metronome: MetronomeSource;
  readonly patterns: PatternSource;
  readonly midiClock = new MidiClockSource();
  /**
   * Where MIDI clock bytes go. `time` is the audio-clock time the byte should
   * take effect; the UI layer converts it for the MIDI port. Unset = no clock out.
   */
  midiOut: ((bytes: number[], time: number) => void) | null = null;
  private readonly master: ChannelStrip;
  private readonly masterBus: MasterBus;
  private readonly reverb: ReverbBus;
  private readonly delay: DelayBus;
  private readonly strips = new Map<string, ChannelStrip>();
  private readonly drums: DrumSampler;
  private readonly padChains: InsertChain[] = [];
  /** One gain per drum sound, after its effects, to mute and solo it on its own. */
  private readonly padGates: GainNode[] = [];
  private readonly instruments = new Map<string, Instrument>();
  private readonly sends: { reverb: AudioNode; delay: AudioNode };
  /** Which channel your keyboard plays: an instrument channel id or `drums:<pad>`. */
  private liveKey = '';
  /** Counts instrument previews, so one that loads late does not play over a newer one. */
  private previewCount = 0;
  private readonly livePads = new Map<number, (t: number) => void>();
  private readonly clickOut: GainNode;
  private readonly previewOut: GainNode;
  /** Samples on the timeline play through here into the master. */
  private readonly audioOut: GainNode;
  private readonly audioClips: AudioClipSource;
  private readonly audioPlaying = new Set<AudioBufferSourceNode>();
  private readonly clicks: { accent: AudioBuffer; normal: AudioBuffer };
  /** While recording audio the loop is ignored, so a take lands on the timeline in one piece. */
  ignoreLoop = false;
  /** Where the latest playback started: this tick sounds (is scheduled) at this audio time. */
  lastStart = { tick: 0, time: 0 };
  private readonly listeners = new Set<Listener>();
  private readonly pending = new Set<ReturnType<typeof setTimeout>>();
  private clock: WorkerClock | null = null;
  private project: Project;
  private stoppedTick = 0;
  private playStartTick = 0;
  private previewSrc: AudioBufferSourceNode | null = null;
  private previewAmp: GainNode | null = null;
  private previewStop: ((t: number) => void) | null = null;

  constructor(readonly ctx: BaseAudioContext, project: Project, private readonly kit: LoadedKit, private readonly live = true) {
    this.project = project;
    this.masterBus = new MasterBus(ctx, ctx.destination);
    this.master = new ChannelStrip(ctx, this.masterBus.input);
    this.reverb = new ReverbBus(ctx, this.master.input);
    this.delay = new DelayBus(ctx, this.master.input);
    this.sends = { reverb: this.reverb.input, delay: this.delay.input };
    this.strips.set('drums', new ChannelStrip(ctx, this.master.input, this.sends));
    this.drums = new DrumSampler(ctx, this.strips.get('drums')!.input);
    this.drums.pads.forEach((_, i) => {
      const gate = ctx.createGain();
      gate.gain.value = padAudible(project, i) ? 1 : 0;
      gate.connect(this.strips.get('drums')!.input);
      this.padGates[i] = this.drums.padOutputs[i] = gate;
    });

    // The click goes straight to the speakers: never into the mix or an export.
    this.clickOut = ctx.createGain();
    this.clickOut.gain.value = 0.5;
    this.clickOut.connect(ctx.destination);
    this.previewOut = ctx.createGain();
    this.previewOut.gain.value = 0.8;
    this.previewOut.connect(ctx.destination);
    this.clicks = { accent: makeClick(ctx, 1600), normal: makeClick(ctx, 1000) };

    this.metronome = new MetronomeSource(() => this.project.timeSignature);
    this.patterns = new PatternSource(() => this.project);
    this.audioOut = ctx.createGain();
    this.audioOut.gain.value = anySolo(project) ? 0 : 1;
    this.audioOut.connect(this.master.input);
    this.audioClips = new AudioClipSource(() => this.project, () => this.patterns.mode);
    const sources: EventSource[] = [this.metronome, this.patterns, this.audioClips, this.midiClock];
    this.scheduler = new Scheduler({
      now: () => ctx.currentTime,
      tempo: () => this.project.tempo,
      loop: () => (this.ignoreLoop ? NO_LOOP : this.patterns.mode === 'pattern' ? this.patterns.patternLoop() : this.project.loop),
      sources: () => sources,
      dispatch: (ev, time) => this.dispatch(ev, time),
    });
    this.applyProject(project);
  }

  // ---------- project sync ----------

  /** Bring every sound setting in line with the project. Cheap; call on every change. */
  applyProject(p: Project): void {
    this.project = p;
    this.master.setGain(faderToGain(p.master.volume));
    this.masterBus.setLimiter(p.master.limiter);
    this.reverb.setDecay(p.fx.reverb.decay);
    this.delay.set(delayTicks(p.fx.delay.division) * secondsPerTick(p.tempo), p.fx.delay.feedback, p.fx.delay.tone);
    // Samples without a channel can't be soloed, so a solo silences them like everything else.
    this.audioOut.gain.setTargetAtTime(anySolo(p) ? 0 : 1, this.ctx.currentTime, 0.01);
    this.syncChannels(p.channels);
    for (const ch of p.channels) {
      const strip = this.strips.get(ch.id);
      if (!strip) continue;
      strip.setGain(faderToGain(ch.volume));
      strip.setPan(ch.pan);
      strip.setAudible(channelAudible(p, ch));
      strip.setEq(ch.eq);
      strip.setComp(ch.comp);
      strip.setSends(ch.sends.reverb, ch.sends.delay);
      strip.setEffects(ch.effects, secondsPerTick(p.tempo) * PPQ);
      if (ch.kind === 'drums') {
        ch.pads.forEach((pad, i) => {
          const s = this.kit.sounds.get(pad.soundId);
          const audible = padAudible(p, i);
          this.padGates[i].gain.setTargetAtTime(audible ? 1 : 0, this.ctx.currentTime, 0.01);
          this.drums.pads[i] = { buffer: s?.buffer ?? null, gain: pad.gain, chokeGroup: CHOKE_GROUPS[pad.soundId], pitch: pad.pitch ?? 0, env: pad.env, eq: pad.eq, silent: !audible };
          // A sound with its own effects gets its own chain, made the first time it needs one.
          if (pad.effects?.length || this.padChains[i]) {
            const chain = this.padChains[i] ??= this.newPadChain(i, this.padGates[i]);
            chain.set(pad.effects ?? [], secondsPerTick(p.tempo) * PPQ);
          }
        });
      } else {
        const inst = this.instruments.get(ch.id);
        if (ch.kind === 'synth' && inst instanceof PolySynth) inst.setParams(ch.synth);
        else if (ch.kind === 'violet' && inst instanceof VioletSynth) inst.setParams(ch.violet, p.tempo);
        else if (ch.kind === 'sampled' && inst instanceof MultiSampler) {
          inst.setInstrument(ch.instrumentId);
          inst.setParams(ch.params);
        }
      }
    }
  }

  /** Create strips and instruments for new channels; remove those of deleted ones. */
  private syncChannels(channels: Channel[]): void {
    const ids = new Set(channels.map((c) => c.id));
    for (const [id, strip] of this.strips) {
      if (id === 'drums' || ids.has(id)) continue;
      this.instruments.get(id)?.dispose();
      this.instruments.delete(id);
      strip.dispose();
      this.strips.delete(id);
    }
    for (const ch of channels) {
      if (ch.kind === 'drums') continue;
      let strip = this.strips.get(ch.id);
      if (!strip) {
        strip = new ChannelStrip(this.ctx, this.master.input, this.sends);
        this.strips.set(ch.id, strip);
      }
      if (!isInstrument(ch)) continue; // an audio channel is just its strip
      const inst = this.instruments.get(ch.id);
      const wanted = ch.kind === 'synth' ? PolySynth : ch.kind === 'violet' ? VioletSynth : MultiSampler;
      if (inst instanceof wanted) continue;
      inst?.dispose();
      const created = ch.kind === 'synth'
        ? new PolySynth(this.ctx, strip.input, ch.synth)
        : ch.kind === 'violet' ? new VioletSynth(this.ctx, strip.input, ch.violet)
        : new MultiSampler(this.ctx, strip.input, ch.instrumentId, ch.params, this.live);
      this.instruments.set(ch.id, created);
      // Render the samples this channel's notes need now, rather than on the first note.
      if (created instanceof MultiSampler && this.live) {
        const id = ch.id;
        setTimeout(() => {
          const pitches = new Set<number>([48, 60, 72]);
          for (const pat of this.project.patterns) for (const n of pat.notes[id] ?? []) pitches.add(n.pitch);
          if (this.instruments.get(id) === created) created.warm(pitches);
        }, 0);
      }
    }
  }

  /** Get the instruments and the samples a project's notes need ready ahead of time (export, mix checks). */
  async loadInstruments(): Promise<void> {
    await Promise.all(this.project.channels.map((ch) => {
      const inst = this.instruments.get(ch.id);
      if (inst instanceof VioletSynth) return inst.ready;
      if (!(inst instanceof MultiSampler)) return undefined;
      const pitches = new Set<number>();
      for (const pat of this.project.patterns) for (const n of pat.notes[ch.id] ?? []) pitches.add(n.pitch);
      return inst.load(pitches);
    }));
  }

  /** Wait until every note scheduled so far has reached the audio thread (exports, before rendering). */
  async flush(): Promise<void> {
    await Promise.all([...this.instruments.values()].map((i) => (i instanceof VioletSynth ? i.flush() : undefined)));
  }

  /** Which channel your keyboard plays (an instrument channel id, or `drums:<pad>`). */
  setLiveChannel(key: string): void {
    if (key === this.liveKey) return;
    this.releaseLive();
    this.liveKey = key;
  }

  private get liveInstrument(): Instrument | undefined {
    return this.instruments.get(this.liveKey)
      ?? this.instruments.get(this.project.channels.find(isInstrument)?.id ?? '');
  }

  private releaseLive(): void {
    const t = this.ctx.currentTime;
    for (const inst of this.instruments.values()) for (const n of inst.activeNotes) inst.noteOff(n, t);
    for (const stop of this.livePads.values()) stop(t);
    this.livePads.clear();
  }

  // ---------- transport ----------

  get isPlaying(): boolean {
    return this.scheduler.isPlaying;
  }

  /** Start playback. `delay` (seconds) holds it back, e.g. for a count-in. */
  play(delay = 0): void {
    if (this.isPlaying) return;
    this.resume();
    this.playStartTick = this.stoppedTick;
    const startAt = this.ctx.currentTime + 0.05 + delay;
    this.lastStart = { tick: this.stoppedTick, time: startAt };
    if (this.midiClock.enabled) this.midiOut?.([0xfa], startAt); // Start
    this.scheduler.start(this.stoppedTick, startAt);
    this.startAudioClipsAt(this.stoppedTick, startAt);
    this.clock ??= new WorkerClock(() => this.scheduler.pump());
    this.clock.start();
    this.emit({ type: 'transport', playing: true });
  }

  /** Stop and return to where playback started. Stop while stopped (or paused) goes to the start. */
  stop(): void {
    this.stopPreview();
    if (!this.isPlaying) {
      this.stoppedTick = this.project.loop.enabled ? this.project.loop.start : 0;
      this.emit({ type: 'transport', playing: false });
      return;
    }
    this.halt(this.playStartTick);
  }

  /** Stop the sound but keep the playhead where it is, so play() carries on from there. */
  pause(): void {
    if (this.isPlaying) this.halt(Math.round(this.position));
  }

  /** End playback and leave the playhead at `tick`. */
  private halt(tick: number): void {
    this.scheduler.stop();
    this.clock?.stop();
    for (const id of this.pending) clearTimeout(id);
    this.pending.clear();
    this.drums.stopAll();
    this.stopAudioClips();
    for (const inst of this.instruments.values()) inst.stopScheduled();
    if (this.midiClock.enabled) this.midiOut?.([0xfc], this.ctx.currentTime); // Stop
    this.stoppedTick = tick;
    this.emit({ type: 'transport', playing: false });
  }

  togglePlay(): void {
    if (!this.isPlaying) this.play();
    // A microphone take ends here, so go back to where it started, ready to hear it.
    else if (this.ignoreLoop) this.stop();
    else this.pause();
  }

  /** Move the playhead. While playing, playback continues from the new spot. */
  setPosition(tick: number): void {
    const t = Math.max(0, Math.round(tick));
    if (this.isPlaying) {
      this.playStartTick = t;
      for (const inst of this.instruments.values()) inst.stopScheduled();
      this.drums.stopAll();
      this.stopAudioClips();
      this.lastStart = { tick: t, time: this.ctx.currentTime + 0.03 };
      this.scheduler.start(t, this.lastStart.time);
      this.startAudioClipsAt(t, this.lastStart.time);
    } else {
      this.stoppedTick = t;
    }
  }

  /** The tick you are hearing right now (accounts for output latency). */
  get position(): number {
    if (!this.isPlaying) return this.stoppedTick;
    return this.scheduler.positionAt(this.ctx.currentTime - this.outputLatency);
  }

  get playMode(): PlayMode {
    return this.patterns.mode;
  }

  /** Pattern mode loops the selected pattern; song mode plays the timeline. */
  setPlayMode(mode: PlayMode): void {
    if (mode === this.patterns.mode) return;
    this.patterns.mode = mode;
    const wasPlaying = this.isPlaying;
    if (wasPlaying) this.stop();
    this.stoppedTick = mode === 'song' && this.project.loop.enabled ? this.project.loop.start : 0;
    if (wasPlaying) this.play();
  }

  /** Send MIDI clock (and start/stop) through `midiOut` while playing. */
  setMidiClock(enabled: boolean): void {
    if (enabled === this.midiClock.enabled) return;
    this.midiClock.enabled = enabled;
    if (this.isPlaying) this.midiOut?.([enabled ? 0xfa : 0xfc], this.ctx.currentTime);
  }

  /** Click `beats` metronome beats (accent on each bar) starting now; returns how long they take in seconds. */
  countIn(beats: number): number {
    this.resume();
    const ts = this.project.timeSignature;
    const beat = secondsPerTick(this.project.tempo) * ticksPerBeat(ts);
    const t0 = this.ctx.currentTime + 0.05;
    for (let i = 0; i < beats; i++) {
      const src = this.ctx.createBufferSource();
      src.buffer = i % ts.numerator === 0 ? this.clicks.accent : this.clicks.normal;
      const g = this.ctx.createGain();
      g.gain.value = 0.6;
      src.connect(g).connect(this.ctx.destination);
      src.start(t0 + i * beat);
    }
    return beats * beat;
  }

  /** The input of a channel's mixer strip (to monitor a microphone through it). */
  channelInput(id: string): AudioNode | null {
    return this.strips.get(id)?.input ?? null;
  }

  setMetronome(enabled: boolean, volume: number): void {
    this.metronome.enabled = enabled;
    this.clickOut.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)), this.ctx.currentTime, 0.01);
  }

  // ---------- live playing ----------

  triggerPad(pad: number, velocity = 0.8): void {
    this.resume();
    this.drums.trigger(pad, velocity, this.ctx.currentTime);
    this.emit({ type: 'pad', pad, velocity });
  }

  /**
   * Hear a drum sound when you click it. A long sample (a whole song, say)
   * stops after PREVIEW_SECONDS with a fade; a new click cuts the last one.
   */
  previewPad(pad: number, velocity = 0.85): void {
    this.resume();
    this.stopPreview();
    const t = this.ctx.currentTime;
    this.previewStop = this.drums.trigger(pad, velocity, t, { pitch: 60, end: t + PREVIEW_SECONDS, fadeIn: PREVIEW_FADE_IN, fadeOut: PREVIEW_FADE_OUT });
  }

  /** Silence any preview straight away (Stop does this too). */
  stopPreview(): void {
    const t = this.ctx.currentTime;
    this.previewStop?.(t);
    this.previewStop = null;
    const src = this.previewSrc;
    if (src) {
      this.previewAmp?.gain.cancelScheduledValues(t);
      this.previewAmp?.gain.setTargetAtTime(0, t, 0.015);
      try { src.stop(t + 0.1); } catch { /* already stopped */ }
      this.previewSrc = null;
    }
  }

  noteOn(note: number, velocity = 0.8): void {
    this.resume();
    const t = this.ctx.currentTime;
    const pad = padOfKey(this.liveKey);
    if (pad !== null) {
      this.livePads.get(note)?.(t);
      const stop = this.drums.trigger(pad, velocity, t, { pitch: note, end: Infinity });
      if (stop) this.livePads.set(note, stop);
      this.emit({ type: 'notes', notes: [...this.livePads.keys()] });
      return;
    }
    const inst = this.liveInstrument;
    inst?.noteOn(note, velocity, t);
    this.emit({ type: 'notes', notes: inst?.activeNotes ?? [] });
  }

  noteOff(note: number): void {
    const t = this.ctx.currentTime;
    const stop = this.livePads.get(note);
    if (stop) {
      stop(t);
      this.livePads.delete(note);
      this.emit({ type: 'notes', notes: [...this.livePads.keys()] });
      return;
    }
    // Release the note on every instrument: the selection may have changed while it was held.
    for (const inst of this.instruments.values()) inst.noteOff(note, t);
    this.emit({ type: 'notes', notes: this.liveInstrument?.activeNotes ?? [] });
  }

  pitchBend(value: number): void {
    this.liveInstrument?.setPitchBend(value);
  }

  modulation(value: number): void {
    this.liveInstrument?.setModulation(value);
  }

  panic(): void {
    for (const inst of this.instruments.values()) inst.allNotesOff();
    this.livePads.clear();
    this.drums.stopAll();
    this.emit({ type: 'notes', notes: [] });
  }

  /** Hear a sample from the browser: at most PREVIEW_SECONDS, faded in and out when it's longer. */
  previewSound(soundId: string): void {
    const s = this.kit.sounds.get(soundId);
    if (!s) return;
    this.resume();
    this.stopPreview();
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = s.buffer;
    const amp = this.ctx.createGain();
    if (s.buffer.duration > PREVIEW_SECONDS) {
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(1, t + PREVIEW_FADE_IN);
      amp.gain.setValueAtTime(1, t + PREVIEW_SECONDS - PREVIEW_FADE_OUT);
      amp.gain.linearRampToValueAtTime(0, t + PREVIEW_SECONDS);
      src.stop(t + PREVIEW_SECONDS + 0.01);
    }
    src.connect(amp).connect(this.previewOut);
    src.start(t);
    src.onended = () => { amp.disconnect(); if (this.previewSrc === src) this.previewSrc = null; };
    this.previewSrc = src;
    this.previewAmp = amp;
  }

  /** Hear a synth preset without loading it: a short phrase on a throwaway synth. */
  previewPreset(params: SynthParams): void {
    this.resume();
    const synth = new PolySynth(this.ctx, this.previewOut, params);
    const t = this.ctx.currentTime + 0.02;
    const notes = params.attack > 0.3 ? [[48, 0], [55, 0], [60, 0], [64, 0]] : [[48, 0], [55, 0.18], [60, 0.36]];
    const hold = params.attack > 0.3 ? 1.6 : 0.16;
    for (const [n, d] of notes) {
      synth.noteOn(n, 0.8, t + d);
      synth.noteOff(n, t + d + hold);
    }
    synth.dispose(t + 0.4 + hold + params.release * 2);
  }

  /** Hear a Violet preset without loading it: a chord for slow sounds, a short phrase for the rest. */
  previewViolet(params: VioletParams): void {
    this.resume();
    const synth = new VioletSynth(this.ctx, this.previewOut, params);
    synth.setParams(params, this.project.tempo);
    const mine = ++this.previewCount;
    void synth.ready.then(() => {
      const t = this.ctx.currentTime + 0.02;
      if (mine !== this.previewCount) { synth.dispose(); return; } // something else was clicked while this loaded
      const slow = params.ampA > 0.2 && params.mode === 0;
      const notes = slow ? [[48, 0], [55, 0], [60, 0], [64, 0]] : [[48, 0], [55, 0.22], [60, 0.44]];
      const held = slow ? 1.8 : 0.2;
      for (const [n, d] of notes) synth.playNote(n, 0.8, t + d, t + d + held);
      synth.dispose(t + 0.44 + held + params.ampR * 2);
    });
  }

  /** Hear a built-in instrument: a short chord on a throwaway sampler. */
  previewInstrument(instrumentId: string, params: SampledParams = defaultSampled()): void {
    this.resume();
    const inst = new MultiSampler(this.ctx, this.previewOut, instrumentId, params);
    const { low, high } = instrumentInfo(instrumentId);
    // A chord in the instrument's own range: basses low, bells high.
    const up = 12 * Math.max(0, Math.ceil((low + 4 - 60) / 12));
    const notes = high <= 66 ? [36, 43, 48] : [60, 64, 67, 72].map((n) => n + up);
    const mine = ++this.previewCount;
    void inst.load(notes).then(() => {
      if (mine !== this.previewCount) return; // something else was clicked while this loaded
      const t = this.ctx.currentTime + 0.03;
      notes.forEach((n, i) => inst.playNote(n, 0.75, t + i * 0.09, t + 1.4));
    });
  }

  // ---------- information ----------

  meters(): { master: number; channels: Record<string, number> } {
    const channels: Record<string, number> = {};
    for (const [id, strip] of this.strips) channels[id] = strip.readPeak();
    return { master: this.master.readPeak(), channels };
  }

  private newPadChain(pad: number, into: AudioNode): InsertChain {
    const chain = new InsertChain(this.ctx);
    chain.output.connect(into);
    this.drums.padOutputs[pad] = chain.input;
    return chain;
  }

  /** A channel's spectrum (dB per bin, bins from 0 Hz to half the sample rate). False if there is no such channel. */
  spectrum(channelId: string, out: Float32Array<ArrayBuffer>): boolean {
    const strip = this.strips.get(channelId);
    if (!strip) return false;
    strip.readSpectrum(out);
    return true;
  }

  get spectrumBins(): number {
    return this.master.spectrumBins;
  }

  /** A channel's waveform right now (for a scope). False if there is no such channel. */
  waveform(channelId: string, out: Float32Array<ArrayBuffer>): boolean {
    const strip = this.strips.get(channelId);
    if (!strip) return false;
    strip.readWaveform(out);
    return true;
  }

  /** The sample loaded on a drum pad (to draw its waveform). */
  padBuffer(pad: number): AudioBuffer | null {
    return this.drums.pads[pad]?.buffer ?? null;
  }

  /** dB of gain reduction from each channel's compressor right now (0 when off). */
  compression(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, strip] of this.strips) out[id] = strip.gainReduction;
    return out;
  }

  get outputLatency(): number {
    const c = this.ctx as AudioContext;
    return (c.outputLatency || 0) + (c.baseLatency || 0);
  }

  get sounds(): LoadedKit {
    return this.kit;
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  resume(): void {
    const c = this.ctx as AudioContext;
    if (this.live && c.state === 'suspended') void c.resume();
  }

  dispose(): void {
    this.stop();
    this.clock?.dispose();
    if (this.live) void (this.ctx as AudioContext).close();
  }

  /** Start the timeline samples that are part-way through at `tick` (playback starting mid-clip). */
  startAudioClipsAt(tick: number, time: number): void {
    for (const a of this.audioClips.running(tick)) this.playAudioClip(a, time);
  }

  private stopAudioClips(): void {
    const t = this.ctx.currentTime;
    for (const src of this.audioPlaying) { try { src.stop(t); } catch { /* already stopped */ } }
    this.audioPlaying.clear();
  }

  private playAudioClip({ id, offset }: AudioClipStart, time: number): void {
    const p = this.project;
    const c = p.audioClips.find((x) => x.id === id);
    const buffer = c && this.kit.sounds.get(c.soundId)?.buffer;
    if (!c || !buffer) return;
    const spt = secondsPerTick(p.tempo);
    const from = offset * spt;
    const trim = c.trim ?? 0;
    const len = audioClipTicks(c, p.tempo) * spt;
    const dur = Math.min(len, buffer.duration - trim) - from;
    if (dur <= 0) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    // A track with an audio channel plays through that channel's strip (EQ, effects, sends); others go to the master.
    const route = trackChannel(p, c.lane);
    src.connect(g).connect((route && this.strips.get(route.id)?.input) || this.audioOut);
    // Clip gain with its fades (at least 3 ms, so cuts don't click), starting part-way in if playback starts mid-clip.
    const end = time + dur;
    const clipStart = time - from;
    const fi = Math.max(0.003, Math.min(c.fadeIn ?? 0, len / 2)), fo = Math.max(0.003, Math.min(c.fadeOut ?? 0, len / 2));
    const clipEnd = clipStart + Math.min(len, buffer.duration - trim);
    const at = (t: number) => c.gain * Math.min(1, Math.max(0, (t - clipStart) / fi), Math.max(0, (clipEnd - t) / fo));
    g.gain.setValueAtTime(at(time), time);
    if (clipStart + fi > time) g.gain.linearRampToValueAtTime(at(clipStart + fi), clipStart + fi);
    const foStart = Math.max(time, clipStart + fi, clipEnd - fo);
    g.gain.setValueAtTime(at(foStart), foStart);
    g.gain.linearRampToValueAtTime(0, end);
    src.start(time, trim + from);
    src.stop(end);
    this.audioPlaying.add(src);
    src.onended = () => { this.audioPlaying.delete(src); g.disconnect(); };
  }

  // ---------- internals ----------

  private dispatch(ev: SchedEvent, time: number): void {
    if (ev.source === 'metronome') {
      const { accent } = ev.data as ClickEvent;
      const src = this.ctx.createBufferSource();
      src.buffer = accent ? this.clicks.accent : this.clicks.normal;
      src.connect(this.clickOut);
      src.start(time);
    } else if (ev.source === 'notes') {
      const n = ev.data as SynthNote;
      const end = time + n.length * secondsPerTick(this.project.tempo);
      const pad = padOfKey(n.key);
      if (pad !== null) this.drums.trigger(pad, n.velocity, time, { pitch: n.pitch, end });
      else this.instruments.get(n.key)?.playNote(n.pitch, n.velocity, time, end);
    } else if (ev.source === 'audio') {
      this.playAudioClip(ev.data as AudioClipStart, time);
    } else if (ev.source === 'midiclock') {
      this.midiOut?.([0xf8], time);
    } else if (ev.source === 'drums') {
      const { pad, velocity } = ev.data as DrumHit;
      this.drums.trigger(pad, velocity, time);
      if (this.live) {
        const id = setTimeout(() => {
          this.pending.delete(id);
          this.emit({ type: 'pad', pad, velocity });
        }, Math.max(0, (time - this.ctx.currentTime + this.outputLatency) * 1000));
        this.pending.add(id);
      }
    }
  }

  private emit(e: EngineEvent): void {
    for (const fn of this.listeners) fn(e);
  }
}

function makeClick(ctx: BaseAudioContext, freq: number): AudioBuffer {
  const len = Math.round(ctx.sampleRate * 0.03);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const t = i / ctx.sampleRate;
    d[i] = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t / 0.006) * 0.9;
  }
  return buf;
}
