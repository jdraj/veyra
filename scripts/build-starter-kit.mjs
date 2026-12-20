// Generates the Veyra starter drum kit as real WAV files.
// Every sound is synthesised from scratch here, so the kit is ours to ship and
// to reuse in packs. Run with `npm run kit`; output goes to public/kits/veyra-starter.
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

mkdirSync(OUT, { recursive: true });
const manifest = { id: 'veyra-starter', name: 'Veyra Starter Kit', version: 1, license: 'Synthesised by Veyra, free to use', sounds: [] };
for (const [id, name, make] of sounds) {
  const file = `${id}.wav`;
  writeFileSync(join(OUT, file), wav(make()));
  manifest.sounds.push({ id, name, file });
}
writeFileSync(join(OUT, 'kit.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote ${sounds.length} sounds to ${OUT}`);
