import { findChannel, padOfKey, PAD_ENV_DEFAULT, defaultEq, type Channel, type DrumChannel, type EqSettings, type PadEnvelope, type Project } from '../project/model';
import { createEffect, EFFECT_SPECS, MAX_EFFECTS, sanitizeParams, type EffectType } from '../project/effects';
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

function withChannel(label: string, channelId: string, recipe: (c: Channel) => void, mergeKey?: string): void {
  update(label, (p) => {
    const c = findChannel(p, channelId);
    if (c) recipe(c);
  }, mergeKey ? { mergeKey } : undefined);
}

function roomFor(channelId: string, count: number): boolean {
  const c = findChannel(history.get(), channelId);
  if (!c) return false;
  if (c.effects.length + count > MAX_EFFECTS) {
    toast(`A channel can hold up to ${MAX_EFFECTS} effects.`, 'error');
    return false;
  }
  return true;
}

export function addEffect(channelId: string, type: EffectType): void {
  if (!roomFor(channelId, 1)) return;
  withChannel(`Add ${EFFECT_SPECS[type].name}`, channelId, (c) => { c.effects.push(createEffect(type)); });
}

export function addFxPreset(channelId: string, preset: FxPreset): void {
  if (!roomFor(channelId, preset.effects.length)) return;
  const c = findChannel(history.get(), channelId);
  withChannel(`Add ${preset.name}`, channelId, (ch) => {
    for (const e of preset.effects) ch.effects.push(createEffect(e.type, e.params));
  });
  toast(`Added ${preset.name} to ${c?.name ?? 'the channel'}`);
}

export function removeEffect(channelId: string, fxId: string): void {
  withChannel('Remove effect', channelId, (c) => { c.effects = c.effects.filter((e) => e.id !== fxId); });
}

export function toggleEffect(channelId: string, fxId: string): void {
  withChannel('Switch effect', channelId, (c) => {
    const e = c.effects.find((x) => x.id === fxId);
    if (e) e.on = !e.on;
  });
}

export function moveEffect(channelId: string, fxId: string, by: -1 | 1): void {
  withChannel('Move effect', channelId, (c) => {
    const i = c.effects.findIndex((e) => e.id === fxId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= c.effects.length) return;
    [c.effects[i], c.effects[j]] = [c.effects[j], c.effects[i]];
  });
}

export function setEffectParam(channelId: string, fxId: string, key: string, value: number, mergeKey?: string): void {
  withChannel('Change effect', channelId, (c) => {
    const e = c.effects.find((x) => x.id === fxId);
    if (e) e.params = sanitizeParams(e.type, { ...e.params, [key]: value });
  }, mergeKey);
}

export function clearEffects(channelId: string): void {
  withChannel('Remove all effects', channelId, (c) => { c.effects = []; });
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

export function setEq(target: string, patch: Partial<EqSettings>, mergeKey?: string): void {
  update('Change EQ', (p) => {
    const pad = padOfKey(target);
    if (pad !== null) {
      const d = drumsOf(p);
      if (d?.pads[pad]) d.pads[pad].eq = clampEq({ ...(d.pads[pad].eq ?? defaultEq()), ...patch });
      return;
    }
    const c = findChannel(p, target);
    if (c) c.eq = clampEq({ ...c.eq, ...patch });
  }, mergeKey ? { mergeKey } : undefined);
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
  if (c?.kind === 'sampled') return { kind: 'adsr', attack: c.params.attack, hold: 0, decay: c.params.decay ?? 1, sustain: c.params.sustain ?? 1, release: c.params.release, on: true, pitch: 0 };
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function setShape(target: string, patch: Partial<Shape>, mergeKey?: string): void {
  update('Shape sound', (p) => {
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
    } else if (c?.kind === 'sampled') {
      if (patch.attack !== undefined) c.params.attack = clamp(patch.attack, 0.001, 5);
      if (patch.decay !== undefined) c.params.decay = clamp(patch.decay, 0.01, 10);
      if (patch.sustain !== undefined) c.params.sustain = clamp(patch.sustain, 0, 1);
      if (patch.release !== undefined) c.params.release = clamp(patch.release, 0.01, 8);
    }
  }, mergeKey ? { mergeKey } : undefined);
}
