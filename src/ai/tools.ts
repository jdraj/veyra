import type Anthropic from '@anthropic-ai/sdk';
import { cleanVioletValue, isVioletKey, VIOLET_KEYS, VIOLET_SPECS } from '../project/violet';
import { clampTempo } from '../engine/transport/timing';
import { DELAY_DIVISIONS, findChannel, padOfKey, type Project } from '../project/model';
import { createEffect, EFFECT_SPECS, EFFECT_TYPES, isEffectType, MAX_EFFECTS, sanitizeParams } from '../project/effects';
import { FX_PRESETS } from '../packs/effects';
import { applyEq, applyShape, editEffects, effectsOf } from '../ui/shaping';
import { describeProject, type SoundName } from './describe';
import { isScaleId, ROOT_NAMES, SCALES } from '../project/scales';
import { runWritingTool, WRITING_TOOL_NAMES, WritingError, writingTools } from './writing';
import { listenTools } from './listen';
import { tasteTools } from './taste';
import { runVocalTool, VocalError, VOCAL_TOOL_NAMES, vocalTools } from './vocals';
import { DesignError, DESIGN_TOOL_NAMES, designTools, runDesignTool } from './design';
import { myPresets } from '../ui/myPresets';
import { ARRANGE_TOOL_NAMES, ArrangeError, arrangeTools, runArrangeTool } from './arrange';

/**
 * The tools the AI assistant may use: the same controls a person has in
 * Veyra's mixer, Sound shaper and effects, plus the writing tools in
 * writing.ts (drum steps, notes, patterns, new instruments) and the arranging
 * tools in arrange.ts (timeline clips, sections, tracks), which it is told to
 * use only when asked to write or arrange music. Each tool changes a project draft and says what it did.
 */

type Tool = Anthropic.Beta.BetaTool;
const num = (description: string, minimum?: number, maximum?: number) => ({ type: 'number', description, ...(minimum !== undefined ? { minimum } : {}), ...(maximum !== undefined ? { maximum } : {}) });
const TARGET = { type: 'string', description: 'What to change: a channel target (e.g. "synth", "drums") or one drum sound ("drums:0" to "drums:15"), from the project summary.' };

function effectGuide(): string {
  return EFFECT_TYPES.map((t) => {
    const s = EFFECT_SPECS[t];
    const ps = s.params.map((p) => (p.choices ? `${p.key}: ${p.choices.map((c, i) => `${i}=${c}`).join(', ')}` : `${p.key} ${p.min}..${p.max}${p.unit === 'hz' ? ' Hz' : p.unit === 's' ? ' s' : ''}`));
    return `- ${t} (${s.name}): ${ps.join('; ')}`;
  }).join('\n');
}

