import { defaultComp, defaultEq, defaultSampled, defaultSynth, type InstrumentChannel, type Project, type SampledParams, type SynthParams } from './model';
import type { Effect } from './effects';
import { instrumentInfo } from '../engine/instruments/recorded';

/** A readable id that is unique in the project, like "piano" or "piano-2". */
export function channelId(p: Project, base: string): string {
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'channel';
  const taken = new Set(p.channels.map((c) => c.id));
  if (!taken.has(slug) && slug !== 'drums') return slug;
  for (let i = 2; ; i++) if (!taken.has(`${slug}-${i}`)) return `${slug}-${i}`;
}

export function uniqueName(p: Project, base: string): string {
  const taken = new Set(p.channels.map((c) => c.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

export type NewChannel =
  | { kind: 'synth'; name?: string; params?: SynthParams; presetName?: string; reverb?: number }
  | { kind: 'sampled'; instrumentId: string; name?: string; params?: SampledParams; presetName?: string; reverb?: number; effects?: Effect[] };

export const channelBaseName = (spec: NewChannel): string =>
  spec.name ?? spec.presetName ?? (spec.kind === 'synth' ? 'Synth' : instrumentInfo(spec.instrumentId).name);

/** Build a new instrument channel for a project (not added yet). */
export function createInstrumentChannel(p: Project, spec: NewChannel, id = channelId(p, channelBaseName(spec))): InstrumentChannel {
  const base = channelBaseName(spec);
  const common = {
    id, name: uniqueName(p, base), volume: 0.7, pan: 0, mute: false, solo: false,
    eq: defaultEq(), comp: defaultComp(), sends: { reverb: spec.reverb ?? 0.12, delay: 0 }, effects: spec.kind === 'sampled' ? spec.effects ?? [] : [],
  };
  return spec.kind === 'synth'
    ? { ...common, kind: 'synth', synth: { ...(spec.params ?? defaultSynth()) }, ...(spec.presetName ? { presetName: spec.presetName } : {}) }
    : { ...common, kind: 'sampled', instrumentId: spec.instrumentId, params: { ...(spec.params ?? defaultSampled()) }, ...(spec.presetName ? { presetName: spec.presetName } : {}) };
}

/**
 * Swap the sound of an instrument channel (a piano for an electric piano, a
 * synth patch for a guitar...) and keep everything else: its notes (same id),
 * mixer settings and effects. The name follows the new sound unless you had
 * renamed the channel yourself.
 */
export function swapChannelSound(p: Project, ch: InstrumentChannel, spec: NewChannel): InstrumentChannel {
  const fresh = createInstrumentChannel({ ...p, channels: p.channels.filter((c) => c.id !== ch.id) }, spec, ch.id);
  const oldDefault = ch.name === (ch.presetName ?? '') || ch.name === channelBaseName(ch.kind === 'synth' ? { kind: 'synth' } : { kind: 'sampled', instrumentId: ch.instrumentId });
  return {
    ...fresh,
    name: oldDefault ? fresh.name : ch.name,
    volume: ch.volume, pan: ch.pan, mute: ch.mute, solo: ch.solo, eq: ch.eq, comp: ch.comp,
    sends: { ...ch.sends, ...(spec.reverb !== undefined ? { reverb: spec.reverb } : {}) },
    effects: ch.effects.length ? ch.effects : fresh.effects,
  };
}
