import { DELAY_BEATS, type Effect, type EffectType } from '../../project/effects';
import { makeImpulse } from './effects';

/**
 * Insert effects: the sound of each effect type, built from plain Web Audio
 * nodes. Every effect has a dry path and a wet path into its output, so
 * turning one off (or its mix to 0) passes the sound through untouched.
 */

const SMOOTH = 0.02;

export abstract class Insert {
  readonly input: GainNode;
  readonly output: GainNode;
  protected readonly dry: GainNode;
  protected readonly wet: GainNode;
  private oscs: OscillatorNode[] = [];

  constructor(protected readonly ctx: BaseAudioContext, readonly id: string, readonly type: EffectType) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.wet.gain.value = 0;
    this.input.connect(this.dry).connect(this.output);
    this.wet.connect(this.output);
  }

  /** Apply settings. `beat` is the length of a beat in seconds (for tempo-synced effects). */
  set(e: Effect, beat: number): void {
    const mix = e.params.mix ?? 1;
    // Equal-ish blend: the dry sound stays full until half way, then fades.
    const wet = e.on ? Math.min(1, 2 * mix) : 0;
    const dry = e.on ? Math.min(1, 2 * (1 - mix)) : 1;
    const t = this.ctx.currentTime;
    this.wet.gain.setTargetAtTime(wet, t, SMOOTH);
    this.dry.gain.setTargetAtTime(dry, t, SMOOTH);
    this.apply(e.params, beat);
  }

  protected abstract apply(p: Record<string, number>, beat: number): void;

  protected param(a: AudioParam, v: number): void {
    a.setTargetAtTime(v, this.ctx.currentTime, SMOOTH);
  }

  /** A low-frequency oscillator, started now and stopped on dispose. */
  protected lfo(hz: number, type: OscillatorType = 'sine'): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    o.start();
    this.oscs.push(o);
    return o;
  }

  dispose(): void {
    this.output.disconnect();
    for (const o of this.oscs) { try { o.stop(); } catch { /* already stopped */ } o.disconnect(); }
  }
}

class DelayInsert extends Insert {
  private readonly left: DelayNode;
  private readonly right: DelayNode;
  private readonly tone: BiquadFilterNode;
  private readonly fbMono: GainNode;
  private readonly fbPing: GainNode;
  private readonly rightDirect: GainNode;
  private readonly rightPing: GainNode;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'delay');
    const mono = ctx.createGain();
    mono.channelCount = 1;
    mono.channelCountMode = 'explicit';
    this.left = ctx.createDelay(4);
    this.right = ctx.createDelay(4);
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.fbMono = ctx.createGain();
    this.fbPing = ctx.createGain();
    this.rightDirect = ctx.createGain();
    this.rightPing = ctx.createGain();
    const merge = ctx.createChannelMerger(2);
    this.input.connect(mono).connect(this.left).connect(this.tone);
    // Plain echo: repeats feed straight back. Ping-pong: they go through the
    // right-hand delay first, so they bounce left, right, left...
    this.tone.connect(this.fbMono).connect(this.left);
    this.tone.connect(this.right).connect(this.fbPing).connect(this.left);
    this.tone.connect(merge, 0, 0);
    this.tone.connect(this.rightDirect).connect(merge, 0, 1);
    this.right.connect(this.rightPing).connect(merge, 0, 1);
    merge.connect(this.wet);
  }

  protected apply(p: Record<string, number>, beat: number): void {
    const time = Math.min(2, (DELAY_BEATS[p.time] ?? 0.75) * beat);
    const ping = p.pingpong >= 0.5;
    this.param(this.left.delayTime, time);
    this.param(this.right.delayTime, time);
    this.param(this.tone.frequency, p.tone);
    this.param(this.fbMono.gain, ping ? 0 : p.feedback);
    this.param(this.fbPing.gain, ping ? p.feedback : 0);
    this.param(this.rightDirect.gain, ping ? 0 : 1);
    this.param(this.rightPing.gain, ping ? 1 : 0);
  }
}