export function aiTools(): Tool[] {
  const settings = { type: 'object', description: 'Effect settings by key (numbers). Leave out any you do not want to change.', additionalProperties: { type: 'number' } };
  return [
    {
      name: 'set_eq',
      description: 'Change the 3-band EQ of a channel or of one drum sound. Gains are dB (-12..12). Leave out anything you do not change.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: {
          target: TARGET,
          low_db: num('Low shelf gain', -12, 12), low_hz: num('Low shelf frequency', 30, 500),
          mid_db: num('Mid bell gain', -12, 12), mid_hz: num('Mid bell frequency', 200, 5000), mid_q: num('Mid bell width: higher is narrower', 0.3, 8),
          high_db: num('High shelf gain', -12, 12), high_hz: num('High shelf frequency', 2000, 16000),
        },
      },
    },
    {
      name: 'set_envelope',
      description: 'Shape how a sound starts and fades. Instruments use attack, decay, sustain (0..1) and release. Drum sounds use attack, hold and decay (no sustain or release), and "enabled" turns their envelope on or off (off = the sample plays as recorded). Times in seconds.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: {
          target: TARGET,
          attack_s: num('Attack', 0, 10), hold_s: num('Hold (drum sounds only)', 0, 4), decay_s: num('Decay', 0.005, 10),
          sustain: num('Sustain level (instruments only)', 0, 1), release_s: num('Release (instruments only)', 0.001, 10),
          enabled: { type: 'boolean', description: 'Drum sounds only: use the envelope at all' },
        },
      },
    },
    {
      name: 'set_tuning',
      description: 'Tune one drum sound up or down in semitones (-24..24). Higher is also shorter.',
      input_schema: { type: 'object', additionalProperties: false, required: ['target', 'semitones'], properties: { target: TARGET, semitones: num('Semitones', -24, 24) } },
    },
    {
      name: 'add_effect',
      description: `Add an insert effect at the end of a channel's or drum sound's chain (at most ${MAX_EFFECTS}). Types and settings:\n${effectGuide()}\nmix is 0..1 (dry to wet). Choice settings take the number before "=".`,
      input_schema: { type: 'object', additionalProperties: false, required: ['target', 'type'], properties: { target: TARGET, type: { type: 'string', enum: [...EFFECT_TYPES] }, settings } },
    },
    {
      name: 'add_effect_preset',
      description: `Add a ready-made chain from Veyra's effects pack or the user's own saved chains: ${[...FX_PRESETS, ...myPresets().chains].map((x) => `${x.id} (${x.name}, ${x.category})`).join('; ')}.`,
      input_schema: { type: 'object', additionalProperties: false, required: ['target', 'preset'], properties: { target: TARGET, preset: { type: 'string', enum: [...FX_PRESETS, ...myPresets().chains].map((x) => x.id) } } },
    },
    {
      name: 'change_effect',
      description: 'Change the settings of an effect already on a channel or drum sound, or switch it on or off. Use the effect id from the project summary.',
      input_schema: { type: 'object', additionalProperties: false, required: ['target', 'effect_id'], properties: { target: TARGET, effect_id: { type: 'string' }, settings, enabled: { type: 'boolean' } } },
    },
    {
      name: 'remove_effect',
      description: 'Remove one effect from a channel or drum sound.',
      input_schema: { type: 'object', additionalProperties: false, required: ['target', 'effect_id'], properties: { target: TARGET, effect_id: { type: 'string' } } },
    },
    {
      name: 'set_mixer',
      description: 'Mixer settings of a channel: volume in dB (-40..+3.8, 0 = unchanged level), pan (-1 left..1 right), mute, sends to the shared reverb and delay (0..1), and the compressor. For one drum sound only "level" (0..1) applies. Target "master" sets the master fader (volume_db) and the master limiter.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: {
          target: TARGET,
          volume_db: num('Fader in dB', -40, 3.8), pan: num('Pan', -1, 1), mute: { type: 'boolean' },
          reverb_send: num('Reverb send', 0, 1), delay_send: num('Delay send', 0, 1),
          compressor_on: { type: 'boolean' }, compressor_threshold_db: num('Threshold', -40, 0), compressor_ratio: num('Ratio', 1, 20),
          level: num('Drum sound level', 0, 1),
          limiter: { type: 'boolean', description: 'Master limiter on/off (target "master" only)' },
        },
      },
    },
    {
      name: 'set_instrument_tone',
      description: 'Tone of an instrument channel. Synths: wave, cutoff_hz (filter, 40..18000), resonance (0.3..20), filter_env (0..1, how far the filter opens on each note), detune_cents (0..50), wobble_rate_hz (0.05..10) and wobble_depth (0..1). Sampled instruments (piano, guitar...): tone_hz (brightness, 300..20000). Violet channels: `violet`, an object with any of these settings: ' + VIOLET_KEYS.map((k) => { const s = VIOLET_SPECS[k]; return `${k} ${s.choices ? s.choices.map((c, i) => `${i}=${c}`).join('|') : `${s.min}..${s.max}`} (${s.hint})`; }).join('; '),
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: {
          target: TARGET, wave: { type: 'string', enum: ['sawtooth', 'square', 'triangle', 'sine'] },
          cutoff_hz: num('Filter cutoff', 40, 18000), resonance: num('Filter resonance', 0.3, 20), filter_env: num('Filter envelope amount', 0, 1),
          detune_cents: num('Detune', 0, 50), wobble_rate_hz: num('Filter wobble rate', 0.05, 10), wobble_depth: num('Filter wobble depth', 0, 1),
          tone_hz: num('Sampled instrument brightness', 300, 20000),
          violet: { type: 'object', description: 'Violet settings by name', additionalProperties: { type: 'number' } },
        },
      },
    },
    {
      name: 'set_song',
      description: 'Song-wide settings: tempo (BPM), the key (root and scale, used by the piano roll), master volume in dB, the master limiter, and the shared reverb and delay every channel can send to.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          tempo_bpm: num('Tempo', 20, 300),
          key_root: { type: 'string', enum: ROOT_NAMES }, scale: { type: 'string', enum: SCALES.map((x) => x.id) },
          master_volume_db: num('Master volume', -40, 3.8), limiter: { type: 'boolean' },
          reverb_decay_s: num('Shared reverb length', 0.3, 6),
          delay_division: { type: 'string', enum: [...DELAY_DIVISIONS] }, delay_feedback: num('Shared delay repeats', 0, 0.9), delay_tone_hz: num('Shared delay tone', 500, 12000),
        },
      },
    },
    ...writingTools(),
    ...arrangeTools(),
    ...designTools(),
    ...listenTools(),
    ...vocalTools(),
    ...tasteTools(),
  ];
}

