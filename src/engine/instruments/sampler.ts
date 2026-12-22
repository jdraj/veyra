/**
 * The drum sampler: 16 pads, each holding one sample. Every hit is a new
 * buffer source started at an exact audio time, so pads can overlap and
 * sequenced hits land on the sample.
 */
import type { EqSettings, PadEnvelope } from '../../project/model';
import { hold } from './synth';

export interface PadSettings {
  buffer: AudioBuffer | null;
  gain: number;
  /** Tuning in semitones. */
  pitch?: number;
  /** Fade in, hold, fade out; missing = play the whole sample. */
  env?: PadEnvelope;
  /** This sound's own EQ. */
  eq?: EqSettings;
  /** Pads in the same choke group cut each other off (closed hat stops open hat). */
  chokeGroup?: number;
  /** Muted, or not soloed: it doesn't cut off other pads either. */
  silent?: boolean;
}

interface Voice { src: AudioBufferSourceNode; amp: GainNode; pad: number; end: number; pitched: boolean }

/** Options for playing a pad from the piano roll (melodic 808s and the like). */
export interface PitchedHit {
  /** MIDI note; 60 plays the sample at its own pitch. */
  pitch: number;
  /** When the note ends; the sound is faded out there. */
  end: number;
  /** Fade-in and fade-out in seconds (missing = a click-free few ms out, no fade in). */
  fadeIn?: number;
  fadeOut?: number;
}

/** A pad's decay falls by this many time constants (about -43 dB), the same curve the Sound shaper draws. */
export const PAD_DECAY_TC = 5;

function padEq(ctx: BaseAudioContext, src: AudioNode, eq: EqSettings): AudioNode {
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = eq.lowFreq;
  low.gain.value = eq.low;
  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = eq.midFreq;
  mid.Q.value = eq.midQ;
  mid.gain.value = eq.mid;
  const high = ctx.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = eq.highFreq;
  high.gain.value = eq.high;
  return src.connect(low).connect(mid).connect(high);
}

export class DrumSampler {
  pads: PadSettings[] = Array.from({ length: 16 }, () => ({ buffer: null, gain: 0.9 }));
  /** Where each pad's hits go: its mute gate, or its own effects in front of that (missing = the shared output). */
  padOutputs: (AudioNode | undefined)[] = [];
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

    if (settings.chokeGroup !== undefined && !settings.silent) {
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
    const peak = settings.gain * Math.pow(Math.min(1, Math.max(0, velocity)), 1.5);
    amp.gain.value = peak;
    let head: AudioNode = src;
    const eq = settings.eq;
    if (eq && (eq.low !== 0 || eq.mid !== 0 || eq.high !== 0)) {
      head = padEq(this.ctx, src, eq);
    }
    head.connect(amp).connect(this.padOutputs[pad] ?? this.output);
    src.start(t);
    const rate = Math.pow(2, ((settings.pitch ?? 0) + (pitched ? pitched.pitch - 60 : 0)) / 12);
    src.playbackRate.value = rate;
    let end = t + settings.buffer.duration / rate;
    const env = settings.env;
    if (env) {
      if (env.attack > 0.0005) {
        amp.gain.setValueAtTime(0, t);
        amp.gain.linearRampToValueAtTime(peak, t + env.attack);
      } else amp.gain.setValueAtTime(peak, t);
      const fall = t + env.attack + env.hold;
      amp.gain.setValueAtTime(peak, fall);
      amp.gain.setTargetAtTime(0, fall, env.decay / PAD_DECAY_TC);
      if (fall + env.decay < end) {
        end = fall + env.decay;
        src.stop(end);
      }
    }
    if (pitched?.fadeIn && pitched.end < end) {
      amp.gain.cancelScheduledValues(t);
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(peak, t + pitched.fadeIn);
    }
    if (pitched && pitched.end < end) {
      const at = Math.max(t, pitched.end);
      if (pitched.fadeOut) {
        // A long, even fade that is silent by `end`.
        const from = Math.max(t + (pitched.fadeIn ?? 0), at - pitched.fadeOut);
        amp.gain.setValueAtTime(peak, from);
        amp.gain.linearRampToValueAtTime(0, at);
        src.stop(at + 0.01);
        end = at + 0.01;
      } else {
        hold(amp.gain, at);
        amp.gain.setTargetAtTime(0, at, 0.012);
        src.stop(at + 0.08);
        end = at + 0.08;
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
