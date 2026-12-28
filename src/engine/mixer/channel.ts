import type { CompSettings, EqSettings } from '../../project/model';
import type { Effect } from '../../project/effects';
import { InsertChain } from './inserts';

/**
 * One mixer channel:
 *
 *   input -> EQ (low shelf, mid bell, high shelf) -> insert effects -> pan -> compressor (or bypass)
 *         -> volume -> mute -> output
 *                                  \-> reverb send, delay send (post-fader)
 *
 * A level meter is tapped after the mute. Parameter changes are smoothed over
 * a few milliseconds so knob moves never click.
 */
const SMOOTH = 0.01;

export interface SendTargets { reverb: AudioNode; delay: AudioNode }

export class ChannelStrip {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly low: BiquadFilterNode;
  private readonly mid: BiquadFilterNode;
  private readonly high: BiquadFilterNode;
  private readonly comp: DynamicsCompressorNode;
  private readonly compWet: GainNode;
  private readonly compDry: GainNode;
  private readonly volume: GainNode;
  private readonly panner: Panner;
  private readonly muteGain: GainNode;
  private readonly sendReverb: GainNode;
  private readonly sendDelay: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly chain: InsertChain;
  private peakHold = 0;
  private compOn = false;

  constructor(private readonly ctx: BaseAudioContext, destination: AudioNode, sends?: SendTargets) {
    this.input = ctx.createGain();
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 120;
    this.mid = ctx.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.Q.value = 0.9;
    this.mid.frequency.value = 1000;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 8000;
    for (const f of [this.low, this.mid, this.high]) f.gain.value = 0;

    this.comp = ctx.createDynamicsCompressor();
    this.comp.knee.value = 6;
    this.comp.attack.value = 0.005;
    this.comp.release.value = 0.15;
    this.compWet = ctx.createGain();
    this.compWet.gain.value = 0;
    this.compDry = ctx.createGain();

    this.volume = ctx.createGain();
    this.panner = new Panner(ctx, sends ? Math.SQRT1_2 : 1);
    this.muteGain = ctx.createGain();
    this.output = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096; // fine enough to see the low end on the EQ graph
    this.analyser.smoothingTimeConstant = 0.75;
    this.chain = new InsertChain(ctx);
    this.samples = new Float32Array(this.analyser.fftSize);

    // Pan comes before the compressor: Chromium's compressor always outputs
    // stereo, so a mono sound must already be stereo (panned, -3 dB in the
    // centre) or switching the compressor would change its level.
    this.input.connect(this.low).connect(this.mid).connect(this.high).connect(this.chain.input);
    this.chain.output.connect(this.panner.input);
    this.panner.output.connect(this.compDry).connect(this.volume);
    this.panner.output.connect(this.comp).connect(this.compWet).connect(this.volume);
    this.volume.connect(this.muteGain).connect(this.output);
    this.muteGain.connect(this.analyser);
    this.output.connect(destination);

    this.sendReverb = ctx.createGain();
    this.sendDelay = ctx.createGain();
    this.sendReverb.gain.value = 0;
    this.sendDelay.gain.value = 0;
    if (sends) {
      this.muteGain.connect(this.sendReverb).connect(sends.reverb);
      this.muteGain.connect(this.sendDelay).connect(sends.delay);
    }
  }

  setGain(gain: number): void {
    this.volume.gain.setTargetAtTime(gain, this.ctx.currentTime, SMOOTH);
  }

  setPan(pan: number): void {
    this.panner.set(pan, this.ctx.currentTime);
  }

  setAudible(audible: boolean): void {
    this.muteGain.gain.setTargetAtTime(audible ? 1 : 0, this.ctx.currentTime, SMOOTH);
  }

  setEq(eq: EqSettings): void {
    const t = this.ctx.currentTime;
    this.low.gain.setTargetAtTime(eq.low, t, SMOOTH);
    this.low.frequency.setTargetAtTime(eq.lowFreq, t, SMOOTH);
    this.mid.Q.setTargetAtTime(eq.midQ, t, SMOOTH);
    this.high.frequency.setTargetAtTime(eq.highFreq, t, SMOOTH);
    this.mid.gain.setTargetAtTime(eq.mid, t, SMOOTH);
    this.mid.frequency.setTargetAtTime(eq.midFreq, t, SMOOTH);
    this.high.gain.setTargetAtTime(eq.high, t, SMOOTH);
  }

