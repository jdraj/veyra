/**
 * Built-in sampled instruments (piano, electric piano, guitars, bass).
 *
 * Veyra ships no recordings for these: each instrument is synthesised here as
 * plain numbers (no Web Audio), one "sample" every few semitones, the same way
 * a real multisampled instrument is laid out. The engine pitches the nearest
 * sample to the note you play. Being pure functions, they render the same on
 * every machine and can be unit tested without a browser.
 */

export interface TonalInstrument {
  id: string;
  name: string;
  /** How long a sample is at middle C (lower notes ring longer). */
  seconds: number;
  /** Lowest and highest note that has its own sample. */
  low: number;
  high: number;
  render: (note: number, sampleRate: number) => Float32Array;
}

/** A sample every this many semitones; notes in between are pitched by up to +-2. */
export const ROOT_SPACING = 4;

const TWO_PI = Math.PI * 2;

export function noteHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

/** The sampled note to pitch for `note`. */
export function nearestRoot(inst: TonalInstrument, note: number): number {
  const n = Math.min(inst.high, Math.max(inst.low, note));
  return inst.low + Math.round((n - inst.low) / ROOT_SPACING) * ROOT_SPACING;
}

function lengthFor(inst: { seconds: number }, note: number, sr: number): number {
  const s = inst.seconds * Math.min(1.6, Math.max(0.45, Math.pow(2, (60 - note) / 30)));
  return Math.round(s * sr);
}

/** Deterministic white noise. */
function noise(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2147483648 - 1;
  };
}

/** One-pole filters, enough for shaping these sounds. */
function lowpass(d: Float32Array, hz: number, sr: number): void {
  const a = Math.exp(-TWO_PI * hz / sr);
  let y = 0;
  for (let i = 0; i < d.length; i++) { y = (1 - a) * d[i] + a * y; d[i] = y; }
}
function highpass(d: Float32Array, hz: number, sr: number): void {
  const a = Math.exp(-TWO_PI * hz / sr);
  let y = 0, px = 0;
  for (let i = 0; i < d.length; i++) { y = a * (y + d[i] - px); px = d[i]; d[i] = y; }
}

/** Fade in over 1 ms and out over the last 60 ms, then scale the peak to `peak`. */
function finish(d: Float32Array, sr: number, peak = 0.8): Float32Array {
  const fin = Math.round(sr * 0.001), fout = Math.min(d.length >> 1, Math.round(sr * 0.06));
  for (let i = 0; i < fin; i++) d[i] *= i / fin;
  for (let i = 0; i < fout; i++) d[d.length - 1 - i] *= i / fout;
  let m = 0;
  for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  return d;
}

// ---------- piano: additive strings with a little inharmonicity ----------

function piano(note: number, sr: number): Float32Array {
  const len = lengthFor(PIANO, note, sr);
  const d = new Float32Array(len);
  const f0 = noteHz(note);
  const B = 0.00008 * Math.pow(2, (note - 60) / 18); // stiffer (more stretched) up high
  const maxHz = Math.min(sr * 0.45, 14000);
  const baseT = 2.6 * Math.pow(2, (60 - note) / 20);
  const rnd = noise(note * 7919 + 1);
  for (let n = 1; n <= 40; n++) {
    const fn = n * f0 * Math.sqrt(1 + B * n * n);
    if (fn > maxHz) break;
    // Hammer strikes ~1/8 along the string: some partials are weak.
    const amp = Math.abs(Math.sin(Math.PI * n * 0.125)) / Math.pow(n, 1.1);
    const tFast = Math.max(0.05, 0.4 * baseT / (1 + 0.5 * n));
    const tSlow = Math.max(0.15, baseT / (1 + 0.25 * n));
    const w1 = TWO_PI * fn / sr, w2 = TWO_PI * fn * 1.0007 / sr; // two strings, slightly apart
    const ph = rnd() * Math.PI;
    const k1 = Math.exp(-1 / (tFast * sr)), k2 = Math.exp(-1 / (tSlow * sr));
    let e1 = 0.55 * amp, e2 = 0.45 * amp;
    // Sines by rotation (one multiply-add per sample instead of Math.sin): much faster.
    const c1 = Math.cos(w1), s1 = Math.sin(w1), c2 = Math.cos(w2), s2 = Math.sin(w2);
    let x1 = Math.cos(ph), y1 = Math.sin(ph), x2 = x1, y2 = y1;
    for (let i = 0; i < len; i++) {
      d[i] += (e1 + e2) * (y1 + 0.8 * y2);
      const nx1 = x1 * c1 - y1 * s1; y1 = x1 * s1 + y1 * c1; x1 = nx1;
      const nx2 = x2 * c2 - y2 * s2; y2 = x2 * s2 + y2 * c2; x2 = nx2;
      e1 *= k1; e2 *= k2;
      if (e2 < 1e-5 && e1 < 1e-5) break; // this partial has died away
    }
  }
  // The hammer thump.
  const thump = Math.round(sr * 0.012);
  const hn = noise(note + 99);
  const t = new Float32Array(thump);
  for (let i = 0; i < thump; i++) t[i] = hn() * (1 - i / thump) * 0.25;
  lowpass(t, Math.min(4000, f0 * 6), sr);
  for (let i = 0; i < thump; i++) d[i] += t[i];
  lowpass(d, 9000, sr);
  return finish(d, sr);
}

