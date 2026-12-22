import type { SynthParams } from '../project/model';
import type { BeatSetPack, InstrumentPreset, PresetCategory, SynthPreset, SynthPresetPack } from './types';

const preset = (id: string, name: string, category: PresetCategory, p: SynthParams, reverb?: number): SynthPreset =>
  (reverb === undefined ? { id, name, category, params: p } : { id, name, category, params: p, reverb });
const P = (wave: SynthParams['wave'], cutoff: number, resonance: number, envAmount: number, attack: number, decay: number, sustain: number, release: number, detune: number, lfoRate = 0.5, lfoDepth = 0): SynthParams =>
  ({ wave, cutoff, resonance, envAmount, attack, decay, sustain, release, detune, lfoRate, lfoDepth });

export const STARTER_SYNTHS: SynthPresetPack = {
  id: 'veyra-starter-synths',
  name: 'Veyra Starter Synths',
  kind: 'synth-presets',
  presets: [
    preset('sub-bass', 'Sub Bass', 'Bass', P('sine', 500, 0.7, 0, 0.004, 0.3, 1, 0.12, 0)),
    preset('saw-bass', 'Saw Bass', 'Bass', P('sawtooth', 520, 4, 0.45, 0.003, 0.25, 0.45, 0.1, 10)),
    preset('acid-bass', 'Acid Bass', 'Bass', P('square', 320, 14, 0.7, 0.002, 0.18, 0.2, 0.08, 0)),
    preset('round-bass', 'Round Bass', 'Bass', P('triangle', 900, 1.5, 0.2, 0.004, 0.4, 0.7, 0.15, 4)),
    preset('square-lead', 'Square Lead', 'Lead', P('square', 3000, 2, 0.2, 0.01, 0.3, 0.8, 0.2, 12)),
    preset('wide-saw-lead', 'Wide Saw Lead', 'Lead', P('sawtooth', 5000, 1.5, 0.25, 0.01, 0.4, 0.8, 0.3, 30)),
    preset('soft-lead', 'Soft Lead', 'Lead', P('triangle', 2600, 1, 0.15, 0.03, 0.5, 0.75, 0.35, 6)),
    preset('warm-pad', 'Warm Pad', 'Pad', P('sawtooth', 1100, 1, 0.25, 0.8, 1.5, 0.8, 1.8, 18)),
    preset('glass-pad', 'Glass Pad', 'Pad', P('triangle', 4200, 2, 0.2, 0.6, 1.2, 0.7, 2.5, 8)),
    preset('dark-pad', 'Dark Pad', 'Pad', P('square', 600, 2, 0.3, 1.2, 2, 0.75, 2.5, 14)),
    preset('pluck', 'Pluck', 'Pluck', P('sawtooth', 500, 6, 0.8, 0.002, 0.22, 0, 0.25, 8)),
    preset('bell-pluck', 'Bell Pluck', 'Pluck', P('triangle', 2200, 3, 0.6, 0.002, 0.6, 0, 0.8, 0)),
    preset('square-pluck', 'Square Pluck', 'Pluck', P('square', 800, 5, 0.7, 0.002, 0.15, 0, 0.2, 5)),
    preset('soft-keys', 'Soft Keys', 'Keys', P('triangle', 1800, 1, 0.4, 0.005, 0.8, 0.4, 0.4, 4)),
    preset('lofi-keys', 'Lo-fi Keys', 'Keys', P('square', 900, 1, 0.3, 0.01, 0.6, 0.35, 0.35, 6)),
    preset('organ', 'Organ', 'Keys', P('sine', 6000, 0.7, 0, 0.01, 0.1, 1, 0.08, 12)),
  ],
};

