import { newId } from './model';

/**
 * Insert effects: a chain of effects on one channel, in order, like the
 * effect slots on a mixer insert. This file only describes them (names,
 * knobs, ranges); the engine builds the sound in engine/mixer/inserts.ts.
 */

export const EFFECT_TYPES = ['delay', 'reverb', 'chorus', 'distortion', 'filter', 'phaser', 'tremolo', 'lofi'] as const;
export type EffectType = (typeof EFFECT_TYPES)[number];

export interface Effect {
  id: string;
  type: EffectType;
  on: boolean;
  params: Record<string, number>;
}

/** A channel holds at most this many effects. */
export const MAX_EFFECTS = 8;

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  def: number;
  /** How to show the value. */
  unit: 'hz' | 's' | 'ms' | 'pct' | 'x' | 'bits' | 'choice';
  /** Knob travel is logarithmic (frequencies, times). */
  log?: boolean;
  /** For unit 'choice': the names of the whole-number values min..max. */
  choices?: readonly string[];
}

export interface EffectSpec {
  type: EffectType;
  name: string;
  /** One line on what it does, in plain words. */
  blurb: string;
  params: ParamSpec[];
}

export const DELAY_TIMES = ['1/16', '1/8t', '1/8', '1/8d', '1/4', '1/4d', '1/2'] as const;
/** Delay times in beats, matching DELAY_TIMES. */
export const DELAY_BEATS = [0.25, 1 / 3, 0.5, 0.75, 1, 1.5, 2];
export const FILTER_MODES = ['Low-pass', 'High-pass', 'Band-pass'] as const;

const mix = (def: number): ParamSpec => ({ key: 'mix', label: 'Mix', min: 0, max: 1, def, unit: 'pct' });

export const EFFECT_SPECS: Record<EffectType, EffectSpec> = {
  delay: {
    type: 'delay', name: 'Echo / Delay', blurb: 'Repeats the sound in time with the song.',
    params: [
      { key: 'time', label: 'Time', min: 0, max: DELAY_TIMES.length - 1, def: 3, unit: 'choice', choices: DELAY_TIMES },
      { key: 'feedback', label: 'Repeats', min: 0, max: 0.9, def: 0.4, unit: 'pct' },
      { key: 'tone', label: 'Tone', min: 500, max: 12000, def: 5000, unit: 'hz', log: true },
      { key: 'pingpong', label: 'Ping-pong', min: 0, max: 1, def: 0, unit: 'choice', choices: ['Off', 'On'] },
      mix(0.3),
    ],
  },
  reverb: {
    type: 'reverb', name: 'Reverb', blurb: 'Puts the sound in a room, from small to huge.',
    params: [
      { key: 'size', label: 'Size', min: 0.3, max: 8, def: 2.2, unit: 's', log: true },
      { key: 'lowcut', label: 'Low cut', min: 20, max: 1000, def: 200, unit: 'hz', log: true },
      mix(0.3),
    ],
  },
  chorus: {
    type: 'chorus', name: 'Chorus', blurb: 'Thickens and widens, like several players at once.',
    params: [
      { key: 'rate', label: 'Rate', min: 0.1, max: 5, def: 0.8, unit: 'x', log: true },
      { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.5, unit: 'pct' },
      mix(0.5),
    ],
  },
  distortion: {
    type: 'distortion', name: 'Distortion', blurb: 'Warm saturation up to heavy fuzz.',
    params: [
      { key: 'drive', label: 'Drive', min: 0, max: 1, def: 0.4, unit: 'pct' },
      { key: 'tone', label: 'Tone', min: 500, max: 16000, def: 6000, unit: 'hz', log: true },
      mix(1),
    ],
  },
  filter: {
    type: 'filter', name: 'Filter', blurb: 'Cuts highs or lows; the wobble makes it move.',
    params: [
      { key: 'mode', label: 'Type', min: 0, max: 2, def: 0, unit: 'choice', choices: FILTER_MODES },
      { key: 'cutoff', label: 'Cutoff', min: 40, max: 18000, def: 2000, unit: 'hz', log: true },
      { key: 'resonance', label: 'Resonance', min: 0.1, max: 15, def: 1, unit: 'x', log: true },
      { key: 'lfoRate', label: 'Wobble rate', min: 0.05, max: 12, def: 2, unit: 'x', log: true },
      { key: 'lfoDepth', label: 'Wobble', min: 0, max: 1, def: 0, unit: 'pct' },
    ],
  },
  phaser: {
    type: 'phaser', name: 'Phaser', blurb: 'A sweeping, swirling sound.',
    params: [
      { key: 'rate', label: 'Rate', min: 0.05, max: 5, def: 0.5, unit: 'x', log: true },
      { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.7, unit: 'pct' },
      { key: 'feedback', label: 'Feedback', min: 0, max: 0.9, def: 0.4, unit: 'pct' },
      mix(0.5),
    ],
  },
  tremolo: {
    type: 'tremolo', name: 'Tremolo', blurb: 'Pulses the volume up and down.',
    params: [
      { key: 'rate', label: 'Rate', min: 0.5, max: 16, def: 5, unit: 'x', log: true },
      { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.6, unit: 'pct' },
    ],
  },
  lofi: {
    type: 'lofi', name: 'Lo-fi', blurb: 'Crunchy, low-resolution, dusty sound.',
    params: [
      { key: 'bits', label: 'Bits', min: 2, max: 16, def: 8, unit: 'bits' },
      { key: 'tone', label: 'Tone', min: 500, max: 12000, def: 4000, unit: 'hz', log: true },
      mix(1),
    ],
  },
};

