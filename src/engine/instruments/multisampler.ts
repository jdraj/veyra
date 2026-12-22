import type { SampledParams } from '../../project/model';
import { hold } from './synth';
import { findRecorded, keepLoaded, letGo, loadedSample, loadSample, pickSample, sampleRateFor, type RecordedInstrument, type RecordedSample } from './recorded';
import { findTonal, nearestRoot, type TonalInstrument } from './tonal';

/**
 * Plays a built-in sampled instrument (piano, guitar...). Each note picks the
 * nearest sample and pitches it with playbackRate, through a per-voice
 * low-pass (opened further by velocity) and an attack/release envelope.
 * Samples are real recordings (recorded.ts), loaded when first needed, or
 * for some instruments rendered by Veyra (tonal.ts).
 */

const MAX_VOICES = 24;

/** Rendered samples are shared by every engine (live and export) at the same rate. */
const cache = new Map<string, Float32Array>();

function sampleData(inst: TonalInstrument, root: number, sr: number): Float32Array {
  const key = `${inst.id}:${root}:${sr}`;
  let d = cache.get(key);
  if (!d) {
    d = inst.render(root, sr);
    cache.set(key, d);
  }
  return d;
}

/** A note whose recording is still loading may start this late; after that it is skipped. */
const LATE = 0.15;
/** While a recording loads, one this many semitones away may stand in for it. */
const STAND_IN = 7;

interface Sound { buffer: AudioBuffer; rate: number; gain: number; loop?: number[] }

interface Voice {
  note: number;
  src: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  amp: GainNode;
  rate: number;
  releasedAt: number | null;
  scheduled: boolean;
}

export class MultiSampler {
  private inst: TonalInstrument;
  private rec: RecordedInstrument | undefined;
  /** The recordings could not be read: play the synthesised version. */
  private failed = false;
  /** Live notes waiting for their recording. */
  private waiting = new Set<{ note: number; scheduled: boolean }>();
  private disposed = false;
  private params: SampledParams;
  private voices: Voice[] = [];
  private buffers = new Map<number, AudioBuffer>();
  private bend = 0;

  /** `keep`: a live channel, whose recordings stay in memory for as long as it exists. */
  constructor(private readonly ctx: BaseAudioContext, private readonly output: AudioNode, private id: string, params: SampledParams, private readonly keep = false) {
    this.inst = findTonal(id);
    this.rec = findRecorded(id);
    this.params = { ...params };
    if (this.rec && keep) keepLoaded(id);
  }

  get instrumentId(): string {
    return this.id;
  }

  setInstrument(id: string): void {
    if (id === this.id) return;
    if (this.rec && this.keep) letGo(this.id);
    this.id = id;
    this.inst = findTonal(id);
    this.rec = findRecorded(id);
    this.failed = false;
    this.buffers.clear();
    this.waiting.clear();
    if (this.rec && this.keep) {
      keepLoaded(id);
      this.warm([48, 60, 72]);
    }
  }

  setParams(p: SampledParams): void {
    this.params = { ...p };
    const t = this.ctx.currentTime;
    for (const v of this.voices) v.filter.frequency.setTargetAtTime(this.cutoff(0.8), t, 0.02);
  }

  /** Get the samples a song will need ready, so the first notes have no delay; then, for a live channel, the rest. */
  warm(notes: Iterable<number>): void {
    const list = [...notes];
    if (!this.rec || this.failed) {
      for (const n of list) this.buffer(nearestRoot(this.inst, n));
      return;
    }
    const rec = this.rec;
    void this.load(list).then(async () => {
      if (!this.keep) return;
      // A few at a time, so that decoding never crowds out playback.
      for (const s of rec.layers.flatMap((l) => l.samples)) {
        if (this.disposed || this.failed || this.rec !== rec) return;
        await loadSample(this.ctx, rec, s).catch(() => undefined);
      }
    });
  }

  /** Load every recording these notes can use. Resolves when they are ready to play (at once for rendered instruments). */
  async load(notes: Iterable<number>): Promise<void> {
    const rec = this.rec;
    if (!rec || this.failed) return;
    const need = new Set<RecordedSample>();
    for (const n of notes) for (const l of rec.layers) need.add(pickSample(rec, n, l.upTo));
    try {
      await Promise.all([...need].map((s) => loadSample(this.ctx, rec, s)));
    } catch (e) {
      this.giveUp(rec, e);
    }
  }

  noteOn(note: number, velocity: number, time: number): void {
    const t = Math.max(time, this.ctx.currentTime);
    for (const v of this.voices) if (v.note === note && v.releasedAt === null && !v.scheduled) this.release(v, t);
    const sound = this.sound(note, velocity);
    if (sound) this.start(sound, note, velocity, t, false);
    else this.whenLoaded(note, velocity, t, false, (s) => { this.start(s, note, velocity, this.ctx.currentTime, false); });
  }

  noteOff(note: number, time: number): void {
    for (const w of this.waiting) if (w.note === note && !w.scheduled) this.waiting.delete(w);
    const t = Math.max(time, this.ctx.currentTime);
    for (const v of this.voices) if (v.note === note && v.releasedAt === null && !v.scheduled) this.release(v, t);
  }

  playNote(note: number, velocity: number, start: number, end: number): void {
    const t = Math.max(start, this.ctx.currentTime);
    const play = (s: Sound, at: number) => this.release(this.start(s, note, velocity, at, true), Math.max(at + 0.01, end));
    const sound = this.sound(note, velocity);
    if (sound) play(sound, t);
    else this.whenLoaded(note, velocity, t, true, (s) => play(s, Math.max(t, this.ctx.currentTime)));
  }