class ReverbInsert extends Insert {
  private readonly conv: ConvolverNode;
  private readonly hp: BiquadFilterNode;
  private size = 0;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'reverb');
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.conv = ctx.createConvolver();
    this.input.connect(this.hp).connect(this.conv).connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    this.param(this.hp.frequency, p.lowcut);
    // Making a new room is a little costly: only when the size really changed.
    if (Math.abs(p.size - this.size) > this.size * 0.03) {
      this.size = p.size;
      this.conv.buffer = makeImpulse(this.ctx, p.size, 7);
    }
  }
}

class ChorusInsert extends Insert {
  private readonly rate: OscillatorNode;
  private readonly depths: GainNode[] = [];

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'chorus');
    const merge = ctx.createChannelMerger(2);
    this.rate = this.lfo(0.8);
    // Two voices, one per side, wobbling in opposite directions.
    for (let side = 0; side < 2; side++) {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = side ? 0.021 : 0.015;
      const depth = ctx.createGain();
      const invert = ctx.createGain();
      invert.gain.value = side ? -1 : 1;
      this.rate.connect(invert).connect(depth).connect(d.delayTime);
      this.depths.push(depth);
      this.input.connect(d).connect(merge, 0, side);
    }
    merge.connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    this.param(this.rate.frequency, p.rate);
    for (const d of this.depths) this.param(d.gain, 0.006 * p.depth);
  }
}

function driveCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const c = new Float32Array(n);
  const k = 1 + drive * drive * 60;
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    // A little asymmetry makes it warmer (even harmonics), like a valve.
    c[i] = Math.tanh(k * (x + 0.08 * x * x)) / norm;
  }
  return c;
}

class DistortionInsert extends Insert {
  private readonly shaper: WaveShaperNode;
  private readonly tone: BiquadFilterNode;
  private readonly makeup: GainNode;
  private drive = -1;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'distortion');
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.5;
    this.makeup = ctx.createGain();
    const block = ctx.createBiquadFilter(); // no DC offset from the asymmetry
    block.type = 'highpass';
    block.frequency.value = 25;
    this.input.connect(this.shaper).connect(block).connect(this.tone).connect(this.makeup).connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    if (Math.abs(p.drive - this.drive) > 0.005) {
      this.drive = p.drive;
      this.shaper.curve = driveCurve(p.drive);
    }
    this.param(this.tone.frequency, p.tone);
    // Driven sound is louder: bring it back to about the same level.
    this.param(this.makeup.gain, 1 / (1 + p.drive * 1.5));
  }
}

class FilterInsert extends Insert {
  private readonly filter: BiquadFilterNode;
  private readonly rate: OscillatorNode;
  private readonly depth: GainNode;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'filter');
    this.filter = ctx.createBiquadFilter();
    this.rate = this.lfo(2);
    this.depth = ctx.createGain();
    this.depth.gain.value = 0;
    this.rate.connect(this.depth).connect(this.filter.detune);
    this.input.connect(this.filter).connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    const types: BiquadFilterType[] = ['lowpass', 'highpass', 'bandpass'];
    const type = types[p.mode] ?? 'lowpass';
    if (this.filter.type !== type) this.filter.type = type;
    this.param(this.filter.frequency, p.cutoff);
    this.param(this.filter.Q, p.resonance);
    this.param(this.rate.frequency, p.lfoRate);
    this.param(this.depth.gain, p.lfoDepth * 2400); // up to two octaves each way
  }
}

