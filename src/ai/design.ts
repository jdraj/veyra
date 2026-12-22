import type Anthropic from '@anthropic-ai/sdk';
import { findChannel, MAX_CHANNELS, padOfKey, type Project, type SynthChannel } from '../project/model';
import { createEffect, EFFECT_TYPES, MAX_EFFECTS } from '../project/effects';
import { createInstrumentChannel } from '../project/newChannel';
import { ATMOSPHERE_SYNTHS, STARTER_SYNTHS } from '../packs/builtin';
import { CHAIN_CATEGORIES, cleanChain, cleanName, cleanSynth, PRESET_CATEGORIES, userPresetId } from '../packs/userPresets';
import type { SynthPreset } from '../packs/types';
import { editEffects, effectsOf } from '../ui/shaping';
import { myPresets, saveMyChain, saveMySynth } from '../ui/myPresets';

/**
 * The assistant's sound design tools (roadmap stage 5): build a synth patch
 * from a description (on a channel or as a new one), set a whole effect chain
 * at once, and save patches and chains as the user's own presets ("My
 * presets" in the browser). Works on today's synth; the synth designer will
 * add more controls later.
 */

type Tool = Anthropic.Beta.BetaTool;

export const DESIGN_TOOL_NAMES = new Set(['design_synth', 'set_effect_chain', 'save_preset']);

export class DesignError extends Error {}

const num = (description: string, minimum: number, maximum: number) => ({ type: 'number', description, minimum, maximum });

function allSynthPresets(): SynthPreset[] {
  return [...STARTER_SYNTHS.presets, ...ATMOSPHERE_SYNTHS.presets, ...myPresets().synths];
}

const CHAIN_SCHEMA = {
  type: 'array', maxItems: MAX_EFFECTS,
  description: 'Effects in order, each { type, settings } with the same types and settings as add_effect.',
  items: {
    type: 'object', additionalProperties: false, required: ['type'],
    properties: { type: { type: 'string', enum: [...EFFECT_TYPES] }, settings: { type: 'object', additionalProperties: { type: 'number' } } },
  },
};

export function designTools(): Tool[] {
  const presets = allSynthPresets();
  return [
    {
      name: 'design_synth',
      description: `Design a synth sound from a description ("warm 80s pluck", "dark wobbly bass"): sets every synth setting at once, and optionally its effect chain. Works on a synth channel (target), or makes a new synth channel (new_channel true, with a name) ready for notes. Optionally start from a preset (${presets.map((p) => p.name).join(', ')}) and change only what differs. Today's synth: two detuned oscillators of one wave, a resonant low-pass filter with its own envelope amount, an amp envelope, and a slow filter wobble (LFO). A pluck is short decay with sustain near 0; a pad is slow attack and long release; a bass sits on sawtooth or square with a lowish cutoff.`,
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          target: { type: 'string', description: 'A synth channel target from the project summary' },
          new_channel: { type: 'boolean', description: 'Make a new synth channel instead' },
          name: { type: 'string', description: 'Name for the sound (and the new channel)' },
          start_from: { type: 'string', description: 'A preset name to start from' },
          wave: { type: 'string', enum: ['sawtooth', 'square', 'triangle', 'sine'] },
          cutoff_hz: num('Filter cutoff', 40, 18000), resonance: num('Filter resonance', 0.3, 20), filter_env: num('How far the filter opens on each note', 0, 1),
          attack_s: num('Attack', 0.001, 4), decay_s: num('Decay', 0.01, 6), sustain: num('Sustain level', 0, 1), release_s: num('Release', 0.01, 8),
          detune_cents: num('Detune between the two oscillators (thickness)', 0, 50),
          wobble_rate_hz: num('Filter wobble rate', 0.05, 10), wobble_depth: num('Filter wobble depth (0 = none)', 0, 1),
          reverb_send: num('Send to the shared reverb', 0, 1),
          effects: CHAIN_SCHEMA,
        },
      },
    },
    {
      name: 'set_effect_chain',
      description: `Set a channel's or drum sound's whole insert effect chain in one go (replacing what is there, or adding after it with replace false). Use it to build chains like "lo-fi" (lofi + filter + a small reverb) or "dreamy" (chorus + delay + big reverb). At most ${MAX_EFFECTS} effects.`,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target', 'effects'],
        properties: { target: { type: 'string', description: 'A channel target or one drum sound ("drums:N")' }, effects: CHAIN_SCHEMA, replace: { type: 'boolean' } },
      },
    },
    {
      name: 'save_preset',
      description: `Save a sound as the user's own preset, shown in the browser under My presets in every project. kind "synth" saves a synth channel's patch (and its reverb send). kind "chain" saves an effect chain: a target's current effects, or the effects given. Saving again with the same name updates it. Save only when the user asks to save or keep a sound as a preset. Synth categories: ${PRESET_CATEGORIES.join(', ')}. Chain categories: ${CHAIN_CATEGORIES.join(', ')}.`,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['kind', 'name'],
        properties: {
          kind: { type: 'string', enum: ['synth', 'chain'] },
          name: { type: 'string' },
          category: { type: 'string', enum: [...new Set([...PRESET_CATEGORIES, ...CHAIN_CATEGORIES])] },
          target: { type: 'string', description: 'The channel (or drum sound, for a chain) to save from' },
          effects: CHAIN_SCHEMA,
        },
      },
    },
  ];
}

