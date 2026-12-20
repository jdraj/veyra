/**
 * One mixer channel: input -> volume -> pan -> mute -> output, with a level
 * meter tapped after the fader. Parameter changes are smoothed over a few
 * milliseconds so knob moves never click.
 */
const SMOOTH = 0.01;

export class ChannelStrip {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly volume: GainNode;
  private readonly panner: StereoPannerNode;
  private readonly muteGain: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private peakHold = 0;

  constructor(private readonly ctx: BaseAudioContext, destination: AudioNode) {
    this.input = ctx.createGain();
    this.volume = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.muteGain = ctx.createGain();
    this.output = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.input.connect(this.volume).connect(this.panner).connect(this.muteGain).connect(this.output);
    this.muteGain.connect(this.analyser);
    this.output.connect(destination);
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