export interface ToolOutcome {
  /** What goes back to the model. */
  text: string;
  isError: boolean;
  /** A short line for the person, when something changed. */
  change?: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const dbToFader = (d: number) => 0.8 * Math.pow(10, clamp(d, -60, 3.8) / 40);

class ToolError extends Error {}

function targetKind(p: Project, target: unknown): 'pad' | 'drums' | 'synth' | 'sampled' | 'violet' | 'audio' {
  if (typeof target !== 'string') throw new ToolError('target is missing');
  const pad = padOfKey(target);
  if (pad !== null) {
    if (pad < 0 || pad > 15) throw new ToolError(`No drum sound ${target}`);
    return 'pad';
  }
  const c = findChannel(p, target);
  if (!c) throw new ToolError(`No channel "${target}". Use a target from the project summary.`);
  return c.kind;
}

function settingsOf(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') for (const [k, n] of Object.entries(v)) if (isNum(n)) out[k] = n;
  return out;
}

/** Run one tool on a project draft. Errors go back to the model to correct. */
export function runTool(p: Project, name: string, raw: unknown, soundName: SoundName, nameOf: (target: string) => string): ToolOutcome {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  try {
    const t = input.target as string;
    switch (name) {
      case 'set_eq': {
        targetKind(p, t);
        const map: [string, keyof import('../project/model').EqSettings][] = [['low_db', 'low'], ['low_hz', 'lowFreq'], ['mid_db', 'mid'], ['mid_hz', 'midFreq'], ['mid_q', 'midQ'], ['high_db', 'high'], ['high_hz', 'highFreq']];
        const patch: Record<string, number> = {};
        for (const [k, key] of map) if (isNum(input[k])) patch[key] = input[k] as number;
        if (!Object.keys(patch).length) throw new ToolError('Nothing to change.');
        applyEq(p, t, patch);
        return done(p, t, `EQ on ${nameOf(t)}`, soundName);
      }
      case 'set_envelope': {
        const kind = targetKind(p, t);
        if (kind === 'drums') throw new ToolError('The whole drum channel has no envelope; shape one drum sound ("drums:N") instead.');
        if (kind === 'audio') throw new ToolError('An audio channel has no envelope; use EQ, effects or the mixer.');
        const patch: Record<string, number | boolean> = {};
        if (isNum(input.attack_s)) patch.attack = input.attack_s;
        if (isNum(input.decay_s)) patch.decay = input.decay_s;
        if (kind === 'pad') {
          if (isNum(input.hold_s)) patch.hold = input.hold_s;
          if (typeof input.enabled === 'boolean') patch.on = input.enabled;
        } else {
          if (isNum(input.sustain)) patch.sustain = input.sustain;
          if (isNum(input.release_s)) patch.release = input.release_s;
        }
        if (!Object.keys(patch).length) throw new ToolError('Nothing to change for this kind of sound.');
        applyShape(p, t, patch);
        return done(p, t, `envelope of ${nameOf(t)}`, soundName);
      }
      case 'set_tuning': {
        if (targetKind(p, t) !== 'pad') throw new ToolError('Tuning is for one drum sound ("drums:N").');
        if (!isNum(input.semitones)) throw new ToolError('semitones is missing');
        applyShape(p, t, { pitch: input.semitones });
        return done(p, t, `tuning of ${nameOf(t)}`, soundName);
      }
      case 'add_effect': {
        targetKind(p, t);
        if (!isEffectType(input.type)) throw new ToolError('Unknown effect type.');
        if (effectsOf(p, t).length >= MAX_EFFECTS) throw new ToolError(`${nameOf(t)} already has ${MAX_EFFECTS} effects.`);
        const e = createEffect(input.type, settingsOf(input.settings));
        editEffects(p, t, (fx) => [...fx, e]);
        return done(p, t, `added ${EFFECT_SPECS[input.type].name} to ${nameOf(t)}`, soundName);
      }
      case 'add_effect_preset': {
        targetKind(p, t);
        const preset = [...FX_PRESETS, ...myPresets().chains].find((x) => x.id === input.preset);
        if (!preset) throw new ToolError('Unknown preset.');
        if (effectsOf(p, t).length + preset.effects.length > MAX_EFFECTS) throw new ToolError(`No room: at most ${MAX_EFFECTS} effects.`);
        editEffects(p, t, (fx) => [...fx, ...preset.effects.map((e) => createEffect(e.type, e.params))]);
        return done(p, t, `added ${preset.name} to ${nameOf(t)}`, soundName);
      }
      case 'change_effect': {
        targetKind(p, t);
        const fx = effectsOf(p, t).find((e) => e.id === input.effect_id);
        if (!fx) throw new ToolError(`No effect ${String(input.effect_id)} on ${t}.`);
        editEffects(p, t, (list) => {
          const e = list.find((x) => x.id === input.effect_id)!;
          e.params = sanitizeParams(e.type, { ...e.params, ...settingsOf(input.settings) });
          if (typeof input.enabled === 'boolean') e.on = input.enabled;
        });
        return done(p, t, `${EFFECT_SPECS[fx.type].name} on ${nameOf(t)}`, soundName);
      }
      case 'remove_effect': {
        targetKind(p, t);
        const fx = effectsOf(p, t).find((e) => e.id === input.effect_id);
        if (!fx) throw new ToolError(`No effect ${String(input.effect_id)} on ${t}.`);
        editEffects(p, t, (list) => list.filter((e) => e.id !== input.effect_id));
        return done(p, t, `removed ${EFFECT_SPECS[fx.type].name} from ${nameOf(t)}`, soundName);
      }
      case 'set_mixer': {
        if (t === 'master') {
          if (!isNum(input.volume_db) && typeof input.limiter !== 'boolean') throw new ToolError('For the master only volume_db and limiter can be set.');
          if (isNum(input.volume_db)) p.master.volume = dbToFader(input.volume_db);
          if (typeof input.limiter === 'boolean') p.master.limiter = input.limiter;
          return { text: JSON.stringify({ ok: true, now: (describeProject(p, soundName) as { master: unknown }).master }), isError: false, change: 'master level' };
        }
        const kind = targetKind(p, t);
        if (kind === 'pad') {
          if (!isNum(input.level)) throw new ToolError('For one drum sound only "level" can be set; use the drum channel ("drums") for its mixer strip.');
          const d = p.channels.find((c) => c.kind === 'drums');
          if (d?.kind === 'drums') d.pads[padOfKey(t)!].gain = clamp(input.level, 0, 1);
          return done(p, t, `level of ${nameOf(t)}`, soundName);
        }
        const c = findChannel(p, t)!;
        if (isNum(input.volume_db)) c.volume = dbToFader(input.volume_db);
        if (isNum(input.pan)) c.pan = clamp(input.pan, -1, 1);
        if (typeof input.mute === 'boolean') c.mute = input.mute;
        if (isNum(input.reverb_send)) c.sends.reverb = clamp(input.reverb_send, 0, 1);
        if (isNum(input.delay_send)) c.sends.delay = clamp(input.delay_send, 0, 1);
        if (typeof input.compressor_on === 'boolean') c.comp.on = input.compressor_on;
        if (isNum(input.compressor_threshold_db)) c.comp.threshold = clamp(input.compressor_threshold_db, -40, 0);
        if (isNum(input.compressor_ratio)) c.comp.ratio = clamp(input.compressor_ratio, 1, 20);
        return done(p, t, `mixer of ${nameOf(t)}`, soundName);
      }
      case 'set_instrument_tone': {
        const kind = targetKind(p, t);
        const c = findChannel(p, t);
        if (c?.kind === 'synth') {
          const s = c.synth;
          if (typeof input.wave === 'string' && ['sawtooth', 'square', 'triangle', 'sine'].includes(input.wave)) s.wave = input.wave as typeof s.wave;
          if (isNum(input.cutoff_hz)) s.cutoff = clamp(input.cutoff_hz, 40, 18000);
          if (isNum(input.resonance)) s.resonance = clamp(input.resonance, 0.3, 20);
          if (isNum(input.filter_env)) s.envAmount = clamp(input.filter_env, 0, 1);
          if (isNum(input.detune_cents)) s.detune = clamp(input.detune_cents, 0, 50);
          if (isNum(input.wobble_rate_hz)) s.lfoRate = clamp(input.wobble_rate_hz, 0.05, 10);
          if (isNum(input.wobble_depth)) s.lfoDepth = clamp(input.wobble_depth, 0, 1);
        } else if (c?.kind === 'violet') {
          const set = Object.entries(settingsOf(input.violet)).filter(([k]) => isVioletKey(k));
          if (!set.length) throw new ToolError('A Violet channel takes its settings in `violet`, e.g. {"cutoff": 900}.');
          for (const [k, v] of set) if (isVioletKey(k)) c.violet[k] = cleanVioletValue(k, v);
        } else if (c?.kind === 'sampled') {
          if (!isNum(input.tone_hz)) throw new ToolError('Sampled instruments only have tone_hz.');
          c.params.tone = clamp(input.tone_hz, 300, 20000);
        } else {
          throw new ToolError(`${kind === 'pad' ? 'A drum sound' : kind === 'audio' ? 'An audio channel' : 'The drum channel'} has no instrument tone; use set_eq or effects.`);
        }
        return done(p, t, `tone of ${nameOf(t)}`, soundName);
      }
      case 'set_song': {
        const parts: string[] = [];
        if (isNum(input.tempo_bpm)) { p.tempo = clampTempo(Math.round(input.tempo_bpm * 10) / 10); parts.push(`tempo ${p.tempo} BPM`); }
        if (typeof input.key_root === 'string' && ROOT_NAMES.includes(input.key_root)) { p.key.root = ROOT_NAMES.indexOf(input.key_root); parts.push('key'); }
        if (isScaleId(input.scale)) { p.key.scale = input.scale; parts.push('key'); }
        if (isNum(input.master_volume_db)) { p.master.volume = dbToFader(input.master_volume_db); parts.push('master volume'); }
        if (typeof input.limiter === 'boolean') { p.master.limiter = input.limiter; parts.push(`limiter ${input.limiter ? 'on' : 'off'}`); }
        if (isNum(input.reverb_decay_s)) { p.fx.reverb.decay = clamp(input.reverb_decay_s, 0.3, 6); parts.push('shared reverb'); }
        if (typeof input.delay_division === 'string' && (DELAY_DIVISIONS as readonly string[]).includes(input.delay_division)) { p.fx.delay.division = input.delay_division as typeof p.fx.delay.division; parts.push('shared delay'); }
        if (isNum(input.delay_feedback)) { p.fx.delay.feedback = clamp(input.delay_feedback, 0, 0.9); parts.push('shared delay'); }
        if (isNum(input.delay_tone_hz)) { p.fx.delay.tone = clamp(input.delay_tone_hz, 500, 12000); parts.push('shared delay'); }
        if (!parts.length) throw new ToolError('Nothing to change.');
        const s = describeProject(p, soundName) as Record<string, unknown>;
        return { text: JSON.stringify({ ok: true, tempo_bpm: s.tempo_bpm, key: s.key, master: s.master, shared_effects: s.shared_effects }), isError: false, change: [...new Set(parts)].join(', ') };
      }
      default:
        if (ARRANGE_TOOL_NAMES.has(name)) {
          const { text, change } = runArrangeTool(p, name, input);
          return { text, isError: false, change };
        }
        if (DESIGN_TOOL_NAMES.has(name)) {
          const { text, change } = runDesignTool(p, name, input, nameOf);
          return { text, isError: false, change };
        }
        if (VOCAL_TOOL_NAMES.has(name)) {
          const { text, change } = runVocalTool(p, name, input, nameOf);
          return { text, isError: false, change };
        }
        if (WRITING_TOOL_NAMES.has(name)) {
          const { text, change } = runWritingTool(p, name, input, nameOf);
          return { text, isError: false, change };
        }
        throw new ToolError(`Unknown tool ${name}.`);
    }
  } catch (e) {
    if (e instanceof ToolError || e instanceof WritingError || e instanceof ArrangeError || e instanceof DesignError || e instanceof VocalError) return { text: e.message, isError: true };
    throw e;
  }
}

/** The changed target's new settings, so the model can check what happened. */
function done(p: Project, target: string, change: string, soundName: SoundName): ToolOutcome {
  const s = describeProject(p, soundName) as { channels: { target: string; drum_sounds?: { target: string }[] }[] };
  let now: unknown;
  for (const c of s.channels) {
    if (c.target === target) now = c.drum_sounds ? { ...c, drum_sounds: undefined } : c;
    const d = c.drum_sounds?.find((x) => x.target === target);
    if (d) now = d;
  }
  return { text: JSON.stringify({ ok: true, now }), isError: false, change };
}
