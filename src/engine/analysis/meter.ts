/**
 * Measuring rendered audio: loudness (LUFS, as streaming services measure it),
 * peaks, how the energy splits across low, mid and high frequencies, and
 * stereo width. Plain math on sample arrays, so it runs anywhere (and in tests)
 * without Web Audio.
 */

/** Second-order filter coefficients, normalised so a0 = 1. */
export interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

function norm(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Biquad {
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function lowPass(f: number, sr: number, q = Math.SQRT1_2): Biquad {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr, c = Math.cos(w), a = Math.sin(w) / (2 * q);
  return norm((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a);
}

export function highPass(f: number, sr: number, q = Math.SQRT1_2): Biquad {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr, c = Math.cos(w), a = Math.sin(w) / (2 * q);
  return norm((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a);
}

/** Run a chain of filters over a signal (returns a new array). */
export function filter(x: Float32Array, chain: Biquad[]): Float32Array {
  let src = x;
  for (const f of chain) {
    const out = new Float32Array(src.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < src.length; i++) {
      const x0 = src[i];
      const y0 = f.b0 * x0 + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
      out[i] = y0; x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    }
    src = out;
  }
  return src;
}

const toDb = (power: number) => (power > 1e-12 ? 10 * Math.log10(power) : -120);
const ampDb = (a: number) => (a > 1e-6 ? 20 * Math.log10(a) : -120);

/**
 * The "K-weighting" of ITU-R BS.1770: a gentle boost of the highs and a cut
 * below about 40 Hz, roughly how loud we hear things. Coefficients worked out
 * for any sample rate the way libebur128 does it.
 */
function kWeighting(sr: number): Biquad[] {
  let f0 = 1681.974450955533, q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / sr);
  const vh = Math.pow(10, 3.999843853973347 / 20), vb = Math.pow(vh, 0.4996667741545416);
  let a0 = 1 + k / q + k * k;
  const shelf = { b0: (vh + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - vh)) / a0, b2: (vh - (vb * k) / q + k * k) / a0, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  f0 = 38.13547087602444; q = 0.5003270373238773;
  k = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + k / q + k * k;
  const hp = { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  return [shelf, hp];
}

export interface Loudness {
  /** Integrated loudness of the whole thing, LUFS (-14 is a common streaming level). */
  integrated: number;
  /** The loudest 3-second stretch, LUFS. */
  shortTermMax: number;
}

/** Loudness as streaming services measure it (ITU-R BS.1770 / EBU R128, with gating). */
export function loudness(chans: Float32Array[], sr: number): Loudness {
  const weighted = chans.map((c) => filter(c, kWeighting(sr)));
  const step = Math.round(sr * 0.1); // 100 ms
  const steps = Math.floor((chans[0]?.length ?? 0) / step);
  // Mean square of each 100 ms piece, summed over channels.
  const piece = new Float64Array(steps);
  for (const w of weighted) {
    for (let s = 0; s < steps; s++) {
      let sum = 0;
      for (let i = s * step, end = i + step; i < end; i++) sum += w[i] * w[i];
      piece[s] += sum / step;
    }
  }
  const windowed = (n: number) => {
    const out: number[] = [];
    for (let s = 0; s + n <= steps; s++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += piece[s + k];
      out.push(sum / n);
    }
    return out;
  };
  const lufs = (z: number) => -0.691 + toDb(z);
  const blocks = windowed(4); // 400 ms blocks with 75% overlap
  const loud = blocks.filter((z) => lufs(z) > -70);
  let integrated = -120;
  if (loud.length) {
    const rel = lufs(loud.reduce((a, b) => a + b, 0) / loud.length) - 10;
    const kept = loud.filter((z) => lufs(z) > rel);
    if (kept.length) integrated = lufs(kept.reduce((a, b) => a + b, 0) / kept.length);
  }
  const short = windowed(Math.min(30, Math.max(1, steps)));
  const shortTermMax = short.length ? Math.max(...short.map(lufs)) : -120;
  return { integrated: Math.max(-120, integrated), shortTermMax: Math.max(-120, shortTermMax) };
}

/** The highest sample, in dB below full scale. */
export function samplePeakDb(chans: Float32Array[]): number {
  let peak = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
  return ampDb(peak);
}

/**
 * An estimate of the "true peak": the wave can swing higher between samples
 * than the samples themselves, which shows up after MP3 or streaming conversion.
 * Checked at 4x resolution, only around the loudest samples.
 */
export function truePeakDb(chans: Float32Array[]): number {
  const taps = 8;
  const h = (t: number) => {
    if (t === 0) return 1;
    if (Math.abs(t) >= taps) return 0;
    const x = Math.PI * t;
    return (Math.sin(x) / x) * (0.5 + 0.5 * Math.cos(x / taps));
  };
  const phases = [0.25, 0.5, 0.75].map((f) => Array.from({ length: taps * 2 }, (_, k) => h(f - (k - taps + 1))));
  let peak = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const near = peak * 0.7;
  let best = peak;
  for (const c of chans) {
    for (let i = 0; i < c.length - 1; i++) {
      if (Math.abs(c[i]) < near && Math.abs(c[i + 1]) < near) continue;
      for (const coef of phases) {
        let y = 0;
        for (let k = 0; k < coef.length; k++) {
          const j = i + k - taps + 1;
          if (j >= 0 && j < c.length) y += c[j] * coef[k];
        }
        best = Math.max(best, Math.abs(y));
      }
    }
  }
  return ampDb(best);
}

/** Samples at or over full scale (they distort). */
export function clippedSamples(chans: Float32Array[]): number {
  let n = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) if (Math.abs(c[i]) >= 0.999) n++;
  return n;
}

export function mono(chans: Float32Array[]): Float32Array {
  if (chans.length === 1) return chans[0];
  const out = new Float32Array(chans[0].length);
  for (const c of chans) for (let i = 0; i < out.length; i++) out[i] += c[i] / chans.length;
  return out;
}

/** The filters that cut out one band between `lo` and `hi` Hz (0 or Infinity = open-ended), 24 dB per octave. */
function bandChain(lo: number, hi: number, sr: number): Biquad[] {
  const chain: Biquad[] = [];
  if (lo > 0) chain.push(highPass(lo, sr), highPass(lo, sr));
  if (Number.isFinite(hi)) chain.push(lowPass(hi, sr), lowPass(hi, sr));
  return chain;
}

/**
 * Split a signal at the given crossover frequencies and measure each band's
 * power in short frames. `edges` [120, 500] gives three bands: under 120 Hz,
 * 120 to 500 Hz, and over 500 Hz.
 */
export function bandFrames(x: Float32Array, sr: number, edges: number[], frameSeconds = 0.05): Float32Array[] {
  const size = Math.max(1, Math.round(sr * frameSeconds));
  const frames = Math.max(1, Math.floor(x.length / size));
  const bounds = [0, ...edges, Infinity];
  const out: Float32Array[] = [];
  for (let b = 0; b < bounds.length - 1; b++) {
    const y = filter(x, bandChain(bounds[b], bounds[b + 1], sr));
    const f = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (let j = i * size, end = Math.min(y.length, j + size); j < end; j++) sum += y[j] * y[j];
      f[i] = sum / size;
    }
    out.push(f);
  }
  return out;
}

/** Each band's share of the total energy, 0..1. */
export function bandShares(frames: Float32Array[]): number[] {
  const sums = frames.map((f) => f.reduce((a, b) => a + b, 0));
  const total = sums.reduce((a, b) => a + b, 0);
  return sums.map((s) => (total > 0 ? s / total : 0));
}

export interface Stereo {
  /** 1 = the same in both speakers (mono), 0 = unrelated, below 0 = out of phase (parts cancel in mono). */
  correlation: number;
  /** How much "side" (difference) there is next to the "mid" (centre), dB. Below -20 is nearly mono; around -6 is wide. */
  widthDb: number;
  /** Correlation of the part under 120 Hz; it should stay close to 1 so the bass is centred. */
  lowCorrelation: number;
}

function correlation(l: Float32Array, r: Float32Array): number {
  let lr = 0, ll = 0, rr = 0;
  for (let i = 0; i < l.length; i++) { lr += l[i] * r[i]; ll += l[i] * l[i]; rr += r[i] * r[i]; }
  return ll > 1e-9 && rr > 1e-9 ? lr / Math.sqrt(ll * rr) : 1;
}

export function stereo(chans: Float32Array[], sr: number): Stereo {
  if (chans.length < 2) return { correlation: 1, widthDb: -120, lowCorrelation: 1 };
  const [l, r] = chans;
  let mid = 0, side = 0;
  for (let i = 0; i < l.length; i++) { const m = (l[i] + r[i]) / 2, s = (l[i] - r[i]) / 2; mid += m * m; side += s * s; }
  const lowL = filter(l, bandChain(0, 120, sr)), lowR = filter(r, bandChain(0, 120, sr));
  return { correlation: correlation(l, r), widthDb: mid > 1e-12 ? toDb(side / mid) : -120, lowCorrelation: correlation(lowL, lowR) };
}

export interface Clash {
  a: number;
  b: number;
  band: number;
  /** How much of the quieter part's energy in this band sits under the other at the same moments, 0..1. */
  overlap: number;
  /** How much louder `a` is than `b` in this band, dB. */
  gapDb: number;
}

/**
 * Find pairs of parts that fill the same frequency band at the same time, so
 * they blur into each other ("masking"): for example a kick and an 808 both
 * booming under 120 Hz on the same beats. `parts[i][band]` holds per-frame power.
 */
export function findClashes(parts: Float32Array[][], opts: { minShare?: number; maxGapDb?: number; minOverlap?: number } = {}): Clash[] {
  const minShare = opts.minShare ?? 0.15, maxGap = opts.maxGapDb ?? 9, minOverlap = opts.minOverlap ?? 0.5;
  const sums = parts.map((bands) => bands.map((f) => f.reduce((a, b) => a + b, 0)));
  const totals = sums.map((s) => s.reduce((a, b) => a + b, 0));
  const bands = parts[0]?.length ?? 0;
  const loudest = Array.from({ length: bands }, (_, b) => Math.max(0, ...sums.map((s) => s[b])));
  const out: Clash[] = [];
  for (let b = 0; b < bands; b++) {
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const ei = sums[i][b], ej = sums[j][b];
        if (!(totals[i] > 0 && totals[j] > 0)) continue;
        if (ei / totals[i] < minShare || ej / totals[j] < minShare) continue;
        // Parts far quieter than the loudest in this band don't matter much.
        if (toDb(Math.min(ei, ej) / loudest[b]) < -20) continue;
        const gap = toDb(ei / ej);
        if (Math.abs(gap) > maxGap) continue;
        const fi = parts[i][b], fj = parts[j][b];
        let both = 0;
        for (let k = 0; k < Math.min(fi.length, fj.length); k++) both += Math.min(fi[k], fj[k]);
        const overlap = both / Math.min(ei, ej);
        if (overlap >= minOverlap) out.push({ a: i, b: j, band: b, overlap, gapDb: gap });
      }
    }
  }
  return out.sort((x, y) => y.overlap - x.overlap);
}