class PhaserInsert extends Insert {
  private readonly stages: BiquadFilterNode[] = [];
  private readonly rate: OscillatorNode;
  private readonly depth: GainNode;
  private readonly fb: GainNode;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'phaser');
    this.rate = this.lfo(0.5);
    this.depth = ctx.createGain();
    this.fb = ctx.createGain();
    this.rate.connect(this.depth);
    const sum = ctx.createGain();
    this.input.connect(sum);
    let node: AudioNode = sum;
    for (let i = 0; i < 4; i++) {
      const f = ctx.createBiquadFilter();
      f.type = 'allpass';
      f.frequency.value = 900;
      f.Q.value = 0.7;
      this.depth.connect(f.detune);
      node.connect(f);
      node = f;
      this.stages.push(f);
    }
    // A loop needs a delay in it (Web Audio mutes loops without one).
    const loop = ctx.createDelay(0.01);
    loop.delayTime.value = 0.001;
    node.connect(this.fb).connect(loop).connect(sum);
    node.connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    this.param(this.rate.frequency, p.rate);
    this.param(this.depth.gain, p.depth * 1800);
    this.param(this.fb.gain, p.feedback * 0.85);
  }
}

class TremoloInsert extends Insert {
  private readonly vca: GainNode;
  private readonly rate: OscillatorNode;
  private readonly depth: GainNode;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'tremolo');
    this.vca = ctx.createGain();
    this.rate = this.lfo(5);
    this.depth = ctx.createGain();
    this.rate.connect(this.depth).connect(this.vca.gain);
    this.input.connect(this.vca).connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    this.param(this.rate.frequency, p.rate);
    this.param(this.vca.gain, 1 - p.depth / 2);
    this.param(this.depth.gain, p.depth / 2);
  }
}

function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  const n = 8192;
  const c = new Float32Array(n);
  const steps = Math.pow(2, bits - 1);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.round(x * steps) / steps;
  }
  return c;
}

class LofiInsert extends Insert {
  private readonly shaper: WaveShaperNode;
  private readonly tone: BiquadFilterNode;
  private bits = -1;

  constructor(ctx: BaseAudioContext, id: string) {
    super(ctx, id, 'lofi');
    this.shaper = ctx.createWaveShaper();
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.input.connect(this.shaper).connect(this.tone).connect(this.wet);
  }

  protected apply(p: Record<string, number>): void {
    if (p.bits !== this.bits) {
      this.bits = p.bits;
      this.shaper.curve = crushCurve(p.bits);
    }
    this.param(this.tone.frequency, p.tone);
  }
}

export function createInsert(ctx: BaseAudioContext, e: Effect): Insert {
  switch (e.type) {
    case 'delay': return new DelayInsert(ctx, e.id);
    case 'reverb': return new ReverbInsert(ctx, e.id);
    case 'chorus': return new ChorusInsert(ctx, e.id);
    case 'distortion': return new DistortionInsert(ctx, e.id);
    case 'filter': return new FilterInsert(ctx, e.id);
    case 'phaser': return new PhaserInsert(ctx, e.id);
    case 'tremolo': return new TremoloInsert(ctx, e.id);
    case 'lofi': return new LofiInsert(ctx, e.id);
  }
}

/**
 * An ordered chain of insert effects between `input` and `output`. Effects are
 * only rebuilt when one is added, removed or moved; turning a knob just
 * updates the running effect, so it never clicks.
 */
export class InsertChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private inserts: Insert[] = [];
  private key = '';

  constructor(private readonly ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);
  }

  /** `beat` is seconds per beat, for tempo-synced delays. */
  set(list: Effect[], beat: number): void {
    const key = list.map((e) => `${e.id}:${e.type}`).join(',');
    if (key !== this.key) {
      this.key = key;
      const old = new Map(this.inserts.map((i) => [i.id, i]));
      this.input.disconnect();
      for (const i of this.inserts) i.output.disconnect();
      this.inserts = list.map((e) => {
        const keep = old.get(e.id);
        if (keep && keep.type === e.type) { old.delete(e.id); return keep; }
        return createInsert(this.ctx, e);
      });
      for (const gone of old.values()) gone.dispose();
      let node: AudioNode = this.input;
      for (const i of this.inserts) { node.connect(i.input); node = i.output; }
      node.connect(this.output);
    }
    list.forEach((e, n) => this.inserts[n].set(e, beat));
  }

  dispose(): void {
    this.output.disconnect();
    for (const i of this.inserts) i.dispose();
  }
}