// ---------- electric piano: FM tine with a bell on top ----------

function epiano(note: number, sr: number): Float32Array {
  const len = lengthFor(EPIANO, note, sr);
  const d = new Float32Array(len);
  const f = noteHz(note);
  const T = 1.8 * Math.pow(2, (60 - note) / 24);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const idx = 1.4 * Math.exp(-t / 0.35) + 0.15;
    const body = Math.sin(TWO_PI * f * t + idx * Math.sin(TWO_PI * f * t)) * Math.exp(-t / T);
    const tine = 0.18 * Math.sin(TWO_PI * f * 7.02 * t) * Math.exp(-t / 0.06);
    d[i] = body + tine;
  }
  // A slow tremolo, like a classic suitcase piano.
  for (let i = 0; i < len; i++) d[i] *= 1 - 0.12 * (0.5 - 0.5 * Math.cos(TWO_PI * 4.5 * i / sr));
  return finish(d, sr, 0.75);
}

// ---------- guitars and bass: plucked strings (Karplus-Strong) ----------

interface StringOpts { brightness: number; sustain: number; pickPos: number; seed: number }

/** A plucked string, tuned exactly with a fractional (all-pass) delay. */
export function pluckedString(note: number, sr: number, len: number, o: StringOpts): Float32Array {
  const f = noteHz(note);
  // The averaging loss filter adds half a sample of delay.
  const period = sr / f - 0.5;
  let N = Math.floor(period);
  let frac = period - N;
  if (frac < 0.1) { N -= 1; frac += 1; } // keep the all-pass well behaved
  const C = (1 - frac) / (1 + frac);
  const buf = new Float32Array(N);
  const rnd = noise(o.seed);
  for (let i = 0; i < N; i++) buf[i] = rnd();
  // Pluck shape: softer picks have fewer highs; the pick position notches some harmonics.
  let y = 0;
  const a = 1 - o.brightness;
  for (let i = 0; i < N; i++) { y = (1 - a) * buf[i] + a * y; buf[i] = y; }
  const p = Math.max(1, Math.round(N * o.pickPos));
  const shaped = buf.map((v, i) => v - buf[(i + p) % N]);
  buf.set(shaped);
  // Per-period loss so that the note decays in about `sustain` seconds (60 dB) whatever its pitch.
  const rho = Math.pow(10, -3 / (o.sustain * f));
  const out = new Float32Array(len);
  let idx = 0, prev = 0, apX = 0, apY = 0;
  for (let i = 0; i < len; i++) {
    const cur = buf[idx];
    out[i] = cur;
    const avg = rho * 0.5 * (cur + prev);
    prev = cur;
    // First-order all-pass for the fractional part of the delay.
    const ap = C * avg + apX - C * apY;
    apX = avg; apY = ap;
    buf[idx] = ap;
    idx = idx + 1 === N ? 0 : idx + 1;
  }
  return out;
}

function guitarClean(note: number, sr: number): Float32Array {
  const len = lengthFor(GUITAR_CLEAN, note, sr);
  const d = pluckedString(note, sr, len, { brightness: 0.7, sustain: 3.2, pickPos: 0.18, seed: note * 31 + 7 });
  // A neck pickup: a gentle top end, a touch of chorus-like second string.
  const d2 = pluckedString(note, sr, len, { brightness: 0.6, sustain: 3.0, pickPos: 0.22, seed: note * 17 + 3 });
  for (let i = 0; i < len; i++) d[i] = d[i] + 0.35 * d2[Math.max(0, i - Math.round(sr * 0.0008))];
  highpass(d, 90, sr);
  lowpass(d, 5200, sr);
  return finish(d, sr, 0.7);
}