export interface DesignOutcome { text: string; change: string }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function chainFrom(raw: unknown) {
  const list = cleanChain(Array.isArray(raw) ? raw.map((e) => ({ type: e?.type, params: e?.settings ?? {} })) : []);
  if (Array.isArray(raw) && raw.length && !list.length) throw new DesignError('None of those effects are known types.');
  return list;
}

function synthOf(p: Project, target: unknown): SynthChannel {
  if (typeof target !== 'string') throw new DesignError('target is missing');
  const c = findChannel(p, target);
  if (!c) throw new DesignError(`No channel "${target}".`);
  if (c.kind !== 'synth') throw new DesignError(`${c.name} is not a synth; synth patches need a synth channel (or new_channel true).`);
  return c;
}

export function runDesignTool(p: Project, name: string, input: Record<string, unknown>, nameOf: (t: string) => string): DesignOutcome {
  switch (name) {
    case 'design_synth': {
      const base = typeof input.start_from === 'string' ? allSynthPresets().find((x) => x.name.toLowerCase() === (input.start_from as string).toLowerCase()) : undefined;
      if (typeof input.start_from === 'string' && !base) throw new DesignError(`No preset "${input.start_from}".`);
      let ch: SynthChannel;
      const made = input.new_channel === true || input.target === undefined;
      if (made) {
        if (p.channels.length >= MAX_CHANNELS) throw new DesignError(`The project already has ${MAX_CHANNELS} channels.`);
        const created = createInstrumentChannel(p, { kind: 'synth', name: cleanName(input.name, base?.name ?? 'Synth'), params: base?.params, reverb: base?.reverb });
        if (created.kind !== 'synth') throw new DesignError('Could not make a synth channel.');
        p.channels.push(created);
        ch = created;
      } else {
        ch = synthOf(p, input.target);
        if (base) { ch.synth = { ...base.params }; if (base.reverb !== undefined) ch.sends.reverb = base.reverb; }
      }
      const s = ch.synth;
      const raw: Record<string, unknown> = { ...s };
      if (typeof input.wave === 'string') raw.wave = input.wave;
      const map: [string, keyof typeof s][] = [['cutoff_hz', 'cutoff'], ['resonance', 'resonance'], ['filter_env', 'envAmount'], ['attack_s', 'attack'], ['decay_s', 'decay'], ['sustain', 'sustain'], ['release_s', 'release'], ['detune_cents', 'detune'], ['wobble_rate_hz', 'lfoRate'], ['wobble_depth', 'lfoDepth']];
      for (const [k, key] of map) if (isNum(input[k])) raw[key] = input[k];
      ch.synth = cleanSynth(raw);
      if (isNum(input.reverb_send)) ch.sends.reverb = Math.min(1, Math.max(0, input.reverb_send));
      if (typeof input.name === 'string' && !made) ch.presetName = cleanName(input.name, ch.presetName ?? ch.name);
      if (made) ch.presetName = ch.name;
      if (input.effects !== undefined) ch.effects = chainFrom(input.effects).map((e) => createEffect(e.type, e.params));
      return {
        text: JSON.stringify({ ok: true, target: ch.id, name: ch.name, synth: ch.synth, reverb_send: ch.sends.reverb, effects: ch.effects.map((e) => e.type) }),
        change: made ? `new synth ${ch.name}` : `designed ${ch.name}'s sound`,
      };
    }
    case 'set_effect_chain': {
      const t = input.target;
      if (typeof t !== 'string') throw new DesignError('target is missing');
      if (padOfKey(t) === null && !findChannel(p, t)) throw new DesignError(`No channel "${t}".`);
      const list = chainFrom(input.effects);
      const keep = input.replace === false ? effectsOf(p, t) : [];
      if (keep.length + list.length > MAX_EFFECTS) throw new DesignError(`No room: at most ${MAX_EFFECTS} effects.`);
      editEffects(p, t, () => [...keep, ...list.map((e) => createEffect(e.type, e.params))]);
      return { text: JSON.stringify({ ok: true, effects: effectsOf(p, t).map((e) => ({ id: e.id, type: e.type, settings: e.params })) }), change: `effect chain on ${nameOf(t)}` };
    }
    case 'save_preset': {
      const label = cleanName(input.name, '');
      if (!label) throw new DesignError('name is missing');
      if (input.kind === 'synth') {
        const ch = synthOf(p, input.target);
        const category = PRESET_CATEGORIES.includes(input.category as never) ? input.category as SynthPreset['category'] : 'Lead';
        saveMySynth({ id: userPresetId('synth'), name: label, category, params: { ...ch.synth }, reverb: ch.sends.reverb });
        ch.presetName = label;
        return { text: JSON.stringify({ ok: true, saved: label, where: 'My presets > Synths' }), change: `saved preset ${label}` };
      }
      if (input.kind === 'chain') {
        let list;
        if (input.effects !== undefined) list = chainFrom(input.effects);
        else if (typeof input.target === 'string') list = cleanChain(effectsOf(p, input.target).map((e) => ({ type: e.type, params: e.params })));
        else throw new DesignError('Give a target or the effects to save.');
        if (!list.length) throw new DesignError('There are no effects to save.');
        const category = CHAIN_CATEGORIES.includes(input.category as never) ? input.category as (typeof CHAIN_CATEGORIES)[number] : 'Character';
        saveMyChain({ id: userPresetId('chain'), name: label, category, effects: list });
        return { text: JSON.stringify({ ok: true, saved: label, where: 'My presets > Effect chains' }), change: `saved chain ${label}` };
      }
      throw new DesignError('kind must be "synth" or "chain".');
    }
  }
  throw new DesignError(`Unknown tool ${name}`);
}
