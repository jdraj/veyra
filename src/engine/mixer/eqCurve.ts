import type { EqSettings } from '../../project/model';

/**
 * The response of the channel EQ, computed with the same filter formulas
 * Web Audio uses (the "Audio EQ Cookbook"), so the curve on the EQ graph is
 * what you hear. Pure maths: no audio context needed.
 */

interface Biquad { b0: number; b1: number; b2: number; a0: number; a1: number; a2: number }

function shelf(type: 'low' | 'high', f: number, gainDb: number, sr: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f) / sr;
  const cos = Math.cos(w0);
  const alpha = (Math.sin(w0) / 2) * Math.SQRT2; // shelf slope 1, as in Web Audio
  const k = 2 * Math.sqrt(A) * alpha;
  if (type === 'low') {
    return {
      b0: A * ((A + 1) - (A - 1) * cos + k), b1: 2 * A * ((A - 1) - (A + 1) * cos), b2: A * ((A + 1) - (A - 1) * cos - k),
      a0: (A + 1) + (A - 1) * cos + k, a1: -2 * ((A - 1) + (A + 1) * cos), a2: (A + 1) + (A - 1) * cos - k,
    };
  }
  return {
    b0: A * ((A + 1) + (A - 1) * cos + k), b1: -2 * A * ((A - 1) + (A + 1) * cos), b2: A * ((A + 1) + (A - 1) * cos - k),
    a0: (A + 1) - (A - 1) * cos + k, a1: 2 * ((A - 1) - (A + 1) * cos), a2: (A + 1) - (A - 1) * cos - k,
  };
}

function peaking(f: number, q: number, gainDb: number, sr: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f) / sr;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  return { b0: 1 + alpha * A, b1: -2 * cos, b2: 1 - alpha * A, a0: 1 + alpha / A, a1: -2 * cos, a2: 1 - alpha / A };
}

function magDb(b: Biquad, f: number, sr: number): number {
  const w = (2 * Math.PI * f) / sr;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = b.b0 + b.b1 * c1 + b.b2 * c2, ni = -(b.b1 * s1 + b.b2 * s2);
  const dr = b.a0 + b.a1 * c1 + b.a2 * c2, di = -(b.a1 * s1 + b.a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** The EQ's total boost or cut (dB) at each frequency. */
export function eqResponseDb(eq: EqSettings, freqs: ArrayLike<number>, sr = 48000): Float32Array {
  const bands = [shelf('low', eq.lowFreq, eq.low, sr), peaking(eq.midFreq, eq.midQ, eq.mid, sr), shelf('high', eq.highFreq, eq.high, sr)];
  const out = new Float32Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    const f = Math.min(freqs[i], sr * 0.499);
    out[i] = magDb(bands[0], f, sr) + magDb(bands[1], f, sr) + magDb(bands[2], f, sr);
  }
  return out;
}
