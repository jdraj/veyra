import { defaultSynth, type SynthParams } from '../project/model';
import { createEffect, isEffectType, MAX_EFFECTS, sanitizeParams, type EffectType } from '../project/effects';
import { cleanViolet } from '../project/violet';
import type { PresetCategory, SynthPreset, VioletPreset } from './types';
import type { FxPreset } from './effects';

/**
 * Your own presets: synth patches and effect chains you (or the AI) saved.
 * They live on this PC (not in a project), so every project can use them, and
 * show in the browser under "My presets". This file holds the plain data
 * rules; ui/myPresets.ts stores them.
 */

export const PRESET_CATEGORIES: PresetCategory[] = ['Bass', 'Lead', 'Pad', 'Pluck', 'Keys', 'Atmosphere'];
export const CHAIN_CATEGORIES: FxPreset['category'][] = ['Echo', 'Space', 'Filter', 'Character', 'Movement'];
export const MAX_USER_PRESETS = 200;

export interface UserPresets {
  synths: SynthPreset[];
  /** Sounds for Violet. */
  violets: VioletPreset[];
  chains: FxPreset[];
}

const clamp = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Synth settings kept inside the ranges the engine and project files accept. */
export function cleanSynth(raw: unknown): SynthParams {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = defaultSynth();
  return {
    wave: ['sawtooth', 'square', 'triangle', 'sine'].includes(s.wave as string) ? (s.wave as SynthParams['wave']) : d.wave,
    cutoff: clamp(s.cutoff, d.cutoff, 20, 20000),
    resonance: clamp(s.resonance, d.resonance, 0.1, 30),
    envAmount: clamp(s.envAmount, d.envAmount, 0, 1),
    attack: clamp(s.attack, d.attack, 0.001, 10),
    decay: clamp(s.decay, d.decay, 0.001, 10),
    sustain: clamp(s.sustain, d.sustain, 0, 1),
    release: clamp(s.release, d.release, 0.001, 10),
    detune: clamp(s.detune, d.detune, 0, 100),
    lfoRate: clamp(s.lfoRate, d.lfoRate, 0.02, 12),
    lfoDepth: clamp(s.lfoDepth, d.lfoDepth, 0, 1),
  };
}

export function cleanName(v: unknown, fallback: string): string {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
  return s || fallback;
}

/** An effect chain as stored in a preset: known effects only, settings in range. */
export function cleanChain(raw: unknown): { type: EffectType; params: Record<string, number> }[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e) => e && isEffectType(e.type)).slice(0, MAX_EFFECTS)
    .map((e) => ({ type: e.type as EffectType, params: sanitizeParams(e.type, createEffect(e.type, e.params ?? {}).params) }));
}

let counter = 0;
export function userPresetId(kind: 'synth' | 'violet' | 'chain'): string {
  return `my-${kind}-${Date.now().toString(36)}-${(counter++).toString(36)}`;
}

/** Read stored presets, dropping anything broken. */
export function parseUserPresets(json: string | null): UserPresets {
  const out: UserPresets = { synths: [], violets: [], chains: [] };
  if (!json) return out;
  let raw: { synths?: unknown; violets?: unknown; chains?: unknown };
  try { raw = JSON.parse(json); } catch { return out; }
  if (Array.isArray(raw?.synths)) {
    for (const s of raw.synths.slice(0, MAX_USER_PRESETS)) {
      if (!s || typeof s.id !== 'string') continue;
      out.synths.push({
        id: s.id, name: cleanName(s.name, 'My synth'),
        category: PRESET_CATEGORIES.includes(s.category) ? s.category : 'Lead',
        params: cleanSynth(s.params),
        ...(typeof s.reverb === 'number' ? { reverb: clamp(s.reverb, 0, 0, 1) } : {}),
      });
    }
  }
  if (Array.isArray(raw?.violets)) {
    for (const s of raw.violets.slice(0, MAX_USER_PRESETS)) {
      if (!s || typeof s.id !== 'string') continue;
      out.violets.push({
        id: s.id, name: cleanName(s.name, 'My sound'),
        category: PRESET_CATEGORIES.includes(s.category) ? s.category : 'Lead',
        params: cleanViolet(s.params),
        ...(typeof s.reverb === 'number' ? { reverb: clamp(s.reverb, 0, 0, 1) } : {}),
      });
    }
  }
  if (Array.isArray(raw?.chains)) {
    for (const c of raw.chains.slice(0, MAX_USER_PRESETS)) {
      if (!c || typeof c.id !== 'string') continue;
      const effects = cleanChain(c.effects);
      if (!effects.length) continue;
      out.chains.push({ id: c.id, name: cleanName(c.name, 'My chain'), category: CHAIN_CATEGORIES.includes(c.category) ? c.category : 'Character', effects });
    }
  }
  return out;
}

/** Add a preset, replacing one of the same kind with the same name (so saving again updates it). */
export function withSynth(all: UserPresets, preset: SynthPreset): UserPresets {
  const synths = all.synths.filter((s) => s.name.toLowerCase() !== preset.name.toLowerCase());
  return { ...all, synths: [...synths, preset].slice(-MAX_USER_PRESETS) };
}

export function withViolet(all: UserPresets, preset: VioletPreset): UserPresets {
  const violets = all.violets.filter((s) => s.name.toLowerCase() !== preset.name.toLowerCase());
  return { ...all, violets: [...violets, preset].slice(-MAX_USER_PRESETS) };
}

export function withChain(all: UserPresets, preset: FxPreset): UserPresets {
  const chains = all.chains.filter((s) => s.name.toLowerCase() !== preset.name.toLowerCase());
  return { ...all, chains: [...chains, preset].slice(-MAX_USER_PRESETS) };
}