function guitarDrive(note: number, sr: number): Float32Array {
  const len = lengthFor(GUITAR_DRIVE, note, sr);
  const d = pluckedString(note, sr, len, { brightness: 0.85, sustain: 5, pickPos: 0.12, seed: note * 13 + 5 });
  highpass(d, 160, sr);
  let m = 0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(d[i]));
  // Overdrive: lots of gain into a soft clipper, so notes sustain and get thick.
  for (let i = 0; i < len; i++) d[i] = Math.tanh((d[i] / (m || 1)) * 9);
  // A small speaker cabinet: no fizz above ~3.8 kHz, no mud below 100 Hz.
  lowpass(d, 3800, sr);
  lowpass(d, 5000, sr);
  highpass(d, 100, sr);
  return finish(d, sr, 0.6);
}

/**
 * A singing lead: a bright string pushed hard into a soft clipper so it
 * sustains, a mid-forward cabinet, and a little vibrato that comes in after
 * the note has started, the way a player bends into a held note.
 */
function guitarLead(note: number, sr: number): Float32Array {
  const len = lengthFor(GUITAR_LEAD, note, sr);
  const s = pluckedString(note, sr, len, { brightness: 0.9, sustain: 9, pickPos: 0.1, seed: note * 23 + 11 });
  highpass(s, 200, sr);
  let m = 0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(s[i]));
  const k = 1 / (m || 1);
  // Gain rises as the string dies away, which a real amp at high gain does too: long, even sustain.
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    s[i] = Math.tanh(s[i] * k * 16 * (1 + 2.5 * (1 - Math.exp(-t / 0.8))));
  }
  // Delayed vibrato: a moving read position (about +-15 cents at 5.5 Hz).
  const d = new Float32Array(len);
  const depth = 0.00025 * sr, base = depth + 2;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const ramp = t < 0.35 ? 0 : Math.min(1, (t - 0.35) / 0.5);
    const pos = i - base - depth * ramp * Math.sin(TWO_PI * 5.5 * t);
    const j = Math.floor(pos), f = pos - j;
    d[i] = j < 0 ? 0 : (s[j] * (1 - f) + (s[Math.min(len - 1, j + 1)] ?? 0) * f);
  }
  // Cabinet: mid-forward and smooth on top.
  lowpass(d, 3400, sr);
  lowpass(d, 4500, sr);
  highpass(d, 140, sr);
  return finish(d, sr, 0.6);
}

function bassGuitar(note: number, sr: number): Float32Array {
  const len = lengthFor(BASS, note, sr);
  const d = pluckedString(note, sr, len, { brightness: 0.45, sustain: 2.6, pickPos: 0.3, seed: note * 11 + 1 });
  lowpass(d, 2200, sr);
  highpass(d, 30, sr);
  return finish(d, sr, 0.85);
}

// ---------- 808 bass: a tuned sine with a pitch drop, held then decaying ----------

function make808(drive: number) {
  return (note: number, sr: number): Float32Array => {
    const len = Math.round(sr * 2.2);
    const d = new Float32Array(len);
    const f = noteHz(note);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Starts higher and drops onto the note within ~30 ms: the "knock".
      ph += TWO_PI * f * (1 + 1.6 * Math.exp(-t / 0.018)) / sr;
      const env = t < 0.06 ? 1 : Math.exp(-(t - 0.06) / 0.9);
      d[i] = Math.tanh(Math.sin(ph) * env * drive) / Math.tanh(drive);
    }
    return finish(d, sr, 0.85);
  };
}

const PIANO: TonalInstrument = { id: 'piano', name: 'Grand Piano', seconds: 3.2, low: 24, high: 100, render: piano };
const EPIANO: TonalInstrument = { id: 'epiano', name: 'Electric Piano', seconds: 2.6, low: 28, high: 96, render: epiano };
const GUITAR_CLEAN: TonalInstrument = { id: 'guitar-clean', name: 'Electric Guitar (Clean)', seconds: 2.8, low: 40, high: 88, render: guitarClean };
const GUITAR_DRIVE: TonalInstrument = { id: 'guitar-drive', name: 'Electric Guitar (Drive)', seconds: 3, low: 40, high: 88, render: guitarDrive };
const GUITAR_LEAD: TonalInstrument = { id: 'guitar-lead', name: 'Lead Guitar', seconds: 4, low: 40, high: 92, render: guitarLead };
const BASS: TonalInstrument = { id: 'bass-guitar', name: 'Bass Guitar', seconds: 2.4, low: 24, high: 64, render: bassGuitar };

