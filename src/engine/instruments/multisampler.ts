import type { SampledParams } from '../../project/model';
import { hold } from './synth';
import { findTonal, nearestRoot, type TonalInstrument } from './tonal';

/**
 * Plays a built-in sampled instrument (piano, guitar...). Each note picks the
 * nearest rendered sample and pitches it with playbackRate, through a per-voice
 * low-pass (opened further by velocity) and an attack/release envelope.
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
  private params: SampledParams;
  private voices: Voice[] = [];
  private buffers = new Map<number, AudioBuffer>();
  private bend = 0;

  constructor(private readonly ctx: BaseAudioContext, private readonly output: AudioNode, instrumentId: string, params: SampledParams) {
    this.inst = findTonal(instrumentId);
    this.params = { ...params };
  }

  get instrumentId(): string {
    return this.inst.id;
  }

  setInstrument(id: string): void {
    if (id === this.inst.id) return;
    this.inst = findTonal(id);
    this.buffers.clear();
  }

  setParams(p: SampledParams): void {
    this.params = { ...p };
    const t = this.ctx.currentTime;
    for (const v of this.voices) v.filter.frequency.setTargetAtTime(this.cutoff(0.8), t, 0.02);
  }

  /** Render (once) the samples a song will need, so the first notes have no delay. */
  warm(notes: Iterable<number>): void {
    for (const n of notes) this.buffer(nearestRoot(this.inst, n));
  }

  noteOn(note: number, velocity: number, time: number): void {
    const t = Math.max(time, this.ctx.currentTime);
    for (const v of this.voices) if (v.note === note && v.releasedAt === null && !v.scheduled) this.release(v, t);
    this.start(note, velocity, t, false);
  }

  noteOff(note: number, time: number): void {
    const t = Math.max(time, this.ctx.currentTime);
    for (const v of this.voices) if (v.note === note && v.releasedAt === null && !v.scheduled) this.release(v, t);
  }

  playNote(note: number, velocity: number, start: number, end: number): void {
    const t = Math.max(start, this.ctx.currentTime);
    const v = this.start(note, velocity, t, true);
    if (v) this.release(v, Math.max(t + 0.01, end));
  }

  stopScheduled(): void {
    const t = this.ctx.currentTime;
    for (const v of [...this.voices]) if (v.scheduled) this.kill(v, t);
  }

  allNotesOff(): void {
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

  private start(note: number, velocity: number, t: number, scheduled: boolean): Voice | null {
    const root = nearestRoot(this.inst, note);
    const buffer = this.buffer(root);
    if (this.voices.length >= MAX_VOICES) this.kill(this.voices[0], t);
    const vel = Math.min(1, Math.max(0.05, velocity));
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const rate = Math.pow(2, (note - root) / 12);
    src.playbackRate.value = rate * Math.pow(2, this.bend / 12);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    filter.frequency.value = this.cutoff(vel);
    const amp = this.ctx.createGain();
    const peak = 0.55 * Math.pow(vel, 1.3);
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
