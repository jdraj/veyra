// Generates Veyra's drum kits as real WAV files: the Starter Kit (16 pads) and
// the Essentials pack (more kicks, snares, hats, 808s, percussion and FX).
// Every sound is synthesised from scratch here, so the kits are ours to ship and
// to reuse in packs. Run with `npm run kit`; output goes to public/kits/<kit id>.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SR = 44100;
const OUT = join('public', 'kits', 'veyra-starter');

// ---------- small DSP toolkit ----------
let seed = 0x9e3779b9;
function noise() {
  // xorshift32: deterministic so the kit is identical on every build
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return (seed / 0xffffffff) * 2 - 1;
}
const buf = (sec) => new Float32Array(Math.round(sec * SR));
const expEnv = (t, decay) => Math.exp(-t / decay);

function biquad(type, freq, q) {
  const w = (2 * Math.PI * freq) / SR, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; }
  else if (type === 'hp') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; } // band-pass, constant peak gain
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

function sweepTone(out, { from, to, sweep, decay, gain = 1, start = 0 }) {
  let phase = 0;
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / SR;
    const f = to + (from - to) * Math.exp(-t / sweep);
    phase += (2 * Math.PI * f) / SR;
    out[i] += Math.sin(phase) * expEnv(t, decay) * gain;
  }
}

function filteredNoise(out, { filters, decay, attack = 0, gain = 1, start = 0, length }) {
  const fs = filters.map(([type, f, q]) => biquad(type, f, q));
  const end = length ? Math.min(out.length, start + Math.round(length * SR)) : out.length;
  for (let i = start; i < end; i++) {
    const t = (i - start) / SR;
    let x = noise();
    for (const f of fs) x = f(x);
    const a = attack > 0 ? Math.min(1, t / attack) : 1;
    out[i] += x * a * expEnv(t, decay) * gain;
  }
}

// TR-808 style metallic source: six detuned square waves
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];
function metal(out, { decay, hp, gain = 1, ratio = 1 }) {
  const f1 = biquad('hp', hp, 0.7), f2 = biquad('hp', hp, 0.7);
  const ph = METAL.map(() => 0);
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    let x = 0;
    for (let k = 0; k < METAL.length; k++) {
      ph[k] = (ph[k] + (METAL[k] * ratio) / SR) % 1;
      x += ph[k] < 0.5 ? 1 : -1;
    }
    out[i] += f2(f1(x / METAL.length)) * expEnv(t, decay) * gain;
  }
}

function finish(out, { drive = 1, fadeMs = 4 } = {}) {
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    if (drive !== 1) out[i] = Math.tanh(out[i] * drive);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const norm = peak > 0 ? 0.89 / peak : 1; // about -1 dBFS
  const fade = Math.round((fadeMs / 1000) * SR);
  for (let i = 0; i < out.length; i++) {
    const tail = out.length - i;
    out[i] *= norm * (tail < fade ? tail / fade : 1);
  }
  return out;
}