const BASS_808: TonalInstrument = { id: '808', name: '808 Bass', seconds: 2.2, low: 24, high: 64, render: make808(1.4) };
const BASS_808_DIST: TonalInstrument = { id: '808-dist', name: '808 Distorted', seconds: 2.2, low: 24, high: 64, render: make808(5) };

// ---------- Indian instruments ----------

/**
 * Sitar: a bright plucked string whose curved bridge (the jawari) makes it
 * buzz, plus sympathetic strings (taraf) that ring along quietly, an octave
 * and a fifth above, after the pluck.
 */
function sitar(note: number, sr: number): Float32Array {
  const len = lengthFor(SITAR, note, sr);
  const s = pluckedString(note, sr, len, { brightness: 0.95, sustain: 5, pickPos: 0.08, seed: note * 41 + 9 });
  let m = 0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(s[i]));
  const k = 1 / (m || 1);
  const d = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const x = s[i] * k;
    // The string grazes the curved bridge on one side: an uneven, buzzing fold that stays as the note fades.
    const buzz = Math.tanh(6 * Math.max(0, x + 0.15)) - Math.tanh(0.9);
    d[i] = x + 0.55 * buzz * (0.4 + 0.6 * Math.exp(-i / (sr * 1.2)));
  }
  highpass(d, 180, sr);
  for (const [interval, gain, seed] of [[12, 0.12, 3], [19, 0.08, 5], [7, 0.06, 7]] as const) {
    const t = pluckedString(note + interval, sr, len, { brightness: 0.6, sustain: 6, pickPos: 0.3, seed: note * 13 + seed });
    const swell = sr * 0.15;
    for (let i = 0; i < len; i++) d[i] += gain * t[i] * Math.min(1, i / swell);
  }
  // The gourd body: a little warmth, no harsh top.
  lowpass(d, 6500, sr);
  return finish(d, sr, 0.7);
}

/**
 * Bansuri: a bamboo flute. A soft, nearly pure tone with a few weak
 * overtones, breath noise around the note, a gentle start and a vibrato that
 * comes in as the note is held.
 */
function bansuri(note: number, sr: number): Float32Array {
  const len = lengthFor(BANSURI, note, sr);
  const d = new Float32Array(len);
  const f = noteHz(note);
  const rnd = noise(note * 53 + 17);
  const breath = new Float32Array(len);
  for (let i = 0; i < len; i++) breath[i] = rnd();
  highpass(breath, f * 0.8, sr);
  lowpass(breath, Math.min(sr * 0.45, f * 3), sr);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const vib = t < 0.4 ? 0 : Math.min(1, (t - 0.4) / 0.6) * 0.006 * Math.sin(TWO_PI * 5 * t);
    ph += TWO_PI * f * (1 + vib) / sr;
    const env = Math.min(1, t / 0.07) * (t > 0.2 ? 0.85 + 0.15 * Math.exp(-(t - 0.2) / 0.3) : 1);
    const tone = Math.sin(ph) + 0.12 * Math.sin(2 * ph) + 0.05 * Math.sin(3 * ph);
    d[i] = env * (tone + 0.35 * breath[i] * (0.5 + 0.5 * Math.exp(-t / 0.15)));
  }
  lowpass(d, 7000, sr);
  return finish(d, sr, 0.7);
}

const SITAR: TonalInstrument = { id: 'sitar', name: 'Sitar', seconds: 4, low: 40, high: 88, render: sitar };
const BANSURI: TonalInstrument = { id: 'bansuri', name: 'Bansuri Flute', seconds: 3, low: 55, high: 96, render: bansuri };

export const TONAL_INSTRUMENTS: TonalInstrument[] = [PIANO, EPIANO, GUITAR_CLEAN, GUITAR_DRIVE, GUITAR_LEAD, BASS, BASS_808, BASS_808_DIST, SITAR, BANSURI];

export function findTonal(id: string): TonalInstrument {
  return TONAL_INSTRUMENTS.find((i) => i.id === id) ?? PIANO;
}
