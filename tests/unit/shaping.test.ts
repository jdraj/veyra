import { describe, expect, it } from 'vitest';
import { eqResponseDb } from '../../src/engine/mixer/eqCurve';
import { createEffect, EFFECT_SPECS, EFFECT_TYPES, formatParam, paramFromNorm, paramToNorm, parseEffects } from '../../src/project/effects';
import { FX_PRESETS } from '../../src/packs/effects';
import { INSTRUMENTS } from '../../src/packs/builtin';
import { defaultEq, type DrumChannel } from '../../src/project/model';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { createDefaultProject } from './helpers';

describe('EQ curve', () => {
  it('is flat when every band is at 0 dB', () => {
    const r = eqResponseDb(defaultEq(), [20, 100, 1000, 10000, 20000]);
    for (const v of r) expect(Math.abs(v)).toBeLessThan(1e-6);
  });

  it('a low shelf boost lifts the lows and leaves the highs alone', () => {
    const r = eqResponseDb({ ...defaultEq(), low: 6, lowFreq: 100 }, [20, 100, 5000]);
    expect(r[0]).toBeCloseTo(6, 0);
    expect(r[1]).toBeCloseTo(3, 0); // half way at the shelf frequency
    expect(Math.abs(r[2])).toBeLessThan(0.1);
  });

  it('a bell is at its full gain at its centre', () => {
    const r = eqResponseDb({ ...defaultEq(), mid: -9, midFreq: 800, midQ: 2 }, [800, 100, 8000]);
    expect(r[0]).toBeCloseTo(-9, 1);
    expect(Math.abs(r[1])).toBeLessThan(0.6);
    expect(Math.abs(r[2])).toBeLessThan(0.6);
  });
});

describe('insert effects', () => {
  it('every effect starts with settings inside its ranges', () => {
    for (const t of EFFECT_TYPES) {
      const e = createEffect(t);
      for (const p of EFFECT_SPECS[t].params) {
        expect(e.params[p.key]).toBeGreaterThanOrEqual(p.min);
        expect(e.params[p.key]).toBeLessThanOrEqual(p.max);
        expect(formatParam(p, e.params[p.key])).not.toBe('');
        expect(paramFromNorm(p, paramToNorm(p, p.def))).toBeCloseTo(p.def, 6);
      }
    }
  });

  it('reads saved chains, repairing bad values and dropping unknown effects', () => {
    const fx = parseEffects([
      { id: 'a', type: 'delay', on: false, params: { feedback: 5, time: 2.4 } },
      { id: 'b', type: 'wormhole', params: {} },
      { id: 'a', type: 'reverb' },
      'junk',
    ]);
    expect(fx.map((e) => e.type)).toEqual(['delay', 'reverb']);
    expect(fx[0].on).toBe(false);
    expect(fx[0].params.feedback).toBe(0.9);
    expect(fx[0].params.time).toBe(2);
    expect(fx[1].id).not.toBe('a');
  });

  it('every preset in the effects pack (and instrument presets) uses real effects and settings', () => {
    const chains = [...FX_PRESETS.map((p) => p.effects), ...INSTRUMENTS.map((i) => i.effects ?? [])];
    for (const chain of chains) {
      for (const e of chain) {
        expect(EFFECT_TYPES).toContain(e.type);
        const keys = EFFECT_SPECS[e.type].params.map((p) => p.key);
        for (const k of Object.keys(e.params ?? {})) expect(keys).toContain(k);
      }
    }
    expect(new Set(FX_PRESETS.map((p) => p.id)).size).toBe(FX_PRESETS.length);
    expect(FX_PRESETS.filter((p) => p.category === 'Filter').length).toBeGreaterThanOrEqual(8);
  });
});

describe('saving shaped sounds', () => {
  it('round-trips effects, EQ frequencies, drum sound shaping and instrument envelopes', () => {
    const p = createDefaultProject();
    p.channels[1].effects = [createEffect('delay', { time: 4, pingpong: 1 }), createEffect('distortion', { drive: 0.7 })];
    p.channels[1].eq = { ...defaultEq(), low: 4, lowFreq: 80, midQ: 3, highFreq: 12000 };
    const drums = p.channels[0] as DrumChannel;
    drums.pads[0] = { ...drums.pads[0], pitch: -3, env: { attack: 0.01, hold: 0.1, decay: 0.3 }, eq: { ...defaultEq(), low: 6 } };
    p.channels.push({ ...p.channels[1], id: 'gtr', kind: 'sampled', instrumentId: 'guitar-lead', params: { attack: 0.01, release: 0.5, tone: 9000, decay: 0.8, sustain: 0.4 } } as never);
    const { project, warnings } = parseProject(serializeProject(p));
    expect(warnings).toEqual([]);
    expect(project.channels[1].effects).toEqual(p.channels[1].effects);
    expect(project.channels[1].eq).toEqual(p.channels[1].eq);
    expect((project.channels[0] as DrumChannel).pads[0]).toEqual(drums.pads[0]);
    expect((project.channels[0] as DrumChannel).pads[1].env).toBeUndefined();
    expect(project.channels[2]).toMatchObject({ kind: 'sampled', params: { decay: 0.8, sustain: 0.4 } });
  });

  it('keeps effects on a single drum sound, and leaves the other sounds without', () => {
    const p = createDefaultProject();
    const drums = p.channels[0] as DrumChannel;
    drums.pads[3].effects = [createEffect('filter', { mode: 1, cutoff: 900 })];
    const { project, warnings } = parseProject(serializeProject(p));
    expect(warnings).toEqual([]);
    const pads = (project.channels[0] as DrumChannel).pads;
    expect(pads[3].effects).toEqual(drums.pads[3].effects);
    expect(pads.filter((x) => x.effects).length).toBe(1);
  });

  it('opens a version 5 file: no effects, flat EQ at the old frequencies', () => {
    const p = JSON.parse(serializeProject(createDefaultProject()));
    p.version = 5;
    for (const c of p.channels) { delete c.effects; c.eq = { low: 2, mid: 0, midFreq: 1000, high: 0 }; }
    const { project, warnings } = parseProject(JSON.stringify(p));
    expect(warnings).toEqual([]);
    expect(project.channels[0].effects).toEqual([]);
    expect(project.channels[0].eq).toEqual({ ...defaultEq(), low: 2 });
  });
});