// ---------- the sounds ----------
const sounds = [
  ['kick', 'Kick', () => {
    const o = buf(0.5);
    sweepTone(o, { from: 160, to: 50, sweep: 0.03, decay: 0.16 });
    filteredNoise(o, { filters: [['hp', 1500, 0.7]], decay: 0.004, gain: 0.5 });
    return finish(o, { drive: 1.6 });
  }],
  ['snare', 'Snare', () => {
    const o = buf(0.35);
    sweepTone(o, { from: 240, to: 185, sweep: 0.02, decay: 0.06, gain: 0.7 });
    sweepTone(o, { from: 360, to: 330, sweep: 0.02, decay: 0.04, gain: 0.35 });
    filteredNoise(o, { filters: [['hp', 900, 0.7], ['lp', 9000, 0.7]], decay: 0.09, gain: 0.9 });
    return finish(o, { drive: 1.3 });
  }],
  ['clap', 'Clap', () => {
    const o = buf(0.45);
    for (const [ms, g] of [[0, 0.8], [11, 0.8], [23, 0.9]]) {
      filteredNoise(o, { filters: [['bp', 1200, 1.4]], decay: 0.008, gain: g, start: Math.round((ms / 1000) * SR), length: 0.03 });
    }
    filteredNoise(o, { filters: [['bp', 1100, 1.2]], decay: 0.12, gain: 0.9, start: Math.round(0.03 * SR) });
    return finish(o, { drive: 1.2 });
  }],
  ['hat-closed', 'Closed Hat', () => {
    const o = buf(0.12);
    metal(o, { decay: 0.025, hp: 7000 });
    filteredNoise(o, { filters: [['hp', 8000, 0.7]], decay: 0.02, gain: 0.4 });
    return finish(o);
  }],
  ['808', '808', () => {
    const o = buf(1.6);
    sweepTone(o, { from: 110, to: 45, sweep: 0.05, decay: 0.55 });
    return finish(o, { drive: 2.2, fadeMs: 30 });
  }],
  ['rim', 'Rim', () => {
    const o = buf(0.1);
    sweepTone(o, { from: 1750, to: 1700, sweep: 0.01, decay: 0.012 });
    sweepTone(o, { from: 520, to: 500, sweep: 0.01, decay: 0.02, gain: 0.6 });
    return finish(o);
  }],
  ['hat-open', 'Open Hat', () => {
    const o = buf(0.6);
    metal(o, { decay: 0.16, hp: 6500 });
    filteredNoise(o, { filters: [['hp', 8000, 0.7]], decay: 0.14, gain: 0.35 });
    return finish(o, { fadeMs: 20 });
  }],
  ['crash', 'Crash', () => {
    const o = buf(2.0);
    metal(o, { decay: 0.6, hp: 4000, ratio: 1.37 });
    filteredNoise(o, { filters: [['hp', 5000, 0.7]], decay: 0.7, gain: 0.8 });
    return finish(o, { fadeMs: 60 });
  }],
  ['tom-low', 'Low Tom', () => {
    const o = buf(0.6);
    sweepTone(o, { from: 120, to: 80, sweep: 0.06, decay: 0.2 });
    filteredNoise(o, { filters: [['lp', 2000, 0.7]], decay: 0.01, gain: 0.3 });
    return finish(o, { drive: 1.3 });
  }],
  ['tom-mid', 'Mid Tom', () => {
    const o = buf(0.5);
    sweepTone(o, { from: 170, to: 115, sweep: 0.05, decay: 0.17 });
    filteredNoise(o, { filters: [['lp', 2500, 0.7]], decay: 0.01, gain: 0.3 });
    return finish(o, { drive: 1.3 });
  }],
  ['tom-high', 'High Tom', () => {
    const o = buf(0.45);
    sweepTone(o, { from: 230, to: 160, sweep: 0.04, decay: 0.14 });
    filteredNoise(o, { filters: [['lp', 3000, 0.7]], decay: 0.01, gain: 0.3 });
    return finish(o, { drive: 1.3 });
  }],
  ['shaker', 'Shaker', () => {
    const o = buf(0.18);
    filteredNoise(o, { filters: [['hp', 5000, 0.7], ['lp', 12000, 0.7]], attack: 0.02, decay: 0.04 });
    return finish(o);
  }],
  ['cowbell', 'Cowbell', () => {
    const o = buf(0.4);
    const bp = biquad('bp', 2600, 1.2);
    let p1 = 0, p2 = 0;
    for (let i = 0; i < o.length; i++) {
      const t = i / SR;
      p1 = (p1 + 540 / SR) % 1; p2 = (p2 + 800 / SR) % 1;
      const x = (p1 < 0.5 ? 1 : -1) + (p2 < 0.5 ? 1 : -1);
      o[i] = bp(x) * (t < 0.01 ? 1 : 0.6 * expEnv(t, 0.11) + 0.4 * expEnv(t, 0.02));
    }
    return finish(o);
  }],
  ['snap', 'Snap', () => {
    const o = buf(0.2);
    filteredNoise(o, { filters: [['bp', 2600, 1.6]], decay: 0.03 });
    sweepTone(o, { from: 1200, to: 900, sweep: 0.005, decay: 0.008, gain: 0.5 });
    return finish(o);
  }],
  ['conga', 'Conga', () => {
    const o = buf(0.35);
    sweepTone(o, { from: 330, to: 250, sweep: 0.012, decay: 0.09 });
    filteredNoise(o, { filters: [['bp', 900, 2]], decay: 0.006, gain: 0.4 });
    return finish(o);
  }],
  ['zap', 'Zap FX', () => {
    const o = buf(0.3);
    sweepTone(o, { from: 2400, to: 90, sweep: 0.04, decay: 0.09 });
    return finish(o);
  }],
];

