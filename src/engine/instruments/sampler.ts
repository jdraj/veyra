/**
 * The drum sampler: 16 pads, each holding one sample. Every hit is a new
 * buffer source started at an exact audio time, so pads can overlap and
 * sequenced hits land on the sample.
 */
export interface PadSettings {
  buffer: AudioBuffer | null;
  gain: number;
  /** Pads in the same choke group cut each other off (closed hat stops open hat). */
  chokeGroup?: number;
}

interface Voice { src: AudioBufferSourceNode; amp: GainNode; pad: number; end: number }

export class DrumSampler {
  pads: PadSettings[] = Array.from({ length: 16 }, () => ({ buffer: null, gain: 0.9 }));
  private voices: Voice[] = [];

  constructor(private readonly ctx: BaseAudioContext, private readonly output: AudioNode) {}

  trigger(pad: number, velocity: number, time: number): void {
    const settings = this.pads[pad];
    if (!settings?.buffer) return;
    const t = Math.max(time, this.ctx.currentTime);

    if (settings.chokeGroup !== undefined) {
      for (const v of this.voices) {
        if (v.pad !== pad && this.pads[v.pad]?.chokeGroup === settings.chokeGroup && v.end > t) {
          v.amp.gain.setTargetAtTime(0, t, 0.008);
          v.src.stop(t + 0.05);
          v.end = t + 0.05;
        }
      }
    }

    const src = this.ctx.createBufferSource();
    src.buffer = settings.buffer;
    const amp = this.ctx.createGain();
    // A gentle curve: soft hits are quieter but never vanish.
    amp.gain.value = settings.gain * Math.pow(Math.min(1, Math.max(0, velocity)), 1.5);
    src.connect(amp).connect(this.output);
    src.start(t);
    const voice: Voice = { src, amp, pad, end: t + settings.buffer.duration };
    this.voices.push(voice);
    src.onended = () => {
      amp.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
    };
  }

  /** Silence everything (used on stop and panic). */
  stopAll(): void {
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      v.amp.gain.setTargetAtTime(0, t, 0.01);
      try { v.src.stop(t + 0.06); } catch { /* already stopped */ }
    }
  }
}
