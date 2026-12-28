import { useSyncExternalStore } from 'react';
import { parseUserPresets, withChain, withSynth, withViolet, type UserPresets } from '../packs/userPresets';
import type { SynthPreset, VioletPreset } from '../packs/types';
import type { FxPreset } from '../packs/effects';

/** Your own presets, kept on this PC (localStorage) for every project. See packs/userPresets.ts. */

const KEY = 'veyra.myPresets.v1';
let presets: UserPresets = load();
const listeners = new Set<() => void>();

function load(): UserPresets {
  try { return parseUserPresets(localStorage.getItem(KEY)); } catch { return { synths: [], violets: [], chains: [] }; }
}

function store(next: UserPresets): void {
  presets = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or blocked: kept for this session */ }
  listeners.forEach((fn) => fn());
}

export function myPresets(): UserPresets { return presets; }

export function useMyPresets(): UserPresets {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => presets);
}

export function saveMySynth(p: SynthPreset): void { store(withSynth(presets, p)); }
export function saveMyViolet(p: VioletPreset): void { store(withViolet(presets, p)); }
export function saveMyChain(p: FxPreset): void { store(withChain(presets, p)); }
export function removeMyPreset(id: string): void {
  store({ synths: presets.synths.filter((s) => s.id !== id), violets: presets.violets.filter((s) => s.id !== id), chains: presets.chains.filter((c) => c.id !== id) });
}
