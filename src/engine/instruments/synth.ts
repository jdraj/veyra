import type { SynthParams } from '../../project/model';

/**
 * A polyphonic subtractive synth: two detuned oscillators into a resonant
 * low-pass filter with its own envelope, then an amplitude envelope.
 * Built from native Web Audio nodes, so every voice runs in the browser's
 * optimised audio code.
 */

const MAX_VOICES = 16;

interface Voice {
  note: number;
  oscs: OscillatorNode[];
  filter: BiquadFilterNode;
  amp: GainNode;
  startedAt: number;
  releasedAt: number | null;
  scheduled: boolean; // played by the sequencer, not by a key you are holding
}

export function noteToHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

export class PolySynth {
  params: SynthParams;
  private voices: Voice[] = [];
  private bend = 0; // semitones
  private mod = 0; // 0..1, opens the filter
  /** One LFO for the whole synth, wired to every voice's filter (in cents). */
  private readonly lfo: OscillatorNode;
  private readonly lfoAmount: GainNode;

  constructor(private readonly ctx: BaseAudioContext, private readonly output: AudioNode, params: SynthParams) {
    this.params = { ...params };
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfoAmount = ctx.createGain();
    this.lfo.connect(this.lfoAmount);
    this.applyLfo();
    this.lfo.start();
  }

  private applyLfo(): void {
    const t = this.ctx.currentTime;
    this.lfo.frequency.setTargetAtTime(Math.max(0.02, this.params.lfoRate ?? 0.5), t, 0.02);
    this.lfoAmount.gain.setTargetAtTime((this.params.lfoDepth ?? 0) * 2400, t, 0.02);
  }

  noteOn(note: number, velocity: number, time: number): void {
    const t = Math.max(time, this.ctx.currentTime);
    // Retrigger: release any voice already holding this note.
    for (const v of this.voices) if (v.note === note && v.releasedAt === null) this.release(v, t);
    this.startVoice(note, velocity, t, false);
  }

  /**
   * Play a note from the sequencer with a known start and end. It gets its own
   * voice, so it never cuts off (or is cut off by) a key you are holding.
   */
  playNote(note: number, velocity: number, start: number, end: number): void {
    const t = Math.max(start, this.ctx.currentTime);
    const v = this.startVoice(note, velocity, t, true);
    this.release(v, Math.max(t + 0.005, end));
  }

  /** Silence every note the sequencer started, including ones not yet sounding. */
  stopScheduled(): void {
    const t = this.ctx.currentTime;
    for (const v of [...this.voices]) if (v.scheduled) this.kill(v, t);
  }

  private startVoice(note: number, velocity: number, t: number, scheduled: boolean): Voice {
    if (this.voices.length >= MAX_VOICES) this.kill(this.voices[0], t);

    const p = this.params;
    const freq = noteToHz(note);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = p.resonance;
    const amp = this.ctx.createGain();
    amp.gain.value = 0;

    const oscs = [-1, 1].map((sign) => {
      const o = this.ctx.createOscillator();
      o.type = p.wave;
      o.frequency.value = freq;
      o.detune.value = sign * (p.detune / 2) + this.bend * 100;
      o.connect(filter);
      o.start(t);
      return o;
    });
    filter.connect(amp).connect(this.output);
    this.lfoAmount.connect(filter.detune);

    const vel = Math.min(1, Math.max(0.05, velocity));
    const peak = 0.22 * vel;
    const attack = Math.max(0.001, p.attack);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + attack);
    amp.gain.setTargetAtTime(peak * p.sustain, t + attack, Math.max(0.005, p.decay / 4));

    const base = this.cutoffBase();
    const top = Math.min(18000, base + (18000 - base) * p.envAmount * (0.4 + 0.6 * vel));
    filter.frequency.setValueAtTime(base, t);
    filter.frequency.linearRampToValueAtTime(top, t + attack);
    filter.frequency.setTargetAtTime(base, t + attack, Math.max(0.005, p.decay / 3));

    const voice: Voice = { note, oscs, filter, amp, startedAt: t, releasedAt: null, scheduled };
    this.voices.push(voice);
    return voice;
  }

  noteOff(note: number, time: number): void {
    const t = Math.max(time, this.ctx.currentTime);
    for (const v of this.voices) if (v.note === note && v.releasedAt === null) this.release(v, t);
  }

  /** -1..1 from the joystick or pitch wheel; +-2 semitones. */
  setPitchBend(value: number): void {
    this.bend = value * 2;
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      v.oscs.forEach((o, i) => o.detune.setTargetAtTime((i === 0 ? -1 : 1) * (this.params.detune / 2) + this.bend * 100, t, 0.01));
    }
  }

  /** 0..1 modulation (joystick up): opens the filter on top of the cutoff knob. */
  setModulation(value: number): void {
    this.mod = Math.min(1, Math.max(0, value));
    const t = this.ctx.currentTime;
    for (const v of this.voices) if (v.releasedAt === null) v.filter.frequency.setTargetAtTime(this.cutoffBase(), t, 0.02);
  }

  setParams(p: SynthParams): void {
    this.params = { ...p };
    this.applyLfo();
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      v.filter.Q.setTargetAtTime(p.resonance, t, 0.01);
      v.oscs.forEach((o) => { o.type = p.wave; });
      if (v.releasedAt === null) v.filter.frequency.setTargetAtTime(this.cutoffBase(), t, 0.02);
    }
  }

  /** Stop for good (channel deleted, or a preview that has finished) at time `at`. */
  dispose(at = this.ctx.currentTime): void {
    if (at <= this.ctx.currentTime) this.allNotesOff();
    try { this.lfo.stop(at + 0.1); } catch { /* already stopped */ }
  }

  allNotesOff(): void {
    const t = this.ctx.currentTime;
    for (const v of [...this.voices]) this.kill(v, t);
  }

  get activeNotes(): number[] {
    return this.voices.filter((v) => v.releasedAt === null && !v.scheduled).map((v) => v.note);
  }

  private cutoffBase(): number {
    return Math.min(18000, this.params.cutoff * Math.pow(2, this.mod * 4));
  }

  private release(v: Voice, t: number): void {
    v.releasedAt = t;
    const r = Math.max(0.005, this.params.release);
    hold(v.amp.gain, t);
    v.amp.gain.setTargetAtTime(0, t, r / 4);
    const end = t + r * 1.6 + 0.02;
    for (const o of v.oscs) o.stop(end);
    v.oscs[0].onended = () => this.cleanup(v);
  }

  private kill(v: Voice, t: number): void {
    hold(v.amp.gain, t);
    v.amp.gain.setTargetAtTime(0, t, 0.005);
    for (const o of v.oscs) { try { o.stop(t + 0.03); } catch { /* stopped */ } }
    v.releasedAt = v.releasedAt ?? t;
    v.oscs[0].onended = () => this.cleanup(v);
  }

  private cleanup(v: Voice): void {
    v.amp.disconnect();
    try { this.lfoAmount.disconnect(v.filter.detune); } catch { /* already */ }
    this.voices = this.voices.filter((x) => x !== v);
  }
}

/** Freeze a parameter at whatever value it has at time t, then automate from there. */
export function hold(param: AudioParam, t: number): void {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
  else {
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
  }
}
