/**
 * Turns openly licensed recordings into Veyra's recorded instruments and the
 * "Recorded" drum kit. Only needed when changing them: the results are
 * committed (public/instruments, public/kits/veyra-recorded, and the sample
 * map in src/engine/instruments/recorded.json).
 *
 *   node scripts/build-recorded-sounds.mjs <folder> [instrument ids or "kit"]
 *
 * <folder> holds a clone of each repository listed in SOURCES, named
 * owner_repo. Needs ffmpeg with libvorbis. Licences and credits: docs/CREDITS.md.
 *
 * For each sample: trim silence, measure its pitch (some libraries name
 * octaves differently, and old instruments are a few cents out), even out the
 * loudness, cut long tails with a fade, and for bowed and blown instruments
 * bake a smooth loop so notes can be held as long as you like.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findTonal } from '../src/engine/instruments/tonal.ts';

const [SRC, ...only] = process.argv.slice(2);
if (!SRC || !existsSync(SRC)) { console.error('Usage: node scripts/build-recorded-sounds.mjs <folder with the source repositories> [ids]'); process.exit(1); }
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAP = join(ROOT, 'src/engine/instruments/recorded.json');

const VCSL = 'sgossner_VCSL', VSCO = 'sgossner_VSCO-2-CE';
const vsco = (dir) => `${VSCO}/${dir}`;
const vcsl = (dir) => `${VCSL}/${dir}`;

/**
 * parts: where samples come from. `re` captures the note name (or MIDI number);
 * `layer` maps a file name to its loudness layer (0 = softest).
 * split: highest velocity (0-1) of each layer but the last.
 * seconds: longest sample at middle C. loop: held notes sustain.
 * trim: final volume, set by comparing finished phrases (LUFS) with the older sounds.
 * tune: cents for notes the pitch measurement gets wrong (checked against their spectrum).
 * like: the synthesised sound whose loudness to match, so older songs keep their balance.
 */
