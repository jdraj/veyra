import type { SetNote, StarterSet } from './types';

/**
 * Starter sets: four-bar ideas with drums, chords and a bass line, each on
 * its own instrument, so a new song can start from something that already
 * grooves. Every note here was written for Veyra.
 */

const NAMES: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
/** "C#4" to a MIDI note (C4 = 60). */
export function n(name: string): number {
  const m = /^([A-G][#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note ${name}`);
  return 12 * (Number(m[2]) + 1) + NAMES[m[1]];
}

/** The same notes held together. */
function chord(names: string, start: number, length: number, velocity = 92): SetNote[] {
  return names.split(' ').map((x) => [n(x), start, length, velocity]);
}

/** One chord per bar (16 steps), held for `hold` steps. */
function bars(chords: string[], hold = 16, velocity = 90): SetNote[] {
  return chords.flatMap((c, i) => chord(c, i * 16, hold, velocity));
}

/** Repeat a 16- or 32-step drum line to fill `steps`. */
function fill(line: string, steps = 64): string {
  return line.repeat(Math.ceil(steps / line.length)).slice(0, steps);
}

/** A bass note on every hit of `rhythm` (one bar of 16), using each bar's root. */
function bassLine(roots: string[], rhythm: string, velocity = 105): SetNote[] {
  const out: SetNote[] = [];
  roots.forEach((root, bar) => {
    const hits = [...rhythm].flatMap((ch, i) => (ch !== '-' ? [i] : []));
    hits.forEach((h, k) => {
      const next = k + 1 < hits.length ? hits[k + 1] : 16;
      out.push([n(root), bar * 16 + h, Math.max(1, next - h), velocity]);
    });
  });
  return out;
}

/** Notes cycled one per step over the chord tones of each bar. */
function arp(chords: string[], every = 1, length = 1, velocity = 80): SetNote[] {
  const out: SetNote[] = [];
  chords.forEach((c, bar) => {
    const tones = c.split(' ').map(n);
    for (let s = 0; s < 16; s += every) {
      out.push([tones[(s / every) % tones.length], bar * 16 + s, length, velocity - ((s / every) % 2) * 14]);
    }
  });
  return out;
}

export const STARTER_SETS: StarterSet[] = [
  {
    id: 'midnight-trap', name: 'Midnight Trap', genre: 'Trap',
    description: 'Dark piano chords, rolling hats and an 808 that follows the kick.',
    tempo: 140, key: { root: 1, scale: 'minor' }, steps: 64, swing: 50,
    drums: {
      kick: fill('x-----x---x-----x--x------x-----'),
      clap: fill('--------X---------------X-------'),
      'hat-closed': fill('xoxoxoxoxoxoxxxxxoxoxoxoxoxoXXXX'),
      'hat-open': fill('--------------x-----------------'),
    },
    parts: [
      { sound: { instrument: 'soft-piano' }, notes: bars(['C#4 E4 G#4', 'A3 C#4 E4', 'E4 G#4 B4', 'B3 D#4 F#4'], 16, 84) },
      { sound: { instrument: '808-bass' }, notes: bassLine(['C#2', 'A1', 'E2', 'B1'], 'x-----x---x-----') },
    ],
  },
  {
    id: 'lofi-sunday', name: 'Lo-fi Sunday', genre: 'Lo-fi',
    description: 'Lazy swung drums, warm electric piano sevenths and a round bass.',
    tempo: 80, key: { root: 5, scale: 'major' }, steps: 64, swing: 62,
    drums: {
      kick: fill('x-----x-x-------'),
      snare: fill('----x-------x---'),
      'hat-closed': fill('x-o-x-o-x-ox-o-o'),
      rim: fill('-------o-------o'),
    },
    parts: [
      { sound: { instrument: 'electric-piano' }, notes: bars(['F3 A3 C4 E4', 'D3 F3 A3 C4', 'G3 A#3 D4 F4', 'C3 E3 G3 A#3'], 14, 80) },
      { sound: { instrument: 'bass-guitar' }, notes: bassLine(['F2', 'D2', 'G2', 'C2'], 'x-----x---x-----', 100) },
    ],
  },
  {
    id: 'neon-drive', name: 'Neon Drive', genre: 'Synthwave',
    description: 'Wide pad, a pulsing arpeggio and an eighth-note saw bass.',
    tempo: 110, key: { root: 9, scale: 'minor' }, steps: 64, swing: 50,
    drums: {
      kick: fill('x---x---x---x---'),
      snare: fill('----X-------X---'),
      'hat-closed': fill('--x---x---x---x-'),
      crash: 'x' + '-'.repeat(63),
    },
    parts: [
      { sound: { synth: 'nebula-pad' }, notes: bars(['A3 C4 E4', 'F3 A3 C4', 'C4 E4 G4', 'G3 B3 D4'], 16, 78) },
      { sound: { synth: 'pulse-arp' }, notes: arp(['A4 C5 E5 A5', 'F4 A4 C5 F5', 'C5 E5 G5 C6', 'G4 B4 D5 G5'], 1, 1, 82) },
      { sound: { synth: 'saw-bass' }, notes: bassLine(['A1', 'F1', 'C2', 'G1'], 'x-x-x-x-x-x-x-x-', 100) },
    ],
  },
  {
    id: 'afro-sunset', name: 'Afro Sunset', genre: 'Afrobeats',
    description: 'Bouncy percussion, clean guitar stabs on the off-beats and a sub bass.',
    tempo: 105, key: { root: 7, scale: 'major' }, steps: 64, swing: 56,
    drums: {
      kick: fill('x---x---x---x---'),
      rim: fill('--x--x----x--x--'),
      shaker: fill('xoxoxoxoxoxoxoxo'),
      conga: fill('---x-----x-x----'),
    },
    parts: [
      {
        sound: { instrument: 'clean-guitar' },
        notes: ['G3 B3 D4', 'E3 G3 B3', 'C4 E4 G4', 'D4 F#4 A4'].flatMap((c, bar) =>
          [2, 6, 10, 13].flatMap((st) => chord(c, bar * 16 + st, 2, st === 2 ? 96 : 80))),
      },
      { sound: { synth: 'sub-bass' }, notes: bassLine(['G1', 'E1', 'C2', 'D2'], 'x--x---x--x-----', 105) },
    ],
  },
  {
    id: 'ambient-drift', name: 'Ambient Drift', genre: 'Ambient',
    description: 'Slow airy chords, a shimmering top line and a soft heartbeat kick.',
    tempo: 75, key: { root: 2, scale: 'minor' }, steps: 64, swing: 50,
    drums: {
      kick: fill('x-------x-------'),
      shaker: fill('----o-------o-o-'),
    },
    parts: [
      { sound: { synth: 'frozen-air' }, notes: bars(['D3 F3 A3 E4', 'A#2 D3 F3 C4', 'F3 A3 C4 G4', 'C3 E3 G3 D4'], 16, 76) },
      { sound: { synth: 'shimmer' }, notes: [[n('A5'), 0, 6, 70], [n('F5'), 10, 6, 60], [n('D5'), 20, 8, 66], [n('C5'), 34, 6, 62], [n('E5'), 44, 4, 58], [n('G5'), 52, 10, 66]] },
      { sound: { instrument: 'soft-piano' }, notes: [[n('D2'), 0, 16, 70], [n('A#1'), 16, 16, 70], [n('F2'), 32, 16, 70], [n('C2'), 48, 16, 70]] },
    ],
  },
  {
    id: 'garage-rock', name: 'Garage Rock', genre: 'Rock',
    description: 'Driven power chords in eighths, a locked-in bass guitar and a straight beat.',
    tempo: 124, key: { root: 4, scale: 'minor' }, steps: 64, swing: 50,
    drums: {
      kick: fill('x-------x-x-----'),
      snare: fill('----X-------X---'),
      'hat-closed': fill('x-x-x-x-x-x-x-x-'),
      crash: 'x' + '-'.repeat(63),
    },
    parts: [
      {
        sound: { instrument: 'driven-guitar' },
        notes: ['E2 B2 E3', 'C3 G3 C4', 'G2 D3 G3', 'D3 A3 D4'].flatMap((c, bar) =>
          Array.from({ length: 8 }, (_, k) => chord(c, bar * 16 + k * 2, 2, k % 2 ? 84 : 100)).flat()),
      },
      { sound: { instrument: 'bass-guitar' }, notes: bassLine(['E1', 'C2', 'G1', 'D2'], 'x-x-x-x-x-x-x-x-', 102) },
    ],
  },
];
