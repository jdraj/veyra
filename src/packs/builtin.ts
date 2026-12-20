import type { SynthParams } from '../project/model';
import type { BeatSetPack, PresetCategory, SynthPreset, SynthPresetPack } from './types';

const preset = (id: string, name: string, category: PresetCategory, p: SynthParams): SynthPreset => ({ id, name, category, params: p });
const P = (wave: SynthParams['wave'], cutoff: number, resonance: number, envAmount: number, attack: number, decay: number, sustain: number, release: number, detune: number): SynthParams =>
  ({ wave, cutoff, resonance, envAmount, attack, decay, sustain, release, detune });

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