const byTag = (...tags) => (f) => tags.findIndex((t) => f.includes(t));
const guitar = (repo) => [{ dir: `freepats_electric-guitar-FSBS-${repo}/samples/bridge`, re: /^([A-G]#?\d)_s\d(?:_soft)?_01\.flac$/, layer: (f) => (f.includes('_soft_') ? 0 : 1) }];
const INSTRUMENTS = [
  { id: 'piano', name: 'Grand Piano', source: 'salamander', seconds: 5.5, split: [0.42, 0.78], like: 'piano', trustPitch: true,
    parts: [{ dir: 'sfzinstruments_SalamanderGrandPiano/Samples', re: /^([A-G]#?\d)v(?:5|10|14)\.flac$/, layer: byTag('v5.', 'v10.', 'v14.') }] },
  { id: 'upright-piano', name: 'Upright Piano', source: 'vcsl', seconds: 5, split: [0.6], like: 'piano',
    parts: [{ dir: vcsl('Chordophones/Zithers/Upright Piano, Knight/Sustains'), re: /^Player_vl[12]_rr1_([A-G]#?-?\d)\.wav$/, layer: byTag('vl1', 'vl2') }], every: 3 },
  { id: 'epiano', trim: 1.12, name: 'Electric Piano', source: 'jrhodes', seconds: 6, split: [0.45, 0.8], like: 'epiano', mono: true, trustPitch: true,
    parts: [{ dir: 'sfzinstruments_jlearman.jRhodes3d/jRhodes3d-mono', re: /^A_(\d+)__\w+_[135]\.flac$/, layer: byTag('_5.', '_3.', '_1.') }] },
  { id: 'guitar-clean', trim: 0.8, name: 'Electric Guitar (Clean)', source: 'freepats-guitar', seconds: 6, split: [0.6], like: 'guitar-clean', parts: guitar('clean') },
  { id: 'guitar-jazz', trim: 0.8, name: 'Electric Guitar (Jazz)', source: 'freepats-guitar', seconds: 5, split: [0.6], like: 'guitar-clean', parts: guitar('jazz') },
  { id: 'guitar-drive', name: 'Electric Guitar (Drive)', source: 'freepats-guitar', seconds: 6, split: [0.6], like: 'guitar-drive', parts: guitar('dist2') },
  { id: 'guitar-lead', name: 'Lead Guitar', source: 'freepats-guitar', seconds: 7, split: [0.6], like: 'guitar-lead', parts: guitar('dist1') },
  { id: 'bass-guitar', trim: 1.4, name: 'Bass Guitar', source: 'freepats-bass', seconds: 5, split: [], like: 'bass-guitar', mono: true,
    parts: [{ dir: 'freepats_electric-bass-YR/samples/finger', re: /^([A-G]#?)\.flac$/, note: bassNote, layer: () => 0 }] },
  { id: 'bass-pick', trim: 1.4, name: 'Bass Guitar (Pick)', source: 'freepats-bass', seconds: 5, split: [], like: 'bass-guitar', mono: true,
    parts: [{ dir: 'freepats_electric-bass-YR/samples/pick', re: /^([A-G]#?)\.flac$/, note: bassNote, layer: () => 0 }] },
  { id: 'double-bass', trim: 1.3, tune: { E2: -10, Fs2: 0 }, name: 'Double Bass', source: 'vsco', seconds: 3, split: [], like: 'bass-guitar', mono: true,
    parts: [{ dir: vsco('Strings/Solo Contrabass/Pizz'), re: /_Pizz_([A-G]#?\d)_v1_rr1\.wav$/, layer: () => 0 }] },
  { id: 'strings', name: 'String Section', source: 'vsco', seconds: 4, loop: true, split: [0.6], like: 'piano', level: 0.8,
    parts: [
      { dir: vsco('Strings/Cello Section/susvib'), re: /^susvib_([A-G]#?\d)_v[13]_1\.wav$/, layer: byTag('_v1_', '_v3_'), to: 51 },
      { dir: vsco('Strings/Viola Section/susvib'), re: /_susvib_([A-G]#?\d)_v[12]_1\.wav$/, layer: byTag('_v1_', '_v2_'), from: 52, to: 63 },
      { dir: vsco('Strings/Violin Section/susVib'), re: /_susVib_([A-G]#?\d)_v[12]\.wav$/, layer: byTag('_v1.', '_v2.'), from: 64 },
    ] },
  { id: 'violin', name: 'Solo Violin', source: 'vsco', seconds: 4, loop: true, split: [0.6], like: 'piano', level: 0.75,
    parts: [{ dir: vsco('Strings/Solo Violin/Arco Vib'), re: /_ArcoVib_([A-G]#?\d)_[fp]\.wav$/, layer: byTag('_p.', '_f.') }] },
  { id: 'trumpet', name: 'Trumpet', source: 'vsco', seconds: 3.5, loop: true, split: [0.6], like: 'piano', level: 0.75,
    parts: [{ dir: vsco('Brass/Trumpet/susvib'), re: /_susvib_([A-G]#?\d)_v[12]_rr1\.wav$/, layer: byTag('_v1_', '_v2_') }] },
  { id: 'horn', name: 'French Horn', source: 'vsco', seconds: 3.5, loop: true, split: [], like: 'piano', level: 0.8,
    parts: [{ dir: vsco('Brass/F Horn/sus'), re: /_sus_([A-G]#?\d)_v[12]_1\.wav$/, layer: () => 0, prefer: '_v2_' }] },
  { id: 'sax', trim: 1.25, tune: { D6: 24 }, name: 'Tenor Saxophone', source: 'vcsl', seconds: 3.5, loop: true, split: [], like: 'piano', level: 0.75,
    parts: [{ dir: vcsl('Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato'), re: /_Main_([A-G]#?\d)_var\d\.wav$/, layer: () => 0 }] },
  { id: 'flute', name: 'Flute', source: 'vsco', seconds: 3.5, loop: true, split: [], like: 'piano', level: 0.75,
    parts: [{ dir: vsco('Woodwinds/Flute/susvib'), re: /_susvib_([A-G]#?\d)_v1_1\.wav$/, layer: () => 0 }] },
  { id: 'organ', name: 'Pipe Organ', source: 'vcsl', seconds: 4, loop: true, split: [], like: 'piano', level: 0.7,
    parts: [{ dir: vcsl('Aerophones/Edge-blown Aerophones/Pipe Organ/Loud'), re: /_([A-G]#?\d)\.wav$/, layer: () => 0 }] },
  { id: 'harp', tune: { F7: -30 }, name: 'Harp', source: 'vcsl', seconds: 5, split: [], like: 'piano',
    parts: [{ dir: vcsl('Chordophones/Composite Chordophones/Concert Harp'), re: /^KSHarp_([A-G]#?\d)_(?:mf|mp|p|f)\d\.wav$/, layer: () => 0, prefer: '_m' }] },
  { id: 'kalimba', tune: { A5: -36, B5: 52 }, name: 'Kalimba', source: 'vcsl', seconds: 3, split: [], like: 'piano',
    parts: [{ dir: vcsl('Idiophones/Plucked Idiophones/Kalimba, Kenya'), re: /_MainSpirit_([A-G]#?\d)_k\d+_/, layer: () => 0 }] },
  { id: 'vibraphone', name: 'Vibraphone', source: 'vcsl', seconds: 6, split: [0.6], like: 'piano',
    parts: [{ dir: vcsl('Idiophones/Struck Idiophones/Vibraphone/Soft Mallets'), re: /^Vibes_soft_([A-G]#?\d)_v[12]_/, layer: byTag('_v1_', '_v2_') }] },
  { id: 'marimba', name: 'Marimba', source: 'vcsl', seconds: 2.5, split: [0.5], like: 'piano',
    parts: [{ dir: vcsl('Idiophones/Struck Idiophones/Marimba'), re: /_Outrigger_([A-G]#?\d)_(?:soft|loud)_/, layer: byTag('_soft_', '_loud_') }] },
  { id: 'glockenspiel', tune: { C8: 24 }, name: 'Glockenspiel', source: 'vcsl', seconds: 5, split: [], like: 'piano', level: 0.6,
    parts: [{ dir: vcsl('Idiophones/Struck Idiophones/Glockenspiel'), re: /^glock_medium_([A-G]#?\d)_/, layer: () => 0 }] },
];

/** One octave and a bit of bass: E1 to D#2, as mapped in the library's own .sfz. */
function bassNote(name) {
  const pc = NAMES.indexOf(name);
  return pc >= 4 ? 24 + pc : 36 + pc;
}

// ---------- audio helpers ----------

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midi = (s) => { if (/^\d+$/.test(s)) return +s; const m = /^([A-G]#?)(-?\d)$/.exec(s); return NAMES.indexOf(m[1]) + 12 * (+m[2] + 1); };
const hz = (n) => 440 * 2 ** ((n - 69) / 12);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const SR = 44100;

/** Decode to one Float32Array per channel at 44.1 kHz. */
function decode(file, channels) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', String(channels), '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2);
  const n = Math.floor(all.length / channels);
  return Array.from({ length: channels }, (_, c) => { const d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = all[i * channels + c]; return d; });
}
function encode(chs, file, codec) {
  const n = chs[0].length, buf = new Float32Array(n * chs.length);
  for (let c = 0; c < chs.length; c++) for (let i = 0; i < n; i++) buf[i * chs.length + c] = chs[c][i];
  const out = codec === 'flac' ? ['-c:a', 'flac', '-sample_fmt', 's16', '-compression_level', '12'] : ['-c:a', 'libvorbis', '-q:a', '5'];
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', String(chs.length), '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', ...out, file], { input: Buffer.from(buf.buffer) });
}
const mix = (chs) => chs.length === 1 ? chs[0] : chs[0].map((v, i) => (v + chs[1][i]) / 2);
const peakOf = (chs) => { let m = 0; for (const d of chs) for (const v of d) m = Math.max(m, Math.abs(v)); return m; };
function rms(d, from, len) { let s = 0; const to = Math.min(d.length, from + len); for (let i = from; i < to; i++) s += d[i] * d[i]; return Math.sqrt(s / Math.max(1, to - from)); }
/** The loudest 300 ms. */
function loudness(d) { const w = Math.round(SR * 0.3); let m = rms(d, 0, w); for (let i = 0; i + w <= d.length; i += w >> 2) m = Math.max(m, rms(d, i, w)); return m; }
function trimStart(chs, db) {
  const m = mix(chs), w = 64, floor = peakOf([m]) * 10 ** (db / 20);
  let i = 0;
  while (i + w < m.length && Math.max(...m.subarray(i, i + w).map(Math.abs)) < floor) i += w;
  const from = Math.max(0, i - Math.round(SR * 0.002));
  return chs.map((d) => d.slice(from));
}
function trimEnd(chs, db) {
  const m = mix(chs), w = 1024, floor = peakOf([m]) * 10 ** (db / 20);
  let i = m.length;
  while (i - w > w && rms(m, i - w, w) < floor) i -= w;
  return chs.map((d) => d.slice(0, i));
}
function fade(chs, inS, outS) {
  const a = Math.round(SR * inS), b = Math.min(chs[0].length >> 1, Math.round(SR * outS));
  for (const d of chs) {
    for (let i = 0; i < a; i++) d[i] *= i / a;
    for (let i = 0; i < b; i++) d[d.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / b);
  }
}

/** Normalised autocorrelation at a (whole) lag. */
function nac(d, at, n, lag) {
  let xy = 0, xx = 0, yy = 0;
  for (let i = at; i < at + n; i++) { const x = d[i], y = d[i + lag]; xy += x * y; xx += x * x; yy += y * y; }
  return xy / (Math.sqrt(xx * yy) || 1);
}
function peakNear(d, at, n, lag, cents) {
  const r = 2 ** (cents / 1200), lo = Math.max(2, Math.floor(lag / r)), hi = Math.ceil(lag * r);
  let best = -2, bl = lo;
  for (let l = lo; l <= hi; l++) { const v = nac(d, at, n, l); if (v > best) { best = v; bl = l; } }
  const a = nac(d, at, n, bl - 1), c = nac(d, at, n, bl + 1), den = a - 2 * best + c;
  return { v: best, lag: bl + (den ? (0.5 * (a - c)) / den : 0) };
}
/** How many octaves above its file name a recording sounds: the highest octave that still repeats at that period. */
function octaveShift(d, named) {
  const at = Math.min(Math.round(SR * 0.3), d.length >> 2), n = 4096;
  const c = [-12, 0, 12, 24].map((o) => ({ o, v: named + o < 12 || named + o > 115 ? -1 : peakNear(d, at, n, SR / hz(named + o), 60).v }));
  const top = Math.max(...c.map((x) => x.v));
  return c.filter((x) => x.v > 0.88 * top).at(-1).o;
}
/** Cents away from `note`, from several windows; the lag covers many periods for precision. */
function centsOff(d, note) {
  const p = SR / hz(note), got = [];
  for (let k = 0; k < 7; k++) {
    const at = Math.round(SR * (0.15 + 0.15 * k)), n = 3072;
    const one = peakNear(d, at, n, p, 70);
    if (one.v < 0.6 || at + n + one.lag * 9 > d.length) continue;
    const many = Math.max(1, Math.min(8, Math.floor((SR * 0.02) / p)));
    const l = many === 1 ? one.lag : peakNear(d, at, n, one.lag * many, 25).lag / many;
    got.push(1200 * Math.log2(p / l));
  }
  // Very high notes repeat every few samples, too few to measure this way.
  const c = got.length >= 3 && note < 96 ? median(got) : 0;
  return Math.abs(c) <= 50 ? c : 0;
}

/** Bake a loop into a held note: returns the cut audio and the loop points in seconds. */
function makeLoop(chs, seconds, note) {
  const m = mix(chs), xf = Math.round(SR * 0.25);
  // The steady part: from the end of the attack to where the player lets go.
  const w = Math.round(SR * 0.1), env = [];
  for (let i = 0; i + w <= m.length; i += w) env.push(rms(m, i, w));
  const mid = median(env.slice(4, Math.max(8, Math.floor(env.length * 0.75))));
  let last = env.length - 1;
  while (last > 8 && env[last] < mid * 0.6) last--;
  const stop = Math.min(m.length - 1, (last - 1) * w), end0 = Math.min(stop, Math.round(SR * (seconds + 0.6)));
  const firstStart = Math.min(Math.round(SR * 0.7), Math.round(end0 * 0.35));
  const N = Math.round(SR * 0.05), step = Math.max(2, Math.min(24, Math.floor(SR / hz(note) / 6)));
  let best = { s: -9 };
  const score = (a, b) => {
    let xy = 0, xx = 0, yy = 0;
    for (let i = -N; i < N; i += 3) { const x = m[a + i], y = m[b + i]; xy += x * y; xx += x * x; yy += y * y; }
    const lv = Math.abs(Math.log(Math.sqrt(rms(m, a - xf, xf) / rms(m, b - xf, xf))));
    return xy / (Math.sqrt(xx * yy) || 1) - lv;
  };
  const from = Math.max(firstStart, xf + N), minLen = Math.min(Math.round(SR * 1.2), Math.round((end0 - from) * 0.5));
  for (let b = end0 - N - 1; b > end0 - N - Math.round(SR * 0.5) && b > from + minLen; b -= Math.round(SR * 0.09)) {
    for (let a = from; a < b - minLen; a += step) { const s = score(a, b); if (s > best.s) best = { s, a, b }; }
  }
  for (let a = best.a - step; a <= best.a + step; a++) { if (a - xf < 0) continue; const s = score(a, best.b); if (s > best.s) best = { s, a, b: best.b }; }
  const { a, b, s } = best;
  const extra = Math.min(Math.round(SR * 0.08), b - a);
  const out = chs.map((d) => {
    const o = new Float32Array(b + extra);
    o.set(d.subarray(0, b));
    for (let i = 0; i < xf; i++) {
      // Blend into the audio that leads up to the loop start, so the jump back is seamless.
      const t = i / xf, gi = s > 0.7 ? t : Math.sin((t * Math.PI) / 2), go = s > 0.7 ? 1 - t : Math.cos((t * Math.PI) / 2);
      o[b - xf + i] = d[b - xf + i] * go + d[a - xf + i] * gi;
    }
    for (let i = 0; i < extra; i++) o[b + i] = d[a + i];
    return o;
  });
  return { out, loop: [a / SR, b / SR], score: s };
}

// ---------- instruments ----------

function buildInstrument(def) {
  const channels = def.mono ? 1 : 2;
  const items = [];
  for (const part of def.parts) {
    const files = readdirSync(join(SRC, part.dir)).filter((f) => part.re.test(f)).sort();
    const got = files.map((f) => {
      const name = part.re.exec(f)[1];
      const chs = trimStart(decode(join(SRC, part.dir, f), channels), def.loop ? -34 : -40);
      return { f, named: part.note ? part.note(name) : midi(name), layer: part.layer(f), chs, m: mix(chs) };
    });
    let shift = 0;
    if (!def.trustPitch && !part.note) {
      const votes = got.map((g) => octaveShift(g.m, g.named));
      const count = new Map(); for (const v of votes) count.set(v, (count.get(v) ?? 0) + 1);
      shift = [...count].sort((a, b) => b[1] - a[1])[0][0];
      console.log(`  ${part.dir.split('/').at(-1)}: octave shift ${shift}  (votes ${[...count].map((x) => x.join(':')).join(' ')})`);
    }
    for (const g of got) {
      g.note = g.named + shift;
      if (g.note < (part.from ?? 0) || g.note > (part.to ?? 127)) continue;
      if (def.every && (g.note % def.every)) continue;
      const dup = items.findIndex((x) => x.note === g.note && x.layer === g.layer);
      if (dup >= 0) { if (part.prefer && g.f.includes(part.prefer) && !items[dup].f.includes(part.prefer)) items[dup] = g; continue; }
      items.push(g);
    }
  }
  items.sort((a, b) => a.layer - b.layer || a.note - b.note);
  const target = loudness(findTonal(def.like).render(def.like === 'bass-guitar' ? 36 : 60, SR)) * (def.level ?? 1);
  const dir = join(ROOT, 'public/instruments', def.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // Even out loudness: keep a little of the natural difference between notes, but no loud or quiet outliers.
  for (let l = 0; l <= def.split.length; l++) {
    const mine = items.filter((x) => x.layer === l);
    const mid = median(mine.map((x) => loudness(x.m)));
    for (const x of mine) x.gain = (target / mid) * (mid / loudness(x.m)) ** 0.7;
  }
  // Real recordings have sharper peaks than synthesised ones: turn everything down
  // together until nearly all of it fits, and let the player turn it back up.
  const peaks = items.map((x) => peakOf(x.chs) * x.gain).sort((a, b) => a - b);
  const room = Math.min(1, 0.95 / peaks[Math.floor((peaks.length - 1) * 0.9)]);
  // At centre, Web Audio's panner plays a stereo source 3 dB louder than a mono one; take that back out.
  const makeUp = +(Math.min(1.7, 1 / room) * (def.mono ? 1 : Math.SQRT1_2) * (def.trim ?? 1)).toFixed(2);
  const layers = [];
  for (let l = 0; l <= def.split.length; l++) {
    const mine = items.filter((x) => x.layer === l);
    layers.push({
      upTo: def.split[l] ?? 1,
      samples: mine.map((x) => {
        const label = `${NAMES[x.note % 12].replace('#', 's')}${Math.floor(x.note / 12) - 1}`;
        const cents = def.tune?.[label] ?? (def.trustPitch ? 0 : Math.round(centsOff(x.m, x.note)));
        let chs = x.chs, loop, info = '';
        if (def.loop) {
          const r = makeLoop(chs, def.seconds, x.note);
          chs = r.out; loop = r.loop.map((v) => +v.toFixed(5));
          info = ` loop ${loop.map((v) => v.toFixed(2)).join('-')} match ${r.score.toFixed(2)}`;
          fade(chs, 0.002, 0.005);
        } else {
          const secs = def.seconds * Math.min(1.5, Math.max(0.4, 2 ** ((60 - x.note) / 30)));
          chs = trimEnd(chs, -60).map((d) => d.slice(0, Math.round(secs * SR)));
          fade(chs, 0.001, Math.min(1.5, chs[0].length / SR * 0.35));
        }
        const gain = Math.min(x.gain * room, 0.97 / peakOf(chs));
        chs = chs.map((d) => d.map((v) => v * gain));
        const file = `${label}${def.split.length ? `-${l + 1}` : ''}.ogg`;
        encode(chs, join(dir, file), 'ogg');
        console.log(`  ${file.padEnd(10)} ${x.f.padEnd(44)} ${cents >= 0 ? '+' : ''}${cents} ct  ${(chs[0].length / SR).toFixed(1)}s  rms ${(loudness(mix(chs)) * makeUp).toFixed(3)}/${target.toFixed(3)}${info}`);
        return { note: x.note, file, ...(Math.abs(cents) >= 3 ? { cents } : {}), ...(loop ? { loop } : {}) };
      }),
    });
  }
  const notes = items.map((x) => x.note);
  return { id: def.id, name: def.name, source: def.source, low: Math.max(0, Math.min(...notes) - 4), high: Math.min(127, Math.max(...notes) + (def.id.startsWith('bass') ? 24 : 5)), gain: makeUp, layers };
}

// ---------- drum kit ----------

const MK = 'freepats_muldjordkit/samples', WP = 'freepats_world-percussion/samples', TB = 'sonicpi/etc/samples', ST = `${VCSL}/Idiophones/Struck Idiophones`;
/** The drum kit's files are numbered from the softest hit to the hardest; pick one that far up (0-1). */
function mk(drum, how) {
  const files = readdirSync(join(SRC, MK, drum)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  return `${MK}/${drum}/${files[Math.round((files.length - 1) * how)]}`;
}
/**
 * [id, name, category, file(s), longest seconds]. Two files are mixed together.
 * With `true` at the end, the id is one of the older synthesised sounds: the
 * recording plays in its place, in new and existing songs, instead of being
 * listed as a sound of its own.
 */
const KIT = [
  ['rec-kick', 'Studio Kick', 'Kicks', mk('KdrumR', 0.8), 1],
  ['rec-kick-soft', 'Soft Kick', 'Kicks', mk('KdrumR', 0.3), 1],
  ['rec-cajon', 'Cajon Bass', 'Kicks', `${WP}/CajonFlamenco/204.flac`, 1],
  ['rec-snare', 'Studio Snare', 'Snares', mk('Snare1', 0.8), 1.2],
  ['rec-snare-ghost', 'Snare Ghost', 'Snares', mk('Snare1', 0.25), 0.8],
  ['rec-cajon-slap', 'Cajon Slap', 'Snares', `${WP}/CajonFlamenco/217.flac`, 0.8],
  ['rec-clap', 'Hand Claps', 'Claps', `${ST}/Claps/Clap_rr1.wav`, 0.8],
  ['rec-hat', 'Studio Hat', 'Hats', mk('HihatClosed', 0.7), 0.6],
  ['rec-hat-soft', 'Soft Hat', 'Hats', mk('HihatClosed', 0.3), 0.6],
  ['rec-hat-open', 'Studio Open Hat', 'Hats', mk('HihatOpen', 0.65), 1.8],
  ['crash', 'Studio Crash', 'Cymbals', mk('CrashR', 0.8), 4, true],
  ['ess-ride', 'Studio Ride', 'Cymbals', mk('RideR', 0.65), 3, true],
  ['rec-ride-bell', 'Ride Bell', 'Cymbals', mk('RideRBell', 0.7), 3],
  ['rec-china', 'China Cymbal', 'Cymbals', mk('China', 0.7), 3],
  ['tom-high', 'Studio Tom High', 'Toms', mk('Tom1', 0.8), 1.5, true],
  ['tom-mid', 'Studio Tom Mid', 'Toms', mk('Tom2', 0.75), 1.6, true],
  ['tom-low', 'Studio Tom Low', 'Toms', mk('Tom4', 0.75), 2, true],
  ['conga', 'Real Conga', 'Percussion', `${WP}/HighConga/v3_01_01.flac`, 1, true],
  ['rec-conga-low', 'Real Conga Low', 'Percussion', `${WP}/LowConga/v4_01_01.flac`, 1.2],
  ['ess-bongo', 'Real Bongo', 'Percussion', `${WP}/Bongos/2_10.flac`, 0.8, true],
  ['rec-darbuka-doom', 'Darbuka Doom', 'World', `${WP}/Darbuka/doom_01_06.flac`, 1],
  ['rec-darbuka-tak', 'Darbuka Tak', 'World', `${WP}/Darbuka/tak_02_04.flac`, 0.7],
  ['shaker', 'Egg Shaker', 'Percussion', `${WP}/EggShaker/fast_06.flac`, 0.4, true],
  ['rec-maracas', 'Maracas', 'Percussion', `${WP}/Maracas/01_04.flac`, 0.5],
  ['ess-tamb', 'Real Tambourine', 'Percussion', `${WP}/Tambourine/03_01.flac`, 0.8, true],
  ['cowbell', 'Real Cowbell', 'Percussion', `${ST}/Cowbells/Cowbell1_Normal_v3_rr1_Mid.wav`, 0.8, true],
  ['ess-clave', 'Real Claves', 'Percussion', `${ST}/Claves/Claves1_Hit_v2_rr1_Mid.wav`, 0.5, true],
  ['ess-woodblock', 'Real Woodblock', 'Percussion', `${ST}/Woodblock/wood_click_ff.wav`, 0.6, true],
  ['rec-castanets', 'Castanets', 'Percussion', `${WP}/Castanets/05.flac`, 0.5],
  ['tabla-na', 'Tabla Na', 'World', `${TB}/tabla_na.flac`, 1.5, true],
  ['tabla-tin', 'Tabla Tin', 'World', `${TB}/tabla_na_o.flac`, 1.5, true],
  ['tabla-tun', 'Tabla Tun', 'World', `${TB}/tabla_tun1.flac`, 2, true],
  ['tabla-ge', 'Tabla Ge', 'World', `${TB}/tabla_ghe5.flac`, 2, true],
  ['tabla-dha', 'Tabla Dha', 'World', [`${TB}/tabla_na.flac`, `${TB}/tabla_ghe5.flac`], 2, true],
  ['rec-tabla-ke', 'Tabla Ke', 'World', `${TB}/tabla_ke1.flac`, 1],
  ['rec-tabla-te', 'Tabla Te', 'World', `${TB}/tabla_te1.flac`, 1],
];

function buildKit() {
  const dir = join(ROOT, 'public/kits/veyra-recorded');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const sounds = KIT.map(([id, name, category, file, secs, replaces]) => {
    // Mono, like the other kits: all drums share one mixer channel, and a single stereo
    // sound in it would make the panner play every other drum 3 dB louder while it rings.
    const srcs = [file].flat().map((f) => { const [d] = trimStart(decode(join(SRC, f), 1), -26); const g = 1 / peakOf([d]); return d.map((v) => v * g); });
    let chs = [new Float32Array(Math.max(...srcs.map((d) => d.length)))];
    for (const d of srcs) d.forEach((v, i) => { chs[0][i] += v; });
    chs = trimEnd(chs, -60).map((d) => d.slice(0, Math.round(secs * SR)));
    fade(chs, 0.0005, Math.min(0.8, chs[0].length / SR * 0.4));
    let g = 0.89 / peakOf(chs);
    // A stand-in is no louder, and no peakier, than the sound it replaces, so older songs keep their balance.
    const was = replaces && ['veyra-starter', 'veyra-essentials'].map((k) => join(ROOT, 'public/kits', k, `${id}.wav`)).find(existsSync);
    if (was) { const o = decode(was, 1); g = Math.min(peakOf(o) / peakOf(chs), loudness(o[0]) / loudness(chs[0])); }
    chs = chs.map((d) => d.map((v) => v * g));
    encode(chs, join(dir, `${id}.flac`), 'flac');
    console.log(`  ${id.padEnd(18)} ${(chs[0].length / SR).toFixed(2)}s  rms ${loudness(mix(chs)).toFixed(3)}`);
    return { id, name, file: `${id}.flac`, category, ...(replaces ? { replaces: true } : {}) };
  });
  writeFileSync(join(dir, 'kit.json'), JSON.stringify({ id: 'veyra-recorded', name: 'Veyra Recorded', version: 1, license: 'CC-BY-4.0 and CC0-1.0, see docs/CREDITS.md', sounds }, null, 2) + '\n');
}

const old = existsSync(MAP) ? JSON.parse(readFileSync(MAP, 'utf8')) : [];
const map = [];
for (const def of INSTRUMENTS) {
  const kept = old.find((x) => x.id === def.id);
  if (only.length && !only.includes(def.id)) { if (kept) map.push(kept); continue; }
  console.log(def.id);
  map.push(buildInstrument(def));
}
if (!process.env.NO_MAP) writeFileSync(MAP, `[\n${map.map((x) => '  ' + JSON.stringify(x)).join(',\n')}\n]\n`);
else writeFileSync(process.env.NO_MAP, JSON.stringify(map));
if (!only.length || only.includes('kit')) buildKit();
