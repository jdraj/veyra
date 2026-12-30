import { clampTempo } from '../engine/transport/timing';
import { EFFECT_SPECS, formatParam, isEffectType, paramFromNorm, paramToNorm, type EffectType } from './effects';
import { defaultViolet, formatViolet, isVioletKey, VIOLET_SPECS, violetFromNorm, violetToNorm } from './violet';
import { defaultSampled, defaultSynth, findChannel, padOfKey, type Channel, type Project, type SynthChannel, type SynthParams } from './model';

/**
 * Every continuous control in Veyra (on-screen knob or hardware knob) points
 * at a target. A target reads and writes one project value through a 0..1
 * "normalised" range, which is what MIDI Learn and knobs work with.
 */
export interface ControlTarget {
  id: string;
  label: string;
  get(p: Project): number; // 0..1
  set(p: Project, norm: number): void; // mutates a draft
  format(p: Project): string;
  defaultNorm?: number;
  /** Draw the knob from its middle: the setting goes both ways from zero. */
  bipolar?: boolean;
  /** For settings in whole steps: how far one step is on the 0..1 range. */
  step?: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const expMap = (min: number, max: number) => ({
  to: (n: number) => min * Math.pow(max / min, clamp01(n)),
  from: (v: number) => clamp01(Math.log(v / min) / Math.log(max / min)),
});
const linMap = (min: number, max: number) => ({
  to: (n: number) => min + (max - min) * clamp01(n),
  from: (v: number) => clamp01((v - min) / (max - min)),
});

const fmtDb = (pos: number) => {
  if (pos <= 0) return '-inf dB';
  const db = 40 * Math.log10(pos / 0.8);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
};
const fmtPan = (v: number) => (Math.abs(v) < 0.005 ? 'C' : v < 0 ? `${Math.round(-v * 100)}L` : `${Math.round(v * 100)}R`);
const fmtSec = (s: number) => (s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`);
const fmtHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`);

type SynthKey = Exclude<keyof SynthParams, 'wave'>;
const SYNTH_PARAMS: Record<SynthKey, { label: string; map: { to(n: number): number; from(v: number): number }; fmt(v: number): string }> = {
  cutoff: { label: 'Cutoff', map: expMap(40, 18000), fmt: fmtHz },
  resonance: { label: 'Resonance', map: expMap(0.3, 20), fmt: (v) => v.toFixed(1) },
  envAmount: { label: 'Env amount', map: linMap(0, 1), fmt: (v) => `${Math.round(v * 100)}%` },
  attack: { label: 'Attack', map: expMap(0.001, 2), fmt: fmtSec },
  decay: { label: 'Decay', map: expMap(0.01, 3), fmt: fmtSec },
  sustain: { label: 'Sustain', map: linMap(0, 1), fmt: (v) => `${Math.round(v * 100)}%` },
  release: { label: 'Release', map: expMap(0.01, 4), fmt: fmtSec },
  detune: { label: 'Detune', map: linMap(0, 50), fmt: (v) => `${v.toFixed(0)} ct` },
  lfoRate: { label: 'LFO rate', map: expMap(0.05, 10), fmt: (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} Hz` },
  lfoDepth: { label: 'LFO depth', map: linMap(0, 1), fmt: (v) => `${Math.round(v * 100)}%` },
};

type SampledKnob = 'attack' | 'release' | 'tone';
const SAMPLED_PARAMS: Record<SampledKnob, { label: string; map: { to(n: number): number; from(v: number): number }; fmt(v: number): string }> = {
  attack: { label: 'Attack', map: expMap(0.001, 2), fmt: fmtSec },
  release: { label: 'Release', map: expMap(0.01, 6), fmt: fmtSec },
  tone: { label: 'Tone', map: expMap(300, 20000), fmt: fmtHz },
};

const fmtGainDb = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const round1 = (v: number) => Math.round(v * 10) / 10;
const roundId = (v: number) => v;

type MixKey = 'eqLow' | 'eqMid' | 'eqHigh' | 'eqMidFreq' | 'compThreshold' | 'compRatio' | 'sendReverb' | 'sendDelay';
interface MixParam {
  label: string;
  map: { to(n: number): number; from(v: number): number };
  fmt(v: number): string;
  read(c: Channel): number;
  write(c: Channel, v: number): void;
  round(v: number): number;
  defaultNorm: number;
}
const eqGain = linMap(-12, 12);
const MIX_PARAMS: Record<MixKey, MixParam> = {
  eqLow: { label: 'EQ low', map: eqGain, fmt: fmtGainDb, read: (c) => c.eq.low, write: (c, v) => { c.eq.low = v; }, round: round1, defaultNorm: 0.5 },
  eqMid: { label: 'EQ mid', map: eqGain, fmt: fmtGainDb, read: (c) => c.eq.mid, write: (c, v) => { c.eq.mid = v; }, round: round1, defaultNorm: 0.5 },
  eqHigh: { label: 'EQ high', map: eqGain, fmt: fmtGainDb, read: (c) => c.eq.high, write: (c, v) => { c.eq.high = v; }, round: round1, defaultNorm: 0.5 },
  eqMidFreq: { label: 'EQ mid frequency', map: expMap(200, 5000), fmt: fmtHz, read: (c) => c.eq.midFreq, write: (c, v) => { c.eq.midFreq = v; }, round: Math.round, defaultNorm: expMap(200, 5000).from(1000) },
  compThreshold: { label: 'compressor threshold', map: linMap(-40, 0), fmt: (v) => `${v.toFixed(0)} dB`, read: (c) => c.comp.threshold, write: (c, v) => { c.comp.threshold = v; }, round: Math.round, defaultNorm: linMap(-40, 0).from(-18) },
  compRatio: { label: 'compressor ratio', map: expMap(1, 20), fmt: (v) => `${v.toFixed(1)}:1`, read: (c) => c.comp.ratio, write: (c, v) => { c.comp.ratio = v; }, round: round1, defaultNorm: expMap(1, 20).from(4) },
  sendReverb: { label: 'reverb send', map: linMap(0, 1), fmt: fmtPct, read: (c) => c.sends.reverb, write: (c, v) => { c.sends.reverb = v; }, round: roundId, defaultNorm: 0 },
  sendDelay: { label: 'delay send', map: linMap(0, 1), fmt: fmtPct, read: (c) => c.sends.delay, write: (c, v) => { c.sends.delay = v; }, round: roundId, defaultNorm: 0 },
};

type FxKey = 'fx.reverb.decay' | 'fx.delay.feedback' | 'fx.delay.tone';
const FX_PARAMS: Record<FxKey, { label: string; map: { to(n: number): number; from(v: number): number }; fmt(v: number): string; read(p: Project): number; write(p: Project, v: number): void; defaultNorm: number }> = {
  'fx.reverb.decay': { label: 'Reverb decay', map: expMap(0.3, 6), fmt: fmtSec, read: (p) => p.fx.reverb.decay, write: (p, v) => { p.fx.reverb.decay = round1(v * 10) / 10; }, defaultNorm: expMap(0.3, 6).from(1.8) },
  'fx.delay.feedback': { label: 'Delay feedback', map: linMap(0, 0.9), fmt: fmtPct, read: (p) => p.fx.delay.feedback, write: (p, v) => { p.fx.delay.feedback = v; }, defaultNorm: linMap(0, 0.9).from(0.35) },
  'fx.delay.tone': { label: 'Delay tone', map: expMap(500, 12000), fmt: fmtHz, read: (p) => p.fx.delay.tone, write: (p, v) => { p.fx.delay.tone = Math.round(v); }, defaultNorm: expMap(500, 12000).from(4000) },
};

function synthOf(p: Project, id: string): SynthChannel | undefined {
  const c = findChannel(p, id);
  return c && c.kind === 'synth' ? c : undefined;
}

export function getTarget(id: string): ControlTarget | undefined {
  if (id === 'master.volume') {
    return {
      id, label: 'Master volume', defaultNorm: 0.8,
      get: (p) => p.master.volume,
      set: (p, n) => { p.master.volume = clamp01(n); },
      format: (p) => fmtDb(p.master.volume),
    };
  }
  if (id === 'transport.tempo') {
    const m = linMap(40, 240);
    return {
      id, label: 'Tempo', defaultNorm: m.from(120),
      get: (p) => m.from(p.tempo),
      set: (p, n) => { p.tempo = clampTempo(Math.round(m.to(n))); },
      format: (p) => `${p.tempo} BPM`,
    };
  }
  let m = /^channel:([\w-]+)\.(volume|pan)$/.exec(id);
  if (m) {
    const [, chId, prop] = m;
    return {
      id,
      label: `${chId[0].toUpperCase()}${chId.slice(1)} ${prop}`,
      defaultNorm: prop === 'volume' ? 0.8 : 0.5,
      get: (p) => {
        const c = findChannel(p, chId);
        if (!c) return 0;
        return prop === 'volume' ? c.volume : (c.pan + 1) / 2;
      },
      set: (p, n) => {
        const c = findChannel(p, chId);
        if (!c) return;
        if (prop === 'volume') c.volume = clamp01(n);
        else c.pan = Math.round((clamp01(n) * 2 - 1) * 100) / 100;
      },
      format: (p) => {
        const c = findChannel(p, chId);
        if (!c) return '';
        return prop === 'volume' ? fmtDb(c.volume) : fmtPan(c.pan);
      },
    };
  }
  m = /^channel:([\w-]+)\.(eqLow|eqMid|eqHigh|eqMidFreq|compThreshold|compRatio|sendReverb|sendDelay)$/.exec(id);
  if (m) {
    const [, chId, key] = m;
    const def = MIX_PARAMS[key as MixKey];
    const name = `${chId[0].toUpperCase()}${chId.slice(1)}`;
    return {
      id, label: `${name} ${def.label}`, defaultNorm: def.defaultNorm,
      get: (p) => {
        const c = findChannel(p, chId);
        return c ? def.map.from(def.read(c)) : 0;
      },
      set: (p, n) => {
        const c = findChannel(p, chId);
        if (c) def.write(c, def.round(def.map.to(n)));
      },
      format: (p) => {
        const c = findChannel(p, chId);
        return c ? def.fmt(def.read(c)) : '';
      },
    };
  }
  if (id === 'fx.reverb.decay' || id === 'fx.delay.feedback' || id === 'fx.delay.tone') {
    const def = FX_PARAMS[id];
    return {
      id, label: def.label, defaultNorm: def.defaultNorm,
      get: (p) => def.map.from(def.read(p)),
      set: (p, n) => def.write(p, def.map.to(n)),
      format: (p) => def.fmt(def.read(p)),
    };
  }
  m = /^synth:([\w-]+)\.(\w+)$/.exec(id);
  if (m && m[2] in SYNTH_PARAMS) {
    const [, chId, key] = m;
    const def = SYNTH_PARAMS[key as SynthKey];
    return {
      id, label: `Synth ${def.label.toLowerCase()}`, defaultNorm: def.map.from(defaultSynth()[key as SynthKey] as number),
      get: (p) => {
        const s = synthOf(p, chId);
        return s ? def.map.from(s.synth[key as SynthKey]) : 0;
      },
      set: (p, n) => {
        const s = synthOf(p, chId);
        if (s) s.synth[key as SynthKey] = def.map.to(n);
      },
      format: (p) => {
        const s = synthOf(p, chId);
        return s ? def.fmt(s.synth[key as SynthKey]) : '';
      },
    };
  }
  m = /^violet:([\w-]+)\.(\w+)$/.exec(id);
  if (m && isVioletKey(m[2])) {
    const [, chId] = m;
    const key = m[2];
    const spec = VIOLET_SPECS[key];
    const of = (p: Project) => {
      const c = findChannel(p, chId);
      return c?.kind === 'violet' ? c.violet : undefined;
    };
    return {
      id, label: `Violet ${spec.label.replace(/^(?!LFO|FM)./, (x) => x.toLowerCase())}`, defaultNorm: violetToNorm(key, defaultViolet()[key]),
      ...(spec.min < 0 && spec.max === -spec.min ? { bipolar: true } : {}),
      ...(spec.choices || spec.curve === 'int' ? { step: 1 / (spec.max - spec.min) } : {}),
      get: (p) => { const v = of(p); return v ? violetToNorm(key, v[key]) : 0; },
      set: (p, n) => { const v = of(p); if (v) v[key] = violetFromNorm(key, n); },
      format: (p) => { const v = of(p); return v ? formatViolet(key, v[key]) : ''; },
    };
  }
  // Insert effect knobs: fx:<channel or drums:<pad>>.<effect id>.<effect type>.<setting>
  m = /^fx:([\w:-]+)\.([\w-]+)\.(\w+)\.(\w+)$/.exec(id);
  if (m && isEffectType(m[3])) {
    const [, chId, fxId, type, key] = m;
    const sp = EFFECT_SPECS[type as EffectType].params.find((x) => x.key === key);
    if (!sp) return undefined;
    const pad = padOfKey(chId);
    const of = (p: Project) => {
      if (pad === null) return findChannel(p, chId)?.effects.find((e) => e.id === fxId);
      const d = p.channels.find((c) => c.kind === 'drums');
      return d?.kind === 'drums' ? d.pads[pad]?.effects?.find((e) => e.id === fxId) : undefined;
    };
    return {
      id, label: `${EFFECT_SPECS[type as EffectType].name} ${sp.label.toLowerCase()}`, defaultNorm: paramToNorm(sp, sp.def),
      get: (p) => { const e = of(p); return e ? paramToNorm(sp, e.params[key]) : 0; },
      set: (p, n) => { const e = of(p); if (e) e.params[key] = paramFromNorm(sp, n); },
      format: (p) => { const e = of(p); return e ? formatParam(sp, e.params[key]) : ''; },
    };
  }
  m = /^inst:([\w-]+)\.(attack|release|tone)$/.exec(id);
  if (m) {
    const [, chId, key] = m;
    const def = SAMPLED_PARAMS[key as SampledKnob];
    const of = (p: Project) => {
      const c = findChannel(p, chId);
      return c && c.kind === 'sampled' ? c : undefined;
    };
    return {
      id, label: `Instrument ${def.label.toLowerCase()}`, defaultNorm: def.map.from(defaultSampled()[key as SampledKnob]),
      get: (p) => { const c = of(p); return c ? def.map.from(c.params[key as SampledKnob]) : 0; },
      set: (p, n) => { const c = of(p); if (c) c.params[key as SampledKnob] = def.map.to(n); },
      format: (p) => { const c = of(p); return c ? def.fmt(c.params[key as SampledKnob]) : ''; },
    };
  }
  m = /^pattern:([\w-]+)\.swing$/.exec(id);
  if (m) {
    const [, patId] = m;
    const map = linMap(50, 75);
    return {
      id, label: 'Swing', defaultNorm: 0,
      get: (p) => map.from(p.patterns.find((x) => x.id === patId)?.swing ?? 50),
      set: (p, n) => {
        const pat = p.patterns.find((x) => x.id === patId);
        if (pat) pat.swing = Math.round(map.to(n));
      },
      format: (p) => `${p.patterns.find((x) => x.id === patId)?.swing ?? 50}%`,
    };
  }
  m = /^pad:([\w-]+)\.(\d+)\.gain$/.exec(id);
  if (m) {
    const [, chId, idx] = m;
    const i = Number(idx);
    return {
      id, label: `Pad ${i + 1} level`, defaultNorm: 0.9,
      get: (p) => {
        const c = findChannel(p, chId);
        return c && c.kind === 'drums' ? c.pads[i]?.gain ?? 0 : 0;
      },
      set: (p, n) => {
        const c = findChannel(p, chId);
        if (c && c.kind === 'drums' && c.pads[i]) c.pads[i].gain = clamp01(n);
      },
      format: (p) => {
        const c = findChannel(p, chId);
        return c && c.kind === 'drums' && c.pads[i] ? `${Math.round(c.pads[i].gain * 100)}%` : '';
      },
    };
  }
  return undefined;
}

export const SYNTH_PARAM_KEYS = Object.keys(SYNTH_PARAMS) as SynthKey[];