// ---------- WAV writer (16-bit PCM mono) ----------
function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function writeKit(dir, manifest, list) {
  mkdirSync(dir, { recursive: true });
  for (const [id, name, make, category] of list) {
    const file = `${id}.wav`;
    writeFileSync(join(dir, file), wav(make()));
    manifest.sounds.push(category ? { id, name, file, category } : { id, name, file });
  }
  writeFileSync(join(dir, 'kit.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Wrote ${list.length} sounds to ${dir}`);
}

writeKit(OUT, { id: 'veyra-starter', name: 'Veyra Starter Kit', version: 1, license: 'Synthesised by Veyra, free to use', sounds: [] }, sounds);

// ---------- Essentials: a wider choice of each drum ----------

/** A sine (or triangle-ish) body with a pitch drop and optional saturation. */
function body(o, { from, to, sweep, decay, gain = 1, start = 0, hold = 0 }) {
  let phase = 0;
  for (let i = start; i < o.length; i++) {
    const t = (i - start) / SR;
    const f = to + (from - to) * Math.exp(-t / sweep);
    phase += (2 * Math.PI * f) / SR;
    const env = t < hold ? 1 : expEnv(t - hold, decay);
    o[i] += Math.sin(phase) * env * gain;
  }
}
function click(o, { freq = 3000, decay = 0.002, gain = 0.6 }) {
  filteredNoise(o, { filters: [['bp', freq, 0.8]], decay, gain });
}
/** Lo-fi: fewer bits and a lower rate. */
function crush(o, bits, hold) {
  const q = Math.pow(2, bits - 1);
  let last = 0;
  for (let i = 0; i < o.length; i++) {
    if (i % hold === 0) last = Math.round(o[i] * q) / q;
    o[i] = last;
  }
}
function lowpassAll(o, f, q = 0.7) {
  const lp = biquad('lp', f, q);
  for (let i = 0; i < o.length; i++) o[i] = lp(o[i]);
}
function highpassAll(o, f, q = 0.7) {
  const hp = biquad('hp', f, q);
  for (let i = 0; i < o.length; i++) o[i] = hp(o[i]);
}

const essentials = [
  // Kicks
  ['ess-kick-punch', 'Punch Kick', () => {
    const o = buf(0.45);
    body(o, { from: 220, to: 55, sweep: 0.022, decay: 0.13 });
    click(o, { freq: 4000, decay: 0.0025, gain: 0.7 });
    return finish(o, { drive: 2 });
  }, 'Kicks'],
  ['ess-kick-deep', 'Deep Kick', () => {
    const o = buf(0.9);
    body(o, { from: 120, to: 42, sweep: 0.04, decay: 0.32 });
    click(o, { freq: 2000, decay: 0.002, gain: 0.3 });
    return finish(o, { drive: 1.3, fadeMs: 20 });
  }, 'Kicks'],
  ['ess-kick-hard', 'Hard Kick', () => {
    const o = buf(0.5);
    body(o, { from: 300, to: 60, sweep: 0.015, decay: 0.12 });
    click(o, { freq: 5000, decay: 0.003, gain: 0.9 });
    return finish(o, { drive: 4 });
  }, 'Kicks'],
  ['ess-kick-trap', 'Trap Kick', () => {
    const o = buf(0.6);
    body(o, { from: 180, to: 48, sweep: 0.03, decay: 0.2, hold: 0.02 });
    click(o, { freq: 3500, decay: 0.002, gain: 0.5 });
    return finish(o, { drive: 2.5 });
  }, 'Kicks'],
  ['ess-kick-dusty', 'Dusty Kick', () => {
    const o = buf(0.45);
    body(o, { from: 140, to: 52, sweep: 0.03, decay: 0.12 });
    filteredNoise(o, { filters: [['lp', 1800, 0.7]], decay: 0.01, gain: 0.4 });
    lowpassAll(o, 2500);
    crush(o, 10, 3);
    return finish(o, { drive: 1.6 });
  }, 'Kicks'],
  ['ess-kick-house', 'House Kick', () => {
    const o = buf(0.4);
    body(o, { from: 200, to: 52, sweep: 0.018, decay: 0.15 });
    click(o, { freq: 6000, decay: 0.0015, gain: 0.5 });
    return finish(o, { drive: 1.8 });
  }, 'Kicks'],
  // Snares
  ['ess-snare-tight', 'Tight Snare', () => {
    const o = buf(0.22);
    body(o, { from: 280, to: 210, sweep: 0.01, decay: 0.035, gain: 0.8 });
    filteredNoise(o, { filters: [['hp', 1800, 0.7], ['lp', 11000, 0.7]], decay: 0.05 });
    return finish(o, { drive: 1.5 });
  }, 'Snares'],
  ['ess-snare-fat', 'Fat Snare', () => {
    const o = buf(0.5);
    body(o, { from: 220, to: 170, sweep: 0.02, decay: 0.08, gain: 0.9 });
    filteredNoise(o, { filters: [['hp', 600, 0.7], ['lp', 7000, 0.7]], decay: 0.16 });
    return finish(o, { drive: 1.8, fadeMs: 15 });
  }, 'Snares'],
  ['ess-snare-trap', 'Trap Snare', () => {
    const o = buf(0.35);
    body(o, { from: 330, to: 240, sweep: 0.008, decay: 0.04, gain: 0.6 });
    filteredNoise(o, { filters: [['hp', 2200, 0.7]], decay: 0.11, gain: 1 });
    for (const ms of [0, 9]) filteredNoise(o, { filters: [['bp', 1600, 1.2]], decay: 0.006, gain: 0.5, start: Math.round(ms / 1000 * SR), length: 0.02 });
    return finish(o, { drive: 1.4 });
  }, 'Snares'],
  ['ess-snare-lofi', 'Lo-fi Snare', () => {
    const o = buf(0.3);
    body(o, { from: 240, to: 190, sweep: 0.02, decay: 0.05, gain: 0.7 });
    filteredNoise(o, { filters: [['hp', 700, 0.7], ['lp', 4500, 0.7]], decay: 0.08 });
    crush(o, 8, 4);
    lowpassAll(o, 5000);
    return finish(o, { drive: 1.3 });
  }, 'Snares'],
  ['ess-snare-rim', 'Rim Snare', () => {
    const o = buf(0.25);
    body(o, { from: 900, to: 820, sweep: 0.01, decay: 0.012, gain: 0.8 });
    filteredNoise(o, { filters: [['bp', 3000, 1]], decay: 0.04, gain: 0.6 });
    return finish(o);
  }, 'Snares'],
  // Claps and snaps
  ['ess-clap-wide', 'Wide Clap', () => {
    const o = buf(0.5);
    for (const [ms, g] of [[0, 0.7], [8, 0.8], [17, 0.8], [27, 1]]) {
      filteredNoise(o, { filters: [['bp', 1400, 1.1]], decay: 0.006, gain: g, start: Math.round((ms / 1000) * SR), length: 0.025 });
    }
    filteredNoise(o, { filters: [['bp', 1300, 0.9]], decay: 0.18, gain: 0.8, start: Math.round(0.035 * SR) });
    return finish(o, { drive: 1.2, fadeMs: 15 });
  }, 'Claps'],
  ['ess-clap-tight', 'Tight Clap', () => {
    const o = buf(0.25);
    for (const [ms, g] of [[0, 0.8], [7, 1]]) {
      filteredNoise(o, { filters: [['bp', 1800, 1.5]], decay: 0.005, gain: g, start: Math.round((ms / 1000) * SR), length: 0.02 });
    }
    filteredNoise(o, { filters: [['bp', 1700, 1.4]], decay: 0.06, gain: 0.9, start: Math.round(0.012 * SR) });
    return finish(o, { drive: 1.4 });
  }, 'Claps'],
  ['ess-snap-finger', 'Finger Snap', () => {
    const o = buf(0.18);
    filteredNoise(o, { filters: [['bp', 3200, 2]], decay: 0.02 });
    body(o, { from: 2000, to: 1500, sweep: 0.004, decay: 0.006, gain: 0.5 });
    return finish(o);
  }, 'Claps'],
  // Hats
  ['ess-hat-tight', 'Tight Hat', () => {
    const o = buf(0.06);
    metal(o, { decay: 0.012, hp: 8000 });
    filteredNoise(o, { filters: [['hp', 9000, 0.7]], decay: 0.01, gain: 0.5 });
    return finish(o);
  }, 'Hats'],
  ['ess-hat-trap', 'Trap Hat', () => {
    const o = buf(0.09);
    metal(o, { decay: 0.02, hp: 9000, ratio: 1.2 });
    filteredNoise(o, { filters: [['hp', 10000, 0.7]], decay: 0.018, gain: 0.6 });
    return finish(o, { drive: 1.4 });
  }, 'Hats'],
  ['ess-hat-crisp', 'Crisp Hat', () => {
    const o = buf(0.12);
    filteredNoise(o, { filters: [['hp', 7000, 0.7], ['lp', 15000, 0.7]], decay: 0.03 });
    metal(o, { decay: 0.02, hp: 7500, gain: 0.4, ratio: 1.5 });
    return finish(o);
  }, 'Hats'],
  ['ess-hat-dusty', 'Dusty Hat', () => {
    const o = buf(0.1);
    filteredNoise(o, { filters: [['hp', 5000, 0.7], ['lp', 9000, 0.7]], decay: 0.025 });
    crush(o, 8, 2);
    return finish(o);
  }, 'Hats'],
  ['ess-hat-pedal', 'Pedal Hat', () => {
    const o = buf(0.15);
    metal(o, { decay: 0.035, hp: 6000, ratio: 0.9 });
    filteredNoise(o, { filters: [['bp', 7000, 1]], attack: 0.004, decay: 0.03, gain: 0.5 });
    return finish(o);
  }, 'Hats'],
  ['ess-hat-open-short', 'Short Open Hat', () => {
    const o = buf(0.35);
    metal(o, { decay: 0.08, hp: 7000 });
    filteredNoise(o, { filters: [['hp', 8500, 0.7]], decay: 0.07, gain: 0.4 });
    return finish(o, { fadeMs: 15 });
  }, 'Hats'],
  ['ess-ride', 'Ride', () => {
    const o = buf(1.5);
    metal(o, { decay: 0.5, hp: 5000, ratio: 1.9, gain: 0.7 });
    body(o, { from: 3200, to: 3150, sweep: 0.1, decay: 0.4, gain: 0.15 });
    filteredNoise(o, { filters: [['hp', 7000, 0.7]], decay: 0.3, gain: 0.3 });
    return finish(o, { fadeMs: 60 });
  }, 'Hats'],
  // 808s, tuned to C so the piano roll plays them in tune (middle C = the sample's pitch).
  ['ess-808-long', '808 Long (C)', () => {
    const o = buf(2.4);
    body(o, { from: 98, to: 32.7, sweep: 0.03, decay: 0.9, hold: 0.05 });
    return finish(o, { drive: 1.6, fadeMs: 60 });
  }, '808s'],
  ['ess-808-dist', '808 Distorted (C)', () => {
    const o = buf(1.8);
    body(o, { from: 130, to: 32.7, sweep: 0.025, decay: 0.7, hold: 0.04 });
    return finish(o, { drive: 5, fadeMs: 50 });
  }, '808s'],
  ['ess-808-punch', '808 Punchy (C)', () => {
    const o = buf(0.9);
    body(o, { from: 160, to: 32.7, sweep: 0.018, decay: 0.3 });
    click(o, { freq: 2500, decay: 0.002, gain: 0.4 });
    return finish(o, { drive: 2.5, fadeMs: 30 });
  }, '808s'],
  ['ess-808-sub', 'Sub 808 (C)', () => {
    const o = buf(2.0);
    body(o, { from: 45, to: 32.7, sweep: 0.05, decay: 0.8, hold: 0.08 });
    return finish(o, { drive: 1.15, fadeMs: 60 });
  }, '808s'],
  // Percussion
  ['ess-tamb', 'Tambourine', () => {
    const o = buf(0.3);
    metal(o, { decay: 0.06, hp: 6000, ratio: 2.3 });
    filteredNoise(o, { filters: [['hp', 7000, 0.7]], attack: 0.003, decay: 0.07, gain: 0.7 });
    return finish(o);
  }, 'Percussion'],
  ['ess-woodblock', 'Wood Block', () => {
    const o = buf(0.15);
    body(o, { from: 1100, to: 1000, sweep: 0.01, decay: 0.025 });
    body(o, { from: 2700, to: 2600, sweep: 0.01, decay: 0.01, gain: 0.3 });
    return finish(o);
  }, 'Percussion'],
  ['ess-perc-tick', 'Perc Tick', () => {
    const o = buf(0.12);
    body(o, { from: 1800, to: 700, sweep: 0.008, decay: 0.02 });
    return finish(o, { drive: 1.5 });
  }, 'Percussion'],
  ['ess-bongo', 'Bongo', () => {
    const o = buf(0.3);
    body(o, { from: 480, to: 390, sweep: 0.01, decay: 0.07 });
    filteredNoise(o, { filters: [['bp', 1500, 2]], decay: 0.005, gain: 0.4 });
    return finish(o);
  }, 'Percussion'],
  ['ess-clave', 'Clave', () => {
    const o = buf(0.15);
    body(o, { from: 2500, to: 2450, sweep: 0.01, decay: 0.03 });
    return finish(o);
  }, 'Percussion'],
  // FX
  ['ess-riser', 'Noise Riser', () => {
    const o = buf(2.0);
    const n = o.length;
    for (let i = 0; i < n; i++) o[i] = noise() * Math.pow(i / n, 2);
    const bp = biquad('hp', 400, 0.7);
    for (let i = 0; i < n; i++) o[i] = bp(o[i]);
    return finish(o, { fadeMs: 10 });
  }, 'FX'],
  ['ess-impact', 'Impact', () => {
    const o = buf(2.2);
    body(o, { from: 120, to: 30, sweep: 0.12, decay: 0.7 });
    filteredNoise(o, { filters: [['lp', 3000, 0.7]], decay: 0.5, gain: 0.5 });
    return finish(o, { drive: 1.8, fadeMs: 80 });
  }, 'FX'],
  ['ess-sub-drop', 'Sub Drop', () => {
    const o = buf(1.8);
    body(o, { from: 140, to: 28, sweep: 0.5, decay: 0.7 });
    return finish(o, { drive: 1.3, fadeMs: 60 });
  }, 'FX'],
  ['ess-reverse-cymbal', 'Reverse Cymbal', () => {
    const o = buf(1.6);
    metal(o, { decay: 0.5, hp: 4500, ratio: 1.37 });
    filteredNoise(o, { filters: [['hp', 5000, 0.7]], decay: 0.6, gain: 0.8 });
    o.reverse();
    return finish(o, { fadeMs: 5 });
  }, 'FX'],
  ['ess-vinyl-stop', 'Laser', () => {
    const o = buf(0.4);
    body(o, { from: 3000, to: 200, sweep: 0.08, decay: 0.15 });
    highpassAll(o, 150);
    return finish(o, { drive: 1.5 });
  }, 'FX'],
  // World: tabla strokes. The dayan (small right drum) has the black syahi patch that makes its
  // overtones nearly harmonic; the bayan (big left drum) booms and the palm bends its pitch up.
  ['tabla-na', 'Tabla Na', () => {
    const o = buf(0.7);
    tablaModes(o, 330, [1, 2, 3, 4, 5], [0.6, 1, 0.7, 0.45, 0.3], [0.22, 0.18, 0.12, 0.08, 0.05]);
    filteredNoise(o, { filters: [['bp', 3200, 1.2]], decay: 0.004, gain: 0.5 });
    return finish(o);
  }, 'World'],
  ['tabla-tin', 'Tabla Tin', () => {
    const o = buf(0.9);
    tablaModes(o, 330, [1, 2, 3], [1, 0.35, 0.12], [0.45, 0.2, 0.1]);
    filteredNoise(o, { filters: [['bp', 2200, 1.5]], decay: 0.003, gain: 0.3 });
    return finish(o);
  }, 'World'],
  ['tabla-tun', 'Tabla Tun', () => {
    const o = buf(1.4);
    tablaModes(o, 330, [1, 2], [1, 0.15], [0.9, 0.3]);
    filteredNoise(o, { filters: [['bp', 1200, 1]], decay: 0.006, gain: 0.25 });
    return finish(o);
  }, 'World'],
  ['tabla-ge', 'Tabla Ge', () => {
    const o = buf(1.2);
    bayan(o, 1);
    return finish(o);
  }, 'World'],
  ['tabla-dha', 'Tabla Dha', () => {
    const o = buf(1.2);
    bayan(o, 0.8);
    tablaModes(o, 330, [1, 2, 3, 4, 5], [0.5, 0.8, 0.55, 0.35, 0.25], [0.22, 0.18, 0.12, 0.08, 0.05]);
    filteredNoise(o, { filters: [['bp', 3200, 1.2]], decay: 0.004, gain: 0.4 });
    return finish(o);
  }, 'World'],
  ['ghungroo', 'Ghungroo Bells', () => {
    const o = buf(0.6);
    // Many small bells shaken at once: a cluster of bright, slightly detuned rings.
    for (const [f, start] of [[5200, 0], [6100, 0.004], [5650, 0.009], [7000, 0.013], [4800, 0.02]]) {
      body(o, { from: f, to: f, sweep: 1, decay: 0.09, gain: 0.25, start: Math.round(start * SR) });
    }
    filteredNoise(o, { filters: [['hp', 6000, 0.7]], decay: 0.05, gain: 0.5 });
    return finish(o);
  }, 'World'],
];

/** Ringing modes of a tuned drum head: frequencies f0 * ratio, each with its own level and decay. */
function tablaModes(o, f0, ratios, amps, decays) {
  ratios.forEach((r, k) => body(o, { from: f0 * r * 1.03, to: f0 * r, sweep: 0.01, decay: decays[k], gain: amps[k] * 0.5 }));
}
/** The bayan's boom, with the palm bending the pitch up from about 75 to 110 Hz. */
function bayan(o, gain) {
  let phase = 0;
  for (let i = 0; i < o.length; i++) {
    const t = i / SR;
    const f = 75 + 35 * (1 - Math.exp(-t / 0.18));
    phase += (2 * Math.PI * f) / SR;
    o[i] += (Math.sin(phase) + 0.25 * Math.sin(2 * phase)) * expEnv(t, 0.45) * gain;
  }
  filteredNoise(o, { filters: [['bp', 400, 1]], decay: 0.008, gain: 0.3 * gain });
}

writeKit(join('public', 'kits', 'veyra-essentials'), { id: 'veyra-essentials', name: 'Veyra Essentials', version: 1, license: 'Synthesised by Veyra, free to use', sounds: [] }, essentials);