/** A new effect with its default settings, optionally with some settings changed. */
export function createEffect(type: EffectType, params: Record<string, number> = {}): Effect {
  return { id: newId('fx'), type, on: true, params: sanitizeParams(type, params) };
}

/** Fill in missing settings and keep every setting inside its range. */
export function sanitizeParams(type: EffectType, params: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of EFFECT_SPECS[type].params) {
    const v = params[p.key];
    let n = typeof v === 'number' && Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.def;
    if (p.unit === 'choice' || p.unit === 'bits') n = Math.round(n);
    out[p.key] = n;
  }
  return out;
}

export function isEffectType(v: unknown): v is EffectType {
  return typeof v === 'string' && (EFFECT_TYPES as readonly string[]).includes(v);
}

/** Read a saved effect chain, dropping anything broken. */
export function parseEffects(raw: unknown): Effect[] {
  if (!Array.isArray(raw)) return [];
  const out: Effect[] = [];
  const ids = new Set<string>();
  for (const r of raw) {
    if (out.length >= MAX_EFFECTS) break;
    if (!r || typeof r !== 'object' || !isEffectType((r as Effect).type)) continue;
    const e = r as Partial<Effect>;
    const id = typeof e.id === 'string' && !ids.has(e.id) ? e.id : newId('fx');
    ids.add(id);
    out.push({ id, type: e.type!, on: typeof e.on === 'boolean' ? e.on : true, params: sanitizeParams(e.type!, (e.params ?? {}) as Record<string, unknown>) });
  }
  return out;
}

export function formatParam(p: ParamSpec, v: number): string {
  switch (p.unit) {
    case 'hz': return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`;
    case 's': return `${v.toFixed(v < 1 ? 2 : 1)} s`;
    case 'ms': return `${Math.round(v * 1000)} ms`;
    case 'pct': return `${Math.round(v * 100)}%`;
    case 'x': return v < 1 ? v.toFixed(2) : v.toFixed(1);
    case 'bits': return `${Math.round(v)} bit`;
    case 'choice': return p.choices?.[Math.round(v) - p.min] ?? String(v);
  }
}

/** Knob position 0..1 to a value, and back (log-scaled where the spec says so). */
export function paramFromNorm(p: ParamSpec, n: number): number {
  const x = Math.min(1, Math.max(0, n));
  const v = p.log ? p.min * Math.pow(p.max / p.min, x) : p.min + (p.max - p.min) * x;
  return p.unit === 'choice' || p.unit === 'bits' ? Math.round(v) : v;
}
export function paramToNorm(p: ParamSpec, v: number): number {
  return p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min);
}
