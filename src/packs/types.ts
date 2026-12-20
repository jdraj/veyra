import type { SynthParams } from '../project/model';

/**
 * Packs are collections of sounds and ideas: drum kits, synth presets and
 * beat sets. Built-in packs ship with Veyra; packs you build later will use
 * the same shapes, which is what the sidebar groups and searches.
 */

export type PresetCategory = 'Bass' | 'Lead' | 'Pad' | 'Pluck' | 'Keys';

export interface SynthPreset {
  id: string;
  name: string;
  category: PresetCategory;
  params: SynthParams;
}

/**
 * A ready-made drum pattern. Each row is a string with one character per
 * 16th step: "x" hit, "X" accent, "o" ghost (soft), "-" rest. Rows are keyed
 * by sound id so a beat set works with any kit that has those sounds.
 */
export interface BeatSet {
  id: string;
  name: string;
  genre: string;
  tempo: number;
  swing: number;
  steps: number;
  rows: Record<string, string>;
}

export interface SynthPresetPack { id: string; name: string; kind: 'synth-presets'; presets: SynthPreset[] }
export interface BeatSetPack { id: string; name: string; kind: 'beat-sets'; beats: BeatSet[] }
export type Pack = SynthPresetPack | BeatSetPack;

export const STEP_CHARS: Record<string, number> = { x: 100, X: 127, o: 55, '-': 0 };
