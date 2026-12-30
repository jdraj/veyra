import { findChannel, padOfKey, PAD_ENV_DEFAULT, defaultEq, type DrumChannel, type EqSettings, type PadEnvelope, type Project } from '../project/model';
import { createEffect, EFFECT_SPECS, MAX_EFFECTS, sanitizeParams, type Effect, type EffectType } from '../project/effects';
import { cleanVioletValue } from '../project/violet';
import type { FxPreset } from '../packs/effects';
import { history, toast, update } from './state';

/**
 * Shaping a sound: insert effects, the EQ and the envelope, for an
 * instrument channel or one drum sound. A "target" is what the Sound
 * shaper edits: a channel id, or `drums:<pad>` for one drum sound.
 */

/** The channel whose mixer strip (and effects) a target plays through. */
export function ownerChannelId(target: string): string {
  return padOfKey(target) !== null ? 'drums' : target;
}

function drumsOf(p: Project): DrumChannel | undefined {
  const d = p.channels.find((c) => c.kind === 'drums');
  return d?.kind === 'drums' ? d : undefined;
}

// ---------- insert effects ----------

/**
 * Effects belong to an "owner": an instrument channel id, `drums` for the
 * whole drum channel, or `drums:<pad>` for just one drum sound.
 */
export function effectsOf(p: Project, owner: string): Effect[] {
  const pad = padOfKey(owner);
  if (pad !== null) return drumsOf(p)?.pads[pad]?.effects ?? [];
  return findChannel(p, owner)?.effects ?? [];
}

/** A readable name for an effects owner. */
export function ownerName(p: Project, owner: string, soundName?: (soundId: string) => string | undefined): string {
  const pad = padOfKey(owner);
  if (pad !== null) {
    const pd = drumsOf(p)?.pads[pad];
    return (pd && soundName?.(pd.soundId)) ?? `Pad ${pad + 1}`;
  }
  return findChannel(p, owner)?.name ?? owner;
}

/** Change an owner's effect list in a project draft (no undo step of its own). */
export function editEffects(p: Project, owner: string, recipe: (fx: Effect[]) => Effect[] | void): void {
  const pad = padOfKey(owner);
  if (pad !== null) {
    const pd = drumsOf(p)?.pads[pad];
    if (!pd) return;
    const list = pd.effects ?? [];
    const out = recipe(list) ?? list;
    if (out.length) pd.effects = out; else delete pd.effects;
    return;
  }
  const c = findChannel(p, owner);
  if (c) c.effects = recipe(c.effects) ?? c.effects;
}

function withEffects(label: string, owner: string, recipe: (fx: Effect[]) => Effect[] | void, mergeKey?: string): void {
  update(label, (p) => editEffects(p, owner, recipe), mergeKey ? { mergeKey } : undefined);
}

function roomFor(owner: string, count: number): boolean {
  if (effectsOf(history.get(), owner).length + count > MAX_EFFECTS) {
    toast(`Up to ${MAX_EFFECTS} effects can go on one sound or channel.`, 'error');
    return false;
  }
  return true;
}

export function addEffect(owner: string, type: EffectType): void {
  if (!roomFor(owner, 1)) return;
  withEffects(`Add ${EFFECT_SPECS[type].name}`, owner, (fx) => [...fx, createEffect(type)]);
}

export function addFxPreset(owner: string, preset: FxPreset, soundName?: (soundId: string) => string | undefined): void {
  if (!roomFor(owner, preset.effects.length)) return;
  withEffects(`Add ${preset.name}`, owner, (fx) => [...fx, ...preset.effects.map((e) => createEffect(e.type, e.params))]);
  toast(`Added ${preset.name} to ${ownerName(history.get(), owner, soundName)}`);
}

export function removeEffect(owner: string, fxId: string): void {
  withEffects('Remove effect', owner, (fx) => fx.filter((e) => e.id !== fxId));
}

export function toggleEffect(owner: string, fxId: string): void {
  withEffects('Switch effect', owner, (fx) => { const e = fx.find((x) => x.id === fxId); if (e) e.on = !e.on; });
}

export function moveEffect(owner: string, fxId: string, by: -1 | 1): void {
  withEffects('Move effect', owner, (fx) => {
    const i = fx.findIndex((e) => e.id === fxId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= fx.length) return;
    [fx[i], fx[j]] = [fx[j], fx[i]];
  });
}

export function setEffectParam(owner: string, fxId: string, key: string, value: number, mergeKey?: string): void {
  withEffects('Change effect', owner, (fx) => {
    const e = fx.find((x) => x.id === fxId);
    if (e) e.params = sanitizeParams(e.type, { ...e.params, [key]: value });
  }, mergeKey);
}

export function clearEffects(owner: string): void {
  withEffects('Remove all effects', owner, () => []);
}

// ---------- EQ ----------

const EQ_LIMITS: Record<keyof EqSettings, [number, number]> = {
  low: [-12, 12], mid: [-12, 12], high: [-12, 12],
  lowFreq: [30, 500], midFreq: [200, 5000], highFreq: [2000, 16000], midQ: [0.3, 8],
};

export function clampEq(eq: EqSettings): EqSettings {
  const out = { ...eq };
  for (const k of Object.keys(EQ_LIMITS) as (keyof EqSettings)[]) {
    const [lo, hi] = EQ_LIMITS[k];
    out[k] = Math.min(hi, Math.max(lo, out[k]));
  }
  return out;
}

