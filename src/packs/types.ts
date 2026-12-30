import type { SampledParams, SynthParams } from '../project/model';
import type { VioletParams } from '../project/violet';
import type { EffectType } from '../project/effects';

/**
 * Packs are collections of sounds and ideas: drum kits, synth presets and
 * beat sets. Built-in packs ship with Veyra; packs you build later will use
 * the same shapes, which is what the sidebar groups and searches.
 */

export type PresetCategory = 'Bass' | 'Lead' | 'Pad' | 'Pluck' | 'Keys' | 'Atmosphere';

export interface SynthPreset {
  id: string;
  name: string;
  category: PresetCategory;
  params: SynthParams;
  /** Reverb send to start with (atmospheric sounds want space). */
  reverb?: number;
}

/** A sound for Violet, the full synth. */
export interface VioletPreset {
  id: string;
  name: string;
  category: PresetCategory;
  params: VioletParams;
  reverb?: number;
}

/** A built-in sampled instrument with its shaping, e.g. "Soft Piano". */
export interface InstrumentPreset {
  id: string;
  name: string;
  category: 'Piano' | 'Guitar' | 'Bass' | '808' | 'Strings' | 'Brass & wind' | 'Mallets' | 'World';
  instrumentId: string;
  params: SampledParams;
  reverb?: number;
  /** Insert effects the preset comes with. */
  effects?: { type: EffectType; params?: Record<string, number> }[];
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

/** A note in a starter set: [MIDI pitch, start step, length in steps, velocity 1..127]. */
export type SetNote = [number, number, number, number?];

/** One instrument part of a starter set and the preset it is played with. */
export interface SetPart {
  sound: { synth: string } | { instrument: string };
  notes: SetNote[];
}

/**
 * A starter set: a ready-to-play idea (drums, chords, bass...) to start a
 * song from. Loading one adds its instruments as channels and a new pattern.
 */
export interface StarterSet {
  id: string;
  name: string;
  genre: string;
  description: string;
  tempo: number;
  key: { root: number; scale: 'major' | 'minor' };
  steps: number;
  swing: number;
  drums: Record<string, string>;
  parts: SetPart[];
}
