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

interface Voice { src: AudioBufferSourceNode; amp: GainNode; pad: number; end: number; pitched: boolean }

/** Options for playing a pad from the piano roll (melodic 808s and the like). */
export interface PitchedHit {
  /** MIDI note; 60 plays the sample at its own pitch. */
  pitch: number;
  /** When the note ends; the sound is faded out there. */
  end: number;
}

export class DrumSampler {
  pads: PadSettings[] = Array.from({ length: 16 }, () => ({ buffer: null, gain: 0.9 }));
  private voices: Voice[] = [];

  constructor(private readonly ctx: BaseAudioContext, private readonly output: AudioNode) {}

  /** Play a pad. Returns a function that fades the hit out early (for held keys). */
  trigger(pad: number, velocity: number, time: number, pitched?: PitchedHit): ((t: number) => void) | null {
    const settings = this.pads[pad];
    if (!settings?.buffer) return null;
    const t = Math.max(time, this.ctx.currentTime);

    // A pitched pad is one voice, like an 808 in a bass line: a new note cuts the last one.
    if (pitched) {
      for (const v of this.voices) {
        if (v.pad === pad && v.pitched && v.end > t) this.fade(v, t, 0.006);
      }
    }

    if (settings.chokeGroup !== undefined) {
      for (const v of this.voices) {
        if (v.pad !== pad && this.pads[v.pad]?.chokeGroup === settings.chokeGroup && v.end > t) {
          this.fade(v, t, 0.008);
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
    let end = t + settings.buffer.duration;
    if (pitched) {
      const rate = Math.pow(2, (pitched.pitch - 60) / 12);
      src.playbackRate.value = rate;
      end = t + settings.buffer.duration / rate;
      if (pitched.end < end) {
        amp.gain.setValueAtTime(amp.gain.value, Math.max(t, pitched.end));
        amp.gain.setTargetAtTime(0, Math.max(t, pitched.end), 0.012);
        src.stop(Math.max(t, pitched.end) + 0.08);
        end = pitched.end + 0.08;
      }
    }
    const voice: Voice = { src, amp, pad, end, pitched: !!pitched };
    this.voices.push(voice);
    src.onended = () => {
      amp.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
    };
    return (at: number) => { if (voice.end > at) this.fade(voice, at, 0.02); };
  }

  private fade(v: Voice, t: number, tc: number): void {
    v.amp.gain.cancelScheduledValues(t);
    v.amp.gain.setTargetAtTime(0, t, tc);
    try { v.src.stop(t + tc * 6); } catch { /* already stopped */ }
    v.end = t + tc * 6;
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