  setComp(c: CompSettings): void {
    const t = this.ctx.currentTime;
    this.comp.threshold.setTargetAtTime(c.threshold, t, SMOOTH);
    this.comp.ratio.setTargetAtTime(c.ratio, t, SMOOTH);
    if (c.on !== this.compOn) {
      this.compOn = c.on;
      this.compWet.gain.setTargetAtTime(c.on ? 1 : 0, t, SMOOTH);
      this.compDry.gain.setTargetAtTime(c.on ? 0 : 1, t, SMOOTH);
    }
  }

  /** Bring the insert effects in line with the channel's list. `beat` is seconds per beat. */
  setEffects(list: Effect[], beat: number): void {
    this.chain.set(list, beat);
  }

  /** The channel's spectrum now, in dB per frequency bin (for the EQ graph). */
  readSpectrum(out: Float32Array<ArrayBuffer>): void {
    this.analyser.getFloatFrequencyData(out);
  }

  /** The latest stretch of the channel's sound, sample by sample (for a scope). */
  readWaveform(out: Float32Array<ArrayBuffer>): void {
    this.analyser.getFloatTimeDomainData(out);
  }

  get spectrumBins(): number {
    return this.analyser.frequencyBinCount;
  }

  /** How many dB the compressor is turning the sound down right now. */
  get gainReduction(): number {
    return this.compOn ? -this.comp.reduction : 0;
  }

  setSends(reverb: number, delay: number): void {
    const t = this.ctx.currentTime;
    this.sendReverb.gain.setTargetAtTime(reverb, t, SMOOTH);
    this.sendDelay.gain.setTargetAtTime(delay, t, SMOOTH);
  }

  /** Take the strip out of the mix (its channel was deleted). */
  dispose(): void {
    const t = this.ctx.currentTime;
    this.muteGain.gain.setTargetAtTime(0, t, 0.005);
    // Disconnect a moment later so a sound that is still ringing fades instead of clicking.
    const off = () => {
      this.output.disconnect(); this.sendReverb.disconnect(); this.sendDelay.disconnect();
      this.chain.dispose();
    };
    if (typeof setTimeout === 'function' && 'close' in this.ctx) setTimeout(off, 60);
    else off();
  }

  /** Peak level (linear) since the last call, with a gentle fall-off for display. */
  readPeak(): number {
    this.analyser.getFloatTimeDomainData(this.samples);
    let peak = 0;
    for (let i = 0; i < this.samples.length; i++) {
      const v = Math.abs(this.samples[i]);
      if (v > peak) peak = v;
    }
    this.peakHold = Math.max(peak, this.peakHold * 0.85);
    return this.peakHold;
  }
}

/**
 * Pan that treats mono and stereo sounds the same. Chromium's StereoPannerNode
 * takes 3 dB off a mono sound in the centre but not a stereo one, so one
 * stereo sample (or a stereo effect) on a channel made everything on it 3 dB
 * louder while it played. Here the input is always made stereo first, then
 * each side gets an equal-power gain: a mono sound in the centre is -3 dB
 * (as before, via `trim`), hard right it is full level on the right, and a
 * stereo sound follows the same law. The master uses trim 1 (unity).
 */
export class Panner {
  readonly input: GainNode;
  readonly output: ChannelMergerNode;
  private readonly left: GainNode;
  private readonly right: GainNode;

  constructor(ctx: BaseAudioContext, private readonly trim = Math.SQRT1_2) {
    this.input = ctx.createGain();
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.input.channelInterpretation = 'speakers';
    const split = ctx.createChannelSplitter(2);
    this.left = ctx.createGain();
    this.right = ctx.createGain();
    this.output = ctx.createChannelMerger(2);
    this.input.connect(split);
    split.connect(this.left, 0).connect(this.output, 0, 0);
    split.connect(this.right, 1).connect(this.output, 0, 1);
    const [l, r] = panGains(0, trim);
    this.left.gain.value = l;
    this.right.gain.value = r;
  }

  set(pan: number, at: number): void {
    const [l, r] = panGains(pan, this.trim);
    this.left.gain.setTargetAtTime(l, at, SMOOTH);
    this.right.gain.setTargetAtTime(r, at, SMOOTH);
  }
}

/** Equal-power gains for each side: unity in the centre before `trim`, sqrt 2 on the side panned to. */
export function panGains(pan: number, trim = 1): [number, number] {
  const theta = ((Math.min(1, Math.max(-1, pan)) + 1) * Math.PI) / 4;
  return [Math.SQRT2 * Math.cos(theta) * trim, Math.SQRT2 * Math.sin(theta) * trim];
}
