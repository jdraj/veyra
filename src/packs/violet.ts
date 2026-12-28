import { defaultViolet, type VioletParams } from '../project/violet';
import type { PresetCategory, VioletPreset } from './types';

/** The sounds that come with Violet. Each lists only what differs from the starting sound. */

const SAW = 0, PULSE = 1, TRI = 2, SINE = 3;
const LP12 = 1, BAND = 2, HIGH = 3;
const MONO = 1, LEGATO = 2;

const preset = (id: string, name: string, category: PresetCategory, reverb: number, p: Partial<VioletParams>): VioletPreset =>
  ({ id: `violet-${id}`, name, category, reverb, params: { ...defaultViolet(), ...p } });

export const VIOLET_PRESETS: VioletPreset[] = [
  preset('deep-saw', 'Deep Saw', 'Bass', 0, { aOct: -1, bSemi: -12, bFine: 9, sub: 0.5, cutoff: 260, reso: 0.25, drive: 0.25, fEnv: 0.35, fD: 0.28, fS: 0.15, ampS: 0.75, ampR: 0.12, mode: LEGATO, glide: 0.04 }),
  preset('rubber', 'Rubber', 'Bass', 0, { aWave: PULSE, aOct: -1, aWidth: 0.35, bWave: TRI, bSemi: -12, bFine: 0, sub: 0.35, cutoff: 180, reso: 0.55, fEnv: 0.5, fD: 0.18, fS: 0.05, ampD: 0.35, ampS: 0.5, ampR: 0.1, mode: MONO, level: 0.85 }),
  preset('acid-line', 'Acid Line', 'Bass', 0.05, { aOct: -1, bLevel: 0, cutoff: 240, reso: 0.85, drive: 0.45, fEnv: 0.45, fD: 0.22, fS: 0, ampS: 0.7, ampR: 0.08, mode: LEGATO, glide: 0.06, level: 0.85 }),
  preset('wobble', 'Wobble', 'Bass', 0, { aOct: -1, bWave: PULSE, bSemi: -12, bFine: 6, sub: 0.45, cutoff: 420, reso: 0.5, drive: 0.4, fEnv: 0, lfoCutoff: 0.6, lfoSync: 4, ampS: 1, ampR: 0.12, mode: LEGATO }),
  preset('growl', 'FM Growl', 'Bass', 0, { aWave: SINE, aOct: -1, bWave: SAW, bSemi: -12, bFine: 0, aLevel: 0.4, bLevel: 0.8, fm: 0.5, cutoff: 600, reso: 0.4, drive: 0.35, fEnv: 0.3, fD: 0.35, ampR: 0.12, mode: MONO }),
  preset('supersaw', 'Wide Saws', 'Lead', 0.25, { aLevel: 0.8, bSemi: 12, bFine: 4, bLevel: 0.35, uniVoices: 7, uniDetune: 38, uniWidth: 0.9, cutoff: 9000, reso: 0.1, fEnv: 0.1, ampR: 0.35, level: 0.75 }),
  preset('tear', 'Sync Tear', 'Lead', 0.2, { sync: 1, bSemi: 17, bFine: 0, aLevel: 0.3, bLevel: 0.8, cutoff: 5200, reso: 0.2, drive: 0.2, fEnv: 0.2, lfoPitch: 0.1, lfoRate: 5.5, mode: LEGATO, glide: 0.08 }),
  preset('hollow', 'Hollow Pulse', 'Lead', 0.2, { aWave: PULSE, bWave: PULSE, aWidth: 0.3, bWidth: 0.4, bFine: 10, lfoWidth: 0.35, lfoRate: 0.8, cutoff: 3800, reso: 0.25, fEnv: 0.15, ampR: 0.3 }),
  preset('whistle', 'Night Whistle', 'Lead', 0.35, { aWave: TRI, bWave: SINE, bSemi: 12, bLevel: 0.3, noise: 0.02, cutoff: 5000, reso: 0.1, lfoPitch: 0.13, lfoRate: 5, ampA: 0.05, ampR: 0.4, mode: LEGATO, glide: 0.12, level: 0.8 }),
  preset('velvet', 'Velvet Pad', 'Pad', 0.4, { uniVoices: 4, uniDetune: 24, uniWidth: 0.9, bFine: -8, cutoff: 900, reso: 0.15, fEnv: 0.2, fA: 1.2, fD: 2, fS: 0.6, fR: 1.8, ampA: 0.8, ampS: 0.85, ampR: 1.8, lfoCutoff: 0.12, lfoRate: 0.18 }),
  preset('glasshouse', 'Glasshouse', 'Pad', 0.5, { aWave: TRI, bWave: PULSE, bSemi: 12, bWidth: 0.25, bLevel: 0.35, uniVoices: 5, uniDetune: 16, uniWidth: 1, lfoWidth: 0.5, lfoRate: 0.3, cutoff: 3600, fEnv: 0.1, fA: 0.8, ampA: 0.6, ampR: 2.4, level: 0.8 }),
  preset('low-tide', 'Low Tide', 'Pad', 0.45, { aOct: -1, bWave: PULSE, bFine: 11, uniVoices: 3, uniDetune: 20, uniWidth: 0.8, cutoff: 420, reso: 0.3, fEnv: 0.15, fA: 2, fS: 0.7, ampA: 1.2, ampR: 2.6, lfoShape: 1, lfoCutoff: 0.2, lfoRate: 0.1, level: 0.85 }),
  preset('neon-pluck', 'Neon Pluck', 'Pluck', 0.3, { uniVoices: 5, uniDetune: 22, uniWidth: 0.8, cutoff: 500, reso: 0.3, fEnv: 0.6, fD: 0.22, fS: 0, fR: 0.2, ampD: 0.45, ampS: 0, ampR: 0.3, level: 0.85 }),
  preset('mallet', 'Dark Mallet', 'Pluck', 0.25, { aWave: SINE, bWave: SINE, bSemi: 19, bFine: 0, bLevel: 0.25, fm: 0.2, cutoff: 2400, fType: LP12, fEnv: 0.3, fD: 0.15, fS: 0, ampD: 0.6, ampS: 0, ampR: 0.5, level: 0.9 }),
  preset('ring-bell', 'Ring Bell', 'Pluck', 0.4, { aWave: SINE, bWave: SINE, bSemi: 7, bFine: 12, aLevel: 0.4, bLevel: 0.15, ring: 0.9, cutoff: 12000, fEnv: 0, ampD: 2.4, ampS: 0, ampR: 2, level: 0.9 }),
  preset('dust-keys', 'Dust Keys', 'Keys', 0.2, { aWave: TRI, bWave: PULSE, bWidth: 0.3, bLevel: 0.25, noise: 0.015, drive: 0.15, cutoff: 1100, reso: 0.1, fEnv: 0.3, fD: 0.5, fS: 0.1, ampD: 1.2, ampS: 0.35, ampR: 0.35, lfoPitch: 0.06, lfoRate: 3.2, level: 0.9 }),
  preset('stab', 'Warehouse Stab', 'Keys', 0.3, { bSemi: 7, bFine: 5, uniVoices: 3, uniDetune: 18, cutoff: 700, reso: 0.35, drive: 0.2, fEnv: 0.45, fD: 0.25, fS: 0.05, ampD: 0.4, ampS: 0.2, ampR: 0.25 }),
  preset('gate-choir', 'Pulse Gate', 'Atmosphere', 0.45, { uniVoices: 5, uniDetune: 30, uniWidth: 1, cutoff: 2200, reso: 0.25, fEnv: 0.1, lfoShape: 3, lfoSync: 6, lfoAmp: 0.9, ampA: 0.1, ampR: 1.2 }),
  preset('wind', 'Hollow Wind', 'Atmosphere', 0.6, { aWave: SINE, aLevel: 0.4, bLevel: 0, noise: 1, fType: BAND, cutoff: 900, reso: 0.45, fKey: 1, fEnv: 0, lfoShape: 1, lfoCutoff: 0.25, lfoRate: 0.12, ampA: 1, ampS: 1, ampR: 2.5, level: 1 }),
  preset('static', 'Drifting Static', 'Atmosphere', 0.5, { aWave: PULSE, bWave: SAW, bSemi: 12, bFine: -14, uniVoices: 4, uniDetune: 40, uniWidth: 1, fType: HIGH, cutoff: 900, reso: 0.4, fEnv: 0.1, fA: 1.5, lfoShape: 4, lfoCutoff: 0.2, lfoSync: 5, ampA: 0.7, ampR: 2, level: 0.8 }),
];
