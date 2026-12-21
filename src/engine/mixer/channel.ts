import type { CompSettings, EqSettings } from '../../project/model';
import type { Effect } from '../../project/effects';
import { createInsert, type Insert } from './inserts';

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
  private readonly panner: StereoPannerNode;
  private readonly muteGain: GainNode;
  private readonly sendReverb: GainNode;
  private readonly sendDelay: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly fxIn: GainNode;
  private readonly fxOut: GainNode;
  private inserts: Insert[] = [];
  private chainKey = '';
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
    this.panner = ctx.createStereoPanner();
    this.muteGain = ctx.createGain();
    this.output = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096; // fine enough to see the low end on the EQ graph
    this.analyser.smoothingTimeConstant = 0.75;
    this.fxIn = ctx.createGain();
    this.fxOut = ctx.createGain();
    this.samples = new Float32Array(this.analyser.fftSize);

    // Pan comes before the compressor: Chromium's compressor always outputs
    // stereo, so a mono sound must already be stereo (panned, -3 dB in the
    // centre) or switching the compressor would change its level.
    this.input.connect(this.low).connect(this.mid).connect(this.high).connect(this.fxIn);
    this.fxIn.connect(this.fxOut);
    this.fxOut.connect(this.panner);
    this.panner.connect(this.compDry).connect(this.volume);
    this.panner.connect(this.comp).connect(this.compWet).connect(this.volume);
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
    this.panner.pan.setTargetAtTime(pan, this.ctx.currentTime, SMOOTH);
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

  /**
   * Bring the insert effects in line with the channel's list. Effects are
   * only rebuilt when one is added, removed or moved; knob changes just
   * update the running effect. `beat` is seconds per beat, for synced delays.
   */
  setEffects(list: Effect[], beat: number): void {
    const key = list.map((e) => `${e.id}:${e.type}`).join(',');
    if (key !== this.chainKey) {
      this.chainKey = key;
      const old = new Map(this.inserts.map((i) => [i.id, i]));
      this.fxIn.disconnect();
      for (const i of this.inserts) i.output.disconnect();
      this.inserts = list.map((e) => {
        const keep = old.get(e.id);
        if (keep && keep.type === e.type) { old.delete(e.id); return keep; }
        return createInsert(this.ctx, e);
      });
      for (const gone of old.values()) gone.dispose();
      let node: AudioNode = this.fxIn;
      for (const i of this.inserts) { node.connect(i.input); node = i.output; }
      node.connect(this.fxOut);
    }
    list.forEach((e, n) => this.inserts[n].set(e, beat));
  }

  /** The channel's spectrum now, in dB per frequency bin (for the EQ graph). */
  readSpectrum(out: Float32Array<ArrayBuffer>): void {
    this.analyser.getFloatFrequencyData(out);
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
      for (const i of this.inserts) i.dispose();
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
