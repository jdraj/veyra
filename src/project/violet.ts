/**
 * Violet, Veyra's first full synth: every control it has, with its range,
 * default and how it reads. The window, MIDI Learn, project files, presets
 * and the AI all work from this one table. The sound itself is made in
 * engine/instruments/violet/core.ts.
 */

interface Spec {
  label: string;
  min: number;
  max: number;
  def: number;
  /** exp = equal knob travel per doubling (times, frequencies). int = whole steps. */
  curve?: 'exp' | 'int';
  unit?: 'hz' | 's' | 'ct' | 'st' | 'pct' | 'bipct' | 'oct' | 'lfo' | 'count';
  /** Named settings: the value is an index into this list. */
  choices?: readonly string[];
  hint: string;
}

export const VIOLET_WAVES = ['Saw', 'Pulse', 'Tri', 'Sine'] as const;

const table = {
  aWave: { label: 'Osc A wave', min: 0, max: 3, def: 0, choices: VIOLET_WAVES, hint: 'Osc A waveform' },
  aOct: { label: 'Osc A octave', min: -2, max: 2, def: 0, curve: 'int', unit: 'oct', hint: 'Osc A octave' },
  aWidth: { label: 'Osc A width', min: 0.05, max: 0.95, def: 0.5, unit: 'pct', hint: 'Pulse width of osc A (Pulse wave only)' },
  bWave: { label: 'Osc B wave', min: 0, max: 3, def: 0, choices: VIOLET_WAVES, hint: 'Osc B waveform' },
  bSemi: { label: 'Osc B tune', min: -24, max: 24, def: 0, curve: 'int', unit: 'st', hint: 'Osc B tuning in semitones' },
  bFine: { label: 'Osc B fine', min: -50, max: 50, def: 7, unit: 'ct', hint: 'Osc B fine tuning in cents' },
  bWidth: { label: 'Osc B width', min: 0.05, max: 0.95, def: 0.5, unit: 'pct', hint: 'Pulse width of osc B (Pulse wave only)' },
  sync: { label: 'Osc sync', min: 0, max: 1, def: 0, choices: ['Off', 'On'], hint: 'Osc A restarts osc B every cycle: tune B up for a tearing lead' },
  aLevel: { label: 'Osc A level', min: 0, max: 1, def: 0.8, unit: 'pct', hint: 'Osc A in the mix' },
  bLevel: { label: 'Osc B level', min: 0, max: 1, def: 0.6, unit: 'pct', hint: 'Osc B in the mix' },
  sub: { label: 'Sub level', min: 0, max: 1, def: 0, unit: 'pct', hint: 'A sine one octave below osc A' },
  noise: { label: 'Noise level', min: 0, max: 1, def: 0, unit: 'pct', hint: 'White noise in the mix' },
  ring: { label: 'Ring mod', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Osc A multiplied by osc B: metallic, bell-like' },
  fm: { label: 'FM amount', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Osc A bends the frequency of osc B very fast' },
  uniVoices: { label: 'Unison voices', min: 1, max: 7, def: 1, curve: 'int', unit: 'count', hint: 'Copies of both oscillators for each note' },
  uniDetune: { label: 'Unison detune', min: 0, max: 100, def: 20, unit: 'ct', hint: 'How far apart the unison copies are tuned' },
  uniWidth: { label: 'Unison width', min: 0, max: 1, def: 0.6, unit: 'pct', hint: 'How far the unison copies spread left and right' },
  fType: { label: 'Filter type', min: 0, max: 3, def: 0, choices: ['LP 24', 'LP 12', 'Band', 'High'], hint: 'Low-pass (steep or gentle), band-pass or high-pass' },
  cutoff: { label: 'Cutoff', min: 30, max: 18000, def: 3200, curve: 'exp', unit: 'hz', hint: 'Filter cutoff' },
  reso: { label: 'Resonance', min: 0, max: 1, def: 0.2, unit: 'pct', hint: 'Emphasis at the cutoff' },
  drive: { label: 'Drive', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Saturation before the filter' },
  fEnv: { label: 'Filter env amount', min: -1, max: 1, def: 0.25, unit: 'bipct', hint: 'How far the filter envelope opens (or closes) the filter' },
  fKey: { label: 'Key tracking', min: 0, max: 1, def: 0.3, unit: 'pct', hint: 'Higher notes open the filter' },
  fA: { label: 'Filter attack', min: 0.001, max: 5, def: 0.002, curve: 'exp', unit: 's', hint: 'Filter envelope attack' },
  fD: { label: 'Filter decay', min: 0.01, max: 8, def: 0.4, curve: 'exp', unit: 's', hint: 'Filter envelope decay' },
  fS: { label: 'Filter sustain', min: 0, max: 1, def: 0.3, unit: 'pct', hint: 'Filter envelope sustain' },
  fR: { label: 'Filter release', min: 0.01, max: 8, def: 0.3, curve: 'exp', unit: 's', hint: 'Filter envelope release' },
  ampA: { label: 'Attack', min: 0.001, max: 5, def: 0.003, curve: 'exp', unit: 's', hint: 'Volume attack' },
  ampD: { label: 'Decay', min: 0.01, max: 8, def: 0.5, curve: 'exp', unit: 's', hint: 'Volume decay' },
  ampS: { label: 'Sustain', min: 0, max: 1, def: 0.8, unit: 'pct', hint: 'Volume sustain' },
  ampR: { label: 'Release', min: 0.01, max: 8, def: 0.25, curve: 'exp', unit: 's', hint: 'Volume release' },
  lfoShape: { label: 'LFO shape', min: 0, max: 4, def: 0, choices: ['Sine', 'Triangle', 'Saw', 'Square', 'Random'], hint: 'LFO shape' },
  lfoSync: { label: 'LFO sync', min: 0, max: 6, def: 0, choices: ['Free', '1 bar', '1/2', '1/4', '1/8', '1/8 triplet', '1/16'], hint: 'Free uses the Rate knob; the others follow the song tempo' },
  lfoRate: { label: 'LFO rate', min: 0.05, max: 20, def: 4, curve: 'exp', unit: 'lfo', hint: 'LFO speed (when it is not synced)' },
  lfoPitch: { label: 'LFO to pitch', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Vibrato' },
  lfoCutoff: { label: 'LFO to filter', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Wobble' },
  lfoWidth: { label: 'LFO to width', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Moves the pulse width of both oscillators (Pulse wave only)' },
  lfoAmp: { label: 'LFO to volume', min: 0, max: 1, def: 0, unit: 'pct', hint: 'Tremolo' },
  mode: { label: 'Voice mode', min: 0, max: 2, def: 0, choices: ['Poly', 'Mono', 'Legato'], hint: 'Poly plays chords. Mono plays one note at a time. Legato is mono without restarting the envelopes on overlapping notes' },
  glide: { label: 'Glide', min: 0, max: 1, def: 0, unit: 's', hint: 'Slide from the last note to the next' },
  level: { label: 'Level', min: 0, max: 1, def: 0.7, unit: 'pct', hint: 'Overall level of the synth' },
} satisfies Record<string, Spec>;

export type VioletKey = keyof typeof table;
export type VioletParams = Record<VioletKey, number>;
export const VIOLET_SPECS: Record<VioletKey, Spec> = table;
export const VIOLET_KEYS = Object.keys(table) as VioletKey[];
export const isVioletKey = (k: string): k is VioletKey => Object.hasOwn(table, k);

export const VIOLET_NAME = 'Violet';

export function defaultViolet(): VioletParams {
  return Object.fromEntries(VIOLET_KEYS.map((k) => [k, VIOLET_SPECS[k].def])) as VioletParams;
}

/** One setting kept in range (and whole, where it counts in steps). */
export function cleanVioletValue(k: VioletKey, v: unknown): number {
  const s = VIOLET_SPECS[k];
  if (typeof v !== 'number' || !Number.isFinite(v)) return s.def;
  const c = Math.min(s.max, Math.max(s.min, v));
  return s.choices || s.curve === 'int' ? Math.round(c) : c;
}

/** A complete, valid set of settings from anything (a file, a stored preset, the AI). */
export function cleanViolet(raw: unknown): VioletParams {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(VIOLET_KEYS.map((k) => [k, cleanVioletValue(k, r[k])])) as VioletParams;
}

/** Glide has an off position at 0, so its curve is a square instead of an exponential. */
export function violetFromNorm(k: VioletKey, n: number): number {
  const s = VIOLET_SPECS[k];
  const x = Math.min(1, Math.max(0, n));
  if (k === 'glide') return x * x * s.max;
  return cleanVioletValue(k, s.curve === 'exp' ? s.min * Math.pow(s.max / s.min, x) : s.min + (s.max - s.min) * x);
}

export function violetToNorm(k: VioletKey, v: number): number {
  const s = VIOLET_SPECS[k];
  if (k === 'glide') return Math.sqrt(Math.max(0, v) / s.max);
  return Math.min(1, Math.max(0, s.curve === 'exp' ? Math.log(v / s.min) / Math.log(s.max / s.min) : (v - s.min) / (s.max - s.min)));
}

export function formatViolet(k: VioletKey, v: number): string {
  const s = VIOLET_SPECS[k];
  if (s.choices) return s.choices[v] ?? '';
  const signed = (x: number) => `${x > 0 ? '+' : ''}${x}`;
  if (k === 'glide' && v <= 0) return 'Off';
  switch (s.unit) {
    case 'hz': return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
    case 'lfo': return `${v < 1 ? v.toFixed(2) : v.toFixed(1)} Hz`;
    case 's': return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
    case 'ct': return `${s.min < 0 ? signed(Math.round(v)) : Math.round(v)} ct`;
    case 'st': return `${signed(v)} st`;
    case 'oct': return `${signed(v)} oct`;
    case 'bipct': return `${signed(Math.round(v * 100))}%`;
    case 'count': return `${v}`;
    default: return `${Math.round(v * 100)}%`;
  }
}

/** What the eight MPK knobs turn while a Violet channel is selected, K1 to K8. */
export const VIOLET_KNOB_PAGE: readonly VioletKey[] = ['cutoff', 'reso', 'fEnv', 'lfoCutoff', 'ampA', 'ampR', 'uniDetune', 'fm'];
