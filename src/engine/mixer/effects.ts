/**
 * The shared effects (reverb and delay) and the master limiter.
 * Channels feed the effects through their send knobs; the effects return
 * into the master, like aux buses on a mixing desk.
 */

/** A smooth stereo reverb made from shaped noise, so it needs no files. */
export function makeImpulse(ctx: BaseAudioContext, decay: number, seed = 1): AudioBuffer {
  const len = Math.max(1, Math.round(ctx.sampleRate * decay));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let s = seed >>> 0 || 1;
  const rand = () => {
    // xorshift32: the same reverb every time, offline and live.
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0xffffffff * 2 - 1;
  };
  const pre = Math.round(ctx.sampleRate * 0.012); // short gap before the tail, like a real room
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre);
      d[i] = rand() * Math.pow(1 - t, 2.2) * Math.exp(-3 * t) * 0.6;
    }
  }
  return buf;
}

export class ReverbBus {
  readonly input: GainNode;
  private readonly convolver: ConvolverNode;
  private decay = 0;

  constructor(private readonly ctx: BaseAudioContext, destination: AudioNode) {
    this.input = ctx.createGain();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 180; // keep the low end dry and tight
    this.convolver = ctx.createConvolver();
    const ret = ctx.createGain();
    ret.gain.value = 0.9;
    this.input.connect(hp).connect(this.convolver).connect(ret).connect(destination);
  }

  setDecay(seconds: number): void {
    if (Math.abs(seconds - this.decay) < 0.02) return;
    this.decay = seconds;
    this.convolver.buffer = makeImpulse(this.ctx, seconds);
  }
}

export class DelayBus {
  readonly input: GainNode;
  private readonly delay: DelayNode;
  private readonly feedback: GainNode;
  private readonly tone: BiquadFilterNode;

  constructor(private readonly ctx: BaseAudioContext, destination: AudioNode) {
    this.input = ctx.createGain();
    this.delay = ctx.createDelay(4);
    this.feedback = ctx.createGain();
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    const ret = ctx.createGain();
    ret.gain.value = 0.8;
    this.input.connect(this.delay).connect(this.tone);
    this.tone.connect(this.feedback).connect(this.delay);
    this.tone.connect(ret).connect(destination);
  }

  set(seconds: number, feedback: number, tone: number): void {
    const t = this.ctx.currentTime;
    this.delay.delayTime.setTargetAtTime(Math.min(4, seconds), t, 0.02);
    this.feedback.gain.setTargetAtTime(Math.min(0.9, Math.max(0, feedback)), t, 0.01);
    this.tone.frequency.setTargetAtTime(tone, t, 0.01);
  }
}

/**
 * Master output guard: below -2.5 dB the sound passes untouched; above that
 * it is rounded off smoothly so it never goes past -0.3 dB. A shaping curve has
 * no lookahead, so it adds no delay (a lookahead limiter would put the music
 * a few milliseconds behind the metronome).
 */
const KNEE = 0.75; // -2.5 dB
const CEILING = 0.966; // -0.3 dB, a little headroom for MP3 conversion

/** The limiter's shape for one sample: untouched up to -2.5 dB, then rounded off below -0.3 dB. */
export function limitSample(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  return Math.sign(x) * (KNEE + (CEILING - KNEE) * Math.tanh((a - KNEE) / (CEILING - KNEE)));
}

/** The shaping curve, covering input from -2 to +2 (+6 dB of overshoot). */
export function limiterCurve(points = 8193): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) curve[i] = Math.min(0.9999, Math.max(-0.9999, limitSample((i / (points - 1)) * 4 - 2)));
  return curve;
}

export class MasterBus {
  readonly input: GainNode;
  private readonly shaper: WaveShaperNode;
  private readonly wet: GainNode;
  private readonly dry: GainNode;

  constructor(ctx: BaseAudioContext, destination: AudioNode) {
    this.input = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = limiterCurve();
    const pre = ctx.createGain();
    pre.gain.value = 0.5; // the curve's -1..+1 input stands for -2..+2
    this.wet = ctx.createGain();
    this.dry = ctx.createGain();
    this.input.connect(pre).connect(this.shaper).connect(this.wet).connect(destination);
    this.input.connect(this.dry).connect(destination);
    this.dry.gain.value = 0;
  }

  /** Switch instantly: this is a safety setting, not something you ride. */
  setLimiter(on: boolean): void {
    this.wet.gain.value = on ? 1 : 0;
    this.dry.gain.value = on ? 0 : 1;
  }
}