/** The EQ a target uses: a channel's EQ, or a drum sound's own. */
export function eqOf(p: Project, target: string): EqSettings {
  const pad = padOfKey(target);
  if (pad !== null) return drumsOf(p)?.pads[pad]?.eq ?? defaultEq();
  return findChannel(p, target)?.eq ?? defaultEq();
}

/** Change a target's EQ in a project draft. */
export function applyEq(p: Project, target: string, patch: Partial<EqSettings>): void {
  const pad = padOfKey(target);
  if (pad !== null) {
    const d = drumsOf(p);
    if (d?.pads[pad]) d.pads[pad].eq = clampEq({ ...(d.pads[pad].eq ?? defaultEq()), ...patch });
    return;
  }
  const c = findChannel(p, target);
  if (c) c.eq = clampEq({ ...c.eq, ...patch });
}

export function setEq(target: string, patch: Partial<EqSettings>, mergeKey?: string): void {
  update('Change EQ', (p) => applyEq(p, target, patch), mergeKey ? { mergeKey } : undefined);
}

export function resetEq(target: string): void {
  update('Reset EQ', (p) => {
    const pad = padOfKey(target);
    if (pad !== null) { const d = drumsOf(p); if (d?.pads[pad]) delete d.pads[pad].eq; return; }
    const c = findChannel(p, target);
    if (c) c.eq = defaultEq();
  });
}

// ---------- envelopes ----------

/** An envelope as the graph draws it. Drum sounds have no sustain; instruments have no hold. */
export interface Shape {
  kind: 'adsr' | 'pad';
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
  /** For drum sounds: whether the envelope is in use at all. */
  on: boolean;
  /** Drum sounds: tuning in semitones. */
  pitch: number;
}

export function shapeOf(p: Project, target: string): Shape | null {
  const pad = padOfKey(target);
  if (pad !== null) {
    const pd = drumsOf(p)?.pads[pad];
    if (!pd) return null;
    const env = pd.env ?? PAD_ENV_DEFAULT;
    return { kind: 'pad', attack: env.attack, hold: env.hold, decay: env.decay, sustain: 0, release: 0, on: !!pd.env, pitch: pd.pitch ?? 0 };
  }
  const c = findChannel(p, target);
  if (c?.kind === 'synth') return { kind: 'adsr', attack: c.synth.attack, hold: 0, decay: c.synth.decay, sustain: c.synth.sustain, release: c.synth.release, on: true, pitch: 0 };
  if (c?.kind === 'violet') return { kind: 'adsr', attack: c.violet.ampA, hold: 0, decay: c.violet.ampD, sustain: c.violet.ampS, release: c.violet.ampR, on: true, pitch: 0 };
  if (c?.kind === 'sampled') return { kind: 'adsr', attack: c.params.attack, hold: 0, decay: c.params.decay ?? 1, sustain: c.params.sustain ?? 1, release: c.params.release, on: true, pitch: 0 };
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Change a target's envelope (and a drum sound's tuning) in a project draft. */
export function applyShape(p: Project, target: string, patch: Partial<Shape>): void {
  {
    const pad = padOfKey(target);
    if (pad !== null) {
      const pd = drumsOf(p)?.pads[pad];
      if (!pd) return;
      if (patch.pitch !== undefined) {
        const v = Math.round(clamp(patch.pitch, -24, 24));
        if (v === 0) delete pd.pitch; else pd.pitch = v;
      }
      if (patch.on === false) { delete pd.env; return; }
      if (patch.on === true || patch.attack !== undefined || patch.hold !== undefined || patch.decay !== undefined) {
        const env: PadEnvelope = { ...(pd.env ?? PAD_ENV_DEFAULT) };
        if (patch.attack !== undefined) env.attack = clamp(patch.attack, 0, 0.5);
        if (patch.hold !== undefined) env.hold = clamp(patch.hold, 0, 4);
        if (patch.decay !== undefined) env.decay = clamp(patch.decay, 0.005, 4);
        pd.env = env;
      }
      return;
    }
    const c = findChannel(p, target);
    if (c?.kind === 'synth') {
      if (patch.attack !== undefined) c.synth.attack = clamp(patch.attack, 0.001, 10);
      if (patch.decay !== undefined) c.synth.decay = clamp(patch.decay, 0.001, 10);
      if (patch.sustain !== undefined) c.synth.sustain = clamp(patch.sustain, 0, 1);
      if (patch.release !== undefined) c.synth.release = clamp(patch.release, 0.001, 10);
    } else if (c?.kind === 'violet') {
      const v = c.violet;
      if (patch.attack !== undefined) v.ampA = cleanVioletValue('ampA', patch.attack);
      if (patch.decay !== undefined) v.ampD = cleanVioletValue('ampD', patch.decay);
      if (patch.sustain !== undefined) v.ampS = cleanVioletValue('ampS', patch.sustain);
      if (patch.release !== undefined) v.ampR = cleanVioletValue('ampR', patch.release);
    } else if (c?.kind === 'sampled') {
      if (patch.attack !== undefined) c.params.attack = clamp(patch.attack, 0.001, 5);
      if (patch.decay !== undefined) c.params.decay = clamp(patch.decay, 0.01, 10);
      if (patch.sustain !== undefined) c.params.sustain = clamp(patch.sustain, 0, 1);
      if (patch.release !== undefined) c.params.release = clamp(patch.release, 0.01, 8);
    }
  }
}

export function setShape(target: string, patch: Partial<Shape>, mergeKey?: string): void {
  update('Shape sound', (p) => applyShape(p, target, patch), mergeKey ? { mergeKey } : undefined);
}