  stopScheduled(): void {
    for (const w of this.waiting) if (w.scheduled) this.waiting.delete(w);
    const t = this.ctx.currentTime;
    for (const v of [...this.voices]) if (v.scheduled) this.kill(v, t);
  }

  allNotesOff(): void {
    this.waiting.clear();
    const t = this.ctx.currentTime;
    for (const v of [...this.voices]) this.kill(v, t);
  }

  setPitchBend(value: number): void {
    this.bend = value * 2;
    const t = this.ctx.currentTime;
    for (const v of this.voices) v.src.playbackRate.setTargetAtTime(v.rate * Math.pow(2, this.bend / 12), t, 0.01);
  }

  setModulation(_value: number): void {
    // Sampled instruments have no modulation target (yet).
  }

  get activeNotes(): number[] {
    return this.voices.filter((v) => v.releasedAt === null && !v.scheduled).map((v) => v.note);
  }

  dispose(): void {
    this.allNotesOff();
    if (this.rec && this.keep && !this.disposed) letGo(this.id);
    this.disposed = true;
  }

  /** What to play for a note, or null while its recording is still loading. */
  private sound(note: number, velocity: number): Sound | null {
    const rec = this.rec;
    if (!rec || this.failed) {
      const root = nearestRoot(this.inst, note);
      return { buffer: this.buffer(root), rate: Math.pow(2, (note - root) / 12), gain: 1 };
    }
    const make = (s: RecordedSample, buffer: AudioBuffer): Sound => ({ buffer, rate: sampleRateFor(s, note), gain: rec.gain, loop: s.loop });
    const want = pickSample(rec, note, Math.min(1, velocity));
    const got = loadedSample(rec, want);
    if (got) return make(want, got);
    void this.load([note]);
    let best: RecordedSample | null = null;
    for (const s of rec.layers.flatMap((l) => l.samples)) {
      const off = Math.abs(s.note - note);
      if (off <= STAND_IN && (!best || off < Math.abs(best.note - note)) && loadedSample(rec, s)) best = s;
    }
    return best && make(best, loadedSample(rec, best)!);
  }

  /** Play a note as soon as its recording is in, if that is soon enough and it is still wanted. */
  private whenLoaded(note: number, velocity: number, t: number, scheduled: boolean, play: (s: Sound) => void): void {
    const entry = { note, scheduled };
    this.waiting.add(entry);
    void this.load([note]).then(() => {
      if (!this.waiting.delete(entry) || this.disposed || this.ctx.currentTime > t + LATE) return;
      const s = this.sound(note, velocity);
      if (s) play(s);
    });
  }

  private giveUp(rec: RecordedInstrument, e: unknown): void {
    if (this.rec !== rec || this.failed) return;
    console.error(`${rec.name}: using the built-in synthesised sound, because its recordings could not be read.`, e);
    this.failed = true;
  }

  private buffer(root: number): AudioBuffer {
    let b = this.buffers.get(root);
    if (!b) {
      const sr = this.ctx.sampleRate;
      const d = sampleData(this.inst, root, sr);
      b = this.ctx.createBuffer(1, d.length, sr);
      b.copyToChannel(d as Float32Array<ArrayBuffer>, 0);
      this.buffers.set(root, b);
    }
    return b;
  }

  private cutoff(vel: number): number {
    // Soft notes are a bit darker, like a real piano or a softly picked string.
    return Math.min(20000, this.params.tone * (0.45 + 0.55 * vel));
  }

  private start(sound: Sound, note: number, velocity: number, t: number, scheduled: boolean): Voice {
    if (this.voices.length >= MAX_VOICES) this.kill(this.voices[0], t);
    const vel = Math.min(1, Math.max(0.05, velocity));
    const src = this.ctx.createBufferSource();
    src.buffer = sound.buffer;
    const rate = sound.rate;
    if (sound.loop) {
      src.loop = true;
      [src.loopStart, src.loopEnd] = sound.loop;
    }
    src.playbackRate.value = rate * Math.pow(2, this.bend / 12);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    filter.frequency.value = this.cutoff(vel);
    const amp = this.ctx.createGain();
    const peak = 0.55 * sound.gain * Math.pow(vel, 1.3);
    const attack = Math.max(0.001, this.params.attack);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + attack);
    // Optional decay to a sustain level (the Sound shaper's envelope).
    const sustain = this.params.sustain ?? 1;
    if (sustain < 0.999) amp.gain.setTargetAtTime(peak * sustain, t + attack, Math.max(0.005, this.params.decay ?? 1) / 4);
    src.connect(filter).connect(amp).connect(this.output);
    src.start(t);
    const voice: Voice = { note, src, filter, amp, rate, releasedAt: null, scheduled };
    src.onended = () => {
      amp.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
    };
    this.voices.push(voice);
    return voice;
  }

  private release(v: Voice, t: number): void {
    v.releasedAt = t;
    const r = Math.max(0.01, this.params.release);
    hold(v.amp.gain, t);
    v.amp.gain.setTargetAtTime(0, t, r / 4);
    try { v.src.stop(t + r * 1.5 + 0.05); } catch { /* already stopped */ }
  }

  private kill(v: Voice, t: number): void {
    hold(v.amp.gain, t);
    v.amp.gain.setTargetAtTime(0, t, 0.005);
    try { v.src.stop(t + 0.03); } catch { /* already stopped */ }
    v.releasedAt = t;
    this.voices = this.voices.filter((x) => x !== v);
  }
}
