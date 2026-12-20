import { ChannelStrip } from './mixer/channel';
import { DelayBus, MasterBus, ReverbBus } from './mixer/effects';
import { DrumSampler } from './instruments/sampler';
import { PolySynth } from './instruments/synth';
import { Scheduler, type EventSource, type SchedEvent } from './scheduler/scheduler';
import { WorkerClock } from './scheduler/clock';
import { MetronomeSource, type ClickEvent } from './transport/metronome';
import { PatternSource, type DrumHit, type PlayMode, type SynthNote } from './sequencer/patterns';
import { MidiClockSource } from './transport/midiClock';
import { secondsPerTick } from './transport/timing';
import type { SynthParams } from '../project/model';
import type { LoadedKit } from './samples';
import { delayTicks, faderToGain, type Project } from '../project/model';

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
  private readonly synth: PolySynth;
  private readonly clickOut: GainNode;
  private readonly previewOut: GainNode;
  private readonly clicks: { accent: AudioBuffer; normal: AudioBuffer };
  private readonly listeners = new Set<Listener>();
  private readonly pending = new Set<ReturnType<typeof setTimeout>>();
  private clock: WorkerClock | null = null;
  private project: Project;
  private stoppedTick = 0;
  private playStartTick = 0;
  private previewSrc: AudioBufferSourceNode | null = null;

  constructor(readonly ctx: BaseAudioContext, project: Project, private readonly kit: LoadedKit, private readonly live = true) {
    this.project = project;
    this.masterBus = new MasterBus(ctx, ctx.destination);
    this.master = new ChannelStrip(ctx, this.masterBus.input);
    this.reverb = new ReverbBus(ctx, this.master.input);
    this.delay = new DelayBus(ctx, this.master.input);
    const sends = { reverb: this.reverb.input, delay: this.delay.input };
    this.strips.set('drums', new ChannelStrip(ctx, this.master.input, sends));
    this.strips.set('synth', new ChannelStrip(ctx, this.master.input, sends));
    this.drums = new DrumSampler(ctx, this.strips.get('drums')!.input);
    const synthCh = project.channels.find((c) => c.kind === 'synth');
    this.synth = new PolySynth(ctx, this.strips.get('synth')!.input, synthCh && synthCh.kind === 'synth' ? synthCh.synth : (undefined as never));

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
    const sources: EventSource[] = [this.metronome, this.patterns, this.midiClock];
    this.scheduler = new Scheduler({
      now: () => ctx.currentTime,
      tempo: () => this.project.tempo,
      loop: () => (this.patterns.mode === 'pattern' ? this.patterns.patternLoop() : this.project.loop),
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
    const anySolo = p.channels.some((c) => c.solo);
    for (const ch of p.channels) {
      const strip = this.strips.get(ch.id);
      if (!strip) continue;
      strip.setGain(faderToGain(ch.volume));
      strip.setPan(ch.pan);
      strip.setAudible(!ch.mute && (!anySolo || ch.solo));
      strip.setEq(ch.eq);
      strip.setComp(ch.comp);
      strip.setSends(ch.sends.reverb, ch.sends.delay);
      if (ch.kind === 'drums') {
        ch.pads.forEach((pad, i) => {
          const s = this.kit.sounds.get(pad.soundId);
          this.drums.pads[i] = { buffer: s?.buffer ?? null, gain: pad.gain, chokeGroup: CHOKE_GROUPS[pad.soundId] };
        });
      } else if (ch.kind === 'synth') {
        this.synth.setParams(ch.synth);
      }
    }
  }

  // ---------- transport ----------

  get isPlaying(): boolean {
    return this.scheduler.isPlaying;
  }

  play(): void {
    if (this.isPlaying) return;
    this.resume();
    this.playStartTick = this.stoppedTick;
    const startAt = this.ctx.currentTime + 0.05;
    if (this.midiClock.enabled) this.midiOut?.([0xfa], startAt); // Start
    this.scheduler.start(this.stoppedTick, startAt);
    this.clock ??= new WorkerClock(() => this.scheduler.pump());
    this.clock.start();
    this.emit({ type: 'transport', playing: true });
  }

  /** Stop and return to where playback started. Stop while stopped goes to the start. */
  stop(): void {
    if (!this.isPlaying) {
      this.stoppedTick = this.project.loop.enabled ? this.project.loop.start : 0;
      this.emit({ type: 'transport', playing: false });
      return;
    }
    this.scheduler.stop();
    this.clock?.stop();
    for (const id of this.pending) clearTimeout(id);
    this.pending.clear();
    this.drums.stopAll();
    this.synth.stopScheduled();
    if (this.midiClock.enabled) this.midiOut?.([0xfc], this.ctx.currentTime); // Stop
    this.stoppedTick = this.playStartTick;
    this.emit({ type: 'transport', playing: false });
  }

  togglePlay(): void {
    if (this.isPlaying) this.stop();
    else this.play();
  }

  /** Move the playhead. While playing, playback continues from the new spot. */
  setPosition(tick: number): void {
    const t = Math.max(0, Math.round(tick));
    if (this.isPlaying) {
      this.playStartTick = t;
      this.synth.stopScheduled();
      this.scheduler.start(t, this.ctx.currentTime + 0.03);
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

  noteOn(note: number, velocity = 0.8): void {
    this.resume();
    this.synth.noteOn(note, velocity, this.ctx.currentTime);
    this.emit({ type: 'notes', notes: this.synth.activeNotes });
  }

  noteOff(note: number): void {
    this.synth.noteOff(note, this.ctx.currentTime);
    this.emit({ type: 'notes', notes: this.synth.activeNotes });
  }

  pitchBend(value: number): void {
    this.synth.setPitchBend(value);
  }

  modulation(value: number): void {
    this.synth.setModulation(value);
  }

  panic(): void {
    this.synth.allNotesOff();
    this.drums.stopAll();
    this.emit({ type: 'notes', notes: [] });
  }

  previewSound(soundId: string): void {
    const s = this.kit.sounds.get(soundId);
    if (!s) return;
    this.resume();
    this.previewSrc?.stop();
    const src = this.ctx.createBufferSource();
    src.buffer = s.buffer;
    src.connect(this.previewOut);
    src.start();
    this.previewSrc = src;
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
  }

  // ---------- information ----------

  meters(): { master: number; channels: Record<string, number> } {
    const channels: Record<string, number> = {};
    for (const [id, strip] of this.strips) channels[id] = strip.readPeak();
    return { master: this.master.readPeak(), channels };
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

  // ---------- internals ----------

  private dispatch(ev: SchedEvent, time: number): void {
    if (ev.source === 'metronome') {
      const { accent } = ev.data as ClickEvent;
      const src = this.ctx.createBufferSource();
      src.buffer = accent ? this.clicks.accent : this.clicks.normal;
      src.connect(this.clickOut);
      src.start(time);
    } else if (ev.source === 'synth') {
      const n = ev.data as SynthNote;
      this.synth.playNote(n.pitch, n.velocity, time, time + n.length * secondsPerTick(this.project.tempo));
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