/** Slow, wide, moving sounds for ambient and electronic music. They start with reverb on. */
export const ATMOSPHERE_SYNTHS: SynthPresetPack = {
  id: 'veyra-atmosphere',
  name: 'Veyra Atmosphere',
  kind: 'synth-presets',
  presets: [
    preset('nebula-pad', 'Nebula Pad', 'Atmosphere', P('sawtooth', 900, 2, 0.2, 1.6, 2.5, 0.85, 3.5, 32, 0.12, 0.45), 0.55),
    preset('drift-pad', 'Drift Pad', 'Atmosphere', P('square', 700, 3, 0.15, 1.2, 2, 0.8, 3, 26, 0.2, 0.35), 0.5),
    preset('shimmer', 'Shimmer', 'Atmosphere', P('triangle', 6000, 1.5, 0.3, 0.9, 1.5, 0.7, 4, 14, 5.5, 0.12), 0.65),
    preset('night-swell', 'Night Swell', 'Atmosphere', P('sawtooth', 450, 6, 0.55, 2.5, 3, 0.9, 3, 20, 0.08, 0.3), 0.5),
    preset('frozen-air', 'Frozen Air', 'Atmosphere', P('sine', 3000, 0.7, 0, 1.8, 2, 1, 4, 40, 0.3, 0.1), 0.7),
    preset('analog-strings', 'Analog Strings', 'Atmosphere', P('sawtooth', 2600, 0.8, 0.1, 0.5, 1, 0.85, 1.6, 24, 4.8, 0.05), 0.4),
    preset('pulse-arp', 'Pulse Arp', 'Atmosphere', P('square', 1400, 7, 0.75, 0.002, 0.25, 0.1, 0.5, 9, 0.15, 0.4), 0.35),
    preset('dream-lead', 'Dream Lead', 'Atmosphere', P('triangle', 3200, 2, 0.25, 0.08, 0.6, 0.8, 1.2, 18, 5, 0.08), 0.45),
  ],
};

/** The order instruments are grouped in, in the sidebar and the Add channel menu. */
export const INSTRUMENT_CATEGORIES: InstrumentPreset['category'][] = ['Piano', 'Guitar', 'Bass', '808', 'Strings', 'Brass & wind', 'Mallets', 'World'];

/** Built-in sampled instruments (most are real recordings), with a few shapes of each. */
export const INSTRUMENTS: InstrumentPreset[] = [
  { id: 'grand-piano', name: 'Grand Piano', category: 'Piano', instrumentId: 'piano', params: { attack: 0.002, release: 0.5, tone: 18000 }, reverb: 0.15 },
  { id: 'soft-piano', name: 'Soft Piano', category: 'Piano', instrumentId: 'piano', params: { attack: 0.01, release: 0.9, tone: 3200 }, reverb: 0.3 },
  { id: 'upright-piano', name: 'Upright Piano', category: 'Piano', instrumentId: 'upright-piano', params: { attack: 0.002, release: 0.45, tone: 16000 }, reverb: 0.12 },
  { id: 'felt-piano', name: 'Felt Piano', category: 'Piano', instrumentId: 'upright-piano', params: { attack: 0.008, release: 0.8, tone: 2200 }, reverb: 0.3 },
  { id: 'electric-piano', name: 'Electric Piano', category: 'Piano', instrumentId: 'epiano', params: { attack: 0.002, release: 0.5, tone: 12000 }, reverb: 0.15 },
  { id: 'clean-guitar', name: 'Clean Guitar', category: 'Guitar', instrumentId: 'guitar-clean', params: { attack: 0.002, release: 0.4, tone: 14000 }, reverb: 0.2 },
  { id: 'jazz-guitar', name: 'Jazz Guitar', category: 'Guitar', instrumentId: 'guitar-jazz', params: { attack: 0.002, release: 0.4, tone: 12000 }, reverb: 0.2 },
  { id: 'driven-guitar', name: 'Driven Guitar', category: 'Guitar', instrumentId: 'guitar-drive', params: { attack: 0.002, release: 0.3, tone: 12000 }, reverb: 0.15 },
  { id: 'dark-drive', name: 'Dark Drive', category: 'Guitar', instrumentId: 'guitar-drive', params: { attack: 0.004, release: 0.4, tone: 2400 }, reverb: 0.2 },
  { id: 'lead-guitar', name: 'Lead Guitar', category: 'Guitar', instrumentId: 'guitar-lead', params: { attack: 0.002, release: 0.5, tone: 12000 }, reverb: 0.25 },
  { id: 'solo-lead', name: 'Solo Lead (Echo)', category: 'Guitar', instrumentId: 'guitar-lead', params: { attack: 0.004, release: 0.8, tone: 9000 }, reverb: 0.1, effects: [
    { type: 'delay', params: { time: 3, feedback: 0.35, mix: 0.25, tone: 4000, pingpong: 1 } },
    { type: 'reverb', params: { size: 3, lowcut: 300, mix: 0.25 } },
  ] },
  { id: 'bass-guitar', name: 'Bass Guitar', category: 'Bass', instrumentId: 'bass-guitar', params: { attack: 0.002, release: 0.2, tone: 9000 }, reverb: 0 },
  { id: 'bass-pick', name: 'Picked Bass', category: 'Bass', instrumentId: 'bass-pick', params: { attack: 0.002, release: 0.2, tone: 12000 }, reverb: 0 },
  { id: 'double-bass', name: 'Double Bass', category: 'Bass', instrumentId: 'double-bass', params: { attack: 0.002, release: 0.3, tone: 12000 }, reverb: 0.08 },
  { id: '808-bass', name: '808 Bass', category: '808', instrumentId: '808', params: { attack: 0.001, release: 0.12, tone: 20000 }, reverb: 0 },
  { id: '808-dist', name: '808 Distorted', category: '808', instrumentId: '808-dist', params: { attack: 0.001, release: 0.12, tone: 9000 }, reverb: 0 },
  { id: 'strings', name: 'String Section', category: 'Strings', instrumentId: 'strings', params: { attack: 0.02, release: 0.6, tone: 18000 }, reverb: 0.3 },
  { id: 'slow-strings', name: 'Slow Strings', category: 'Strings', instrumentId: 'strings', params: { attack: 0.45, release: 1.4, tone: 9000 }, reverb: 0.45 },
  { id: 'solo-violin', name: 'Solo Violin', category: 'Strings', instrumentId: 'violin', params: { attack: 0.01, release: 0.4, tone: 18000 }, reverb: 0.3 },
  { id: 'harp', name: 'Harp', category: 'Strings', instrumentId: 'harp', params: { attack: 0.002, release: 1.2, tone: 18000 }, reverb: 0.3 },
  { id: 'trumpet', name: 'Trumpet', category: 'Brass & wind', instrumentId: 'trumpet', params: { attack: 0.005, release: 0.2, tone: 18000 }, reverb: 0.2 },
  { id: 'french-horn', name: 'French Horn', category: 'Brass & wind', instrumentId: 'horn', params: { attack: 0.01, release: 0.35, tone: 14000 }, reverb: 0.3 },
  { id: 'tenor-sax', name: 'Tenor Sax', category: 'Brass & wind', instrumentId: 'sax', params: { attack: 0.005, release: 0.2, tone: 18000 }, reverb: 0.2 },
  { id: 'flute', name: 'Flute', category: 'Brass & wind', instrumentId: 'flute', params: { attack: 0.01, release: 0.25, tone: 18000 }, reverb: 0.25 },
  { id: 'pipe-organ', name: 'Pipe Organ', category: 'Brass & wind', instrumentId: 'organ', params: { attack: 0.01, release: 0.4, tone: 18000 }, reverb: 0.35 },
  { id: 'vibraphone', name: 'Vibraphone', category: 'Mallets', instrumentId: 'vibraphone', params: { attack: 0.002, release: 1, tone: 18000 }, reverb: 0.25 },
  { id: 'marimba', name: 'Marimba', category: 'Mallets', instrumentId: 'marimba', params: { attack: 0.001, release: 0.6, tone: 18000 }, reverb: 0.2 },
  { id: 'glockenspiel', name: 'Glockenspiel', category: 'Mallets', instrumentId: 'glockenspiel', params: { attack: 0.001, release: 1.2, tone: 20000 }, reverb: 0.3 },
  { id: 'kalimba', name: 'Kalimba', category: 'World', instrumentId: 'kalimba', params: { attack: 0.001, release: 0.8, tone: 18000 }, reverb: 0.2 },
  { id: 'sitar', name: 'Sitar', category: 'World', instrumentId: 'sitar', params: { attack: 0.002, release: 0.8, tone: 16000 }, reverb: 0.25 },
  { id: 'bansuri', name: 'Bansuri Flute', category: 'World', instrumentId: 'bansuri', params: { attack: 0.03, release: 0.35, tone: 14000 }, reverb: 0.3 },
];

export const STARTER_BEATS: BeatSetPack = {
  id: 'veyra-starter-beats',
  name: 'Veyra Starter Beats',
  kind: 'beat-sets',
  beats: [
    {
      id: 'boom-bap', name: 'Boom Bap', genre: 'Hip hop', tempo: 90, swing: 58, steps: 16,
      rows: { kick: 'x------x--x-----', snare: '----X-------X---', 'hat-closed': 'x-o-x-o-x-o-x-o-' },
    },
    {
      id: 'trap', name: 'Trap Bounce', genre: 'Trap', tempo: 140, swing: 50, steps: 32,
      rows: {
        kick: 'x-----x---x-----x--x------x-----',
        '808': 'x-----x---x-----x--x------x-----',
        clap: '--------X---------------X-------',
        'hat-closed': 'xoxoxoxoxoxoxxxxxoxoxoxoxoxoXXXX',
        'hat-open': '--------------x-----------------',
      },
    },
    {
      id: 'drill', name: 'Drill Slide', genre: 'Drill', tempo: 142, swing: 50, steps: 32,
      rows: {
        kick: 'x-----x---x--x------x---x-------',
        '808': 'x-----x---x--x------x---x-------',
        snare: '--------X---------------X--x----',
        'hat-closed': 'x--x--x-x--x--x-x--x--x-x--x-xx-',
      },
    },
    {
      id: 'house', name: 'House Groove', genre: 'House', tempo: 124, swing: 54, steps: 16,
      rows: { kick: 'X---X---X---X---', clap: '----x-------x---', 'hat-open': '--x---x---x---x-', shaker: 'oooooooooooooooo' },
    },
    {
      id: 'dembow', name: 'Dembow', genre: 'Reggaeton', tempo: 95, swing: 50, steps: 16,
      rows: { kick: 'x---x---x---x---', snare: '---x--x----x--x-', 'hat-closed': 'x-o-x-o-x-o-x-o-' },
    },
    {
      id: 'afrobeats', name: 'Afro Swing', genre: 'Afrobeats', tempo: 105, swing: 56, steps: 16,
      rows: { kick: 'x---x---x---x---', rim: '--x--x----x--x--', shaker: 'xoxoxoxoxoxoxoxo', conga: '---x-----x-x----' },
    },
    {
      id: 'lofi', name: 'Lo-fi Lazy', genre: 'Lo-fi', tempo: 80, swing: 62, steps: 16,
      rows: { kick: 'x-----x-x-------', snare: '----x-------x---', 'hat-closed': 'x-o-x-o-x-ox-o-o', rim: '-------o-------o' },
    },
    {
      id: 'rnb', name: 'R&B Pocket', genre: 'R&B', tempo: 95, swing: 55, steps: 16,
      rows: { kick: 'x--x---x-x------', snap: '----x-------x---', 'hat-closed': 'x-x-x-x-x-x-xxx-' },
    },
    {
      id: 'pop-rock', name: 'Straight Rock', genre: 'Pop / Rock', tempo: 120, swing: 50, steps: 16,
      rows: { kick: 'x-------x-x-----', snare: '----X-------X---', 'hat-closed': 'x-x-x-x-x-x-x-x-', crash: 'x---------------' },
    },
  ],
};

/** More grooves, using the starter kit's sounds. */
export const MORE_BEATS: BeatSetPack = {
  id: 'veyra-more-beats',
  name: 'Veyra More Beats',
  kind: 'beat-sets',
  beats: [
    {
      id: 'jersey-club', name: 'Jersey Club', genre: 'Jersey club', tempo: 140, swing: 50, steps: 16,
      rows: { kick: 'x--x--x---x-x---', clap: '----x-------x---', 'hat-closed': 'x-x-x-x-x-x-x-x-', snap: '------x-------x-' },
    },
    {
      id: 'uk-garage', name: '2-Step Garage', genre: 'UK garage', tempo: 132, swing: 60, steps: 16,
      rows: { kick: 'x------x--x-----', snare: '----x-------x---', 'hat-closed': '--x---x---x---xx', shaker: 'o-o-o-o-o-o-o-o-' },
    },
    {
      id: 'phonk', name: 'Phonk Drift', genre: 'Phonk', tempo: 130, swing: 50, steps: 16,
      rows: { kick: 'x-----x-x-------', clap: '----x-------x---', 'hat-closed': 'xxxxxxxxxxxxxxxx', cowbell: 'x--x--x---x--x--' },
    },
    {
      id: 'dnb', name: 'Two-Step DnB', genre: 'Drum & bass', tempo: 172, swing: 50, steps: 16,
      rows: { kick: 'x---------x-----', snare: '----X-------X---', 'hat-closed': 'x-x-x-x-x-x-x-x-', 'hat-open': '--------------x-' },
    },
    {
      id: 'dancehall', name: 'Dancehall Riddim', genre: 'Dancehall', tempo: 100, swing: 50, steps: 16,
      rows: { kick: 'x--x--x-x--x--x-', rim: '---x--x----x--x-', 'hat-closed': 'x-x-x-x-x-x-x-x-' },
    },
    {
      id: 'four-floor-tech', name: 'Techno Floor', genre: 'Techno', tempo: 128, swing: 50, steps: 16,
      rows: { kick: 'x---x---x---x---', 'hat-open': '--x---x---x---x-', 'hat-closed': 'oxooxoooxooxoxoo', clap: '----x-------x---' },
    },
  ],
};
