import { describe, expect, it } from 'vitest';
import { createVioletCore, type VioletCore } from '../../src/engine/instruments/violet/core';
import { VIOLET_PRESETS } from '../../src/packs/violet';
import { parseUserPresets, withViolet } from '../../src/packs/userPresets';
import { cleanViolet, defaultViolet, VIOLET_KEYS, VIOLET_KNOB_PAGE, VIOLET_SPECS, violetFromNorm, violetToNorm, type VioletParams } from '../../src/project/violet';
import { createDefaultProject, type VioletChannel } from '../../src/project/model';
import { createInstrumentChannel, swapChannelSound } from '../../src/project/newChannel';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { getTarget } from '../../src/project/targets';
import { MappingStore } from '../../src/midi/mappings';
import { genericProfile, mpkMiniMk3Profile } from '../../src/midi/profiles';
import { describeProject } from '../../src/ai/describe';
import { runTool } from '../../src/ai/tools';

const SR = 48000;
/** One plain oscillator with the filter wide open. */
const PLAIN: VioletParams = { ...defaultViolet(), bLevel: 0, cutoff: 18000, reso: 0, fEnv: 0, fKey: 0, ampA: 0.001, ampS: 1, level: 1 };

/** Run a core for some seconds in the audio thread's 128-sample blocks, starting at `from` samples. */
function run(core: VioletCore, seconds: number, from = 0): { l: Float32Array; r: Float32Array } {
  const blocks = Math.ceil((seconds * SR) / 128);
  const l = new Float32Array(blocks * 128), r = new Float32Array(blocks * 128);
  for (let b = 0; b < blocks; b++) core.process(l.subarray(b * 128, b * 128 + 128), r.subarray(b * 128, b * 128 + 128), from + b * 128);
  return { l, r };
}
const rms = (d: Float32Array, a = 0, b = d.length) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / (b - a)); };
const peak = (d: Float32Array) => d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
/** How much of one frequency is in a stretch of sound (Hann window). */
function level(d: Float32Array, hz: number, a = 0, n = d.length - a): number {
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re += d[a + i] * w * Math.cos((2 * Math.PI * hz * i) / SR);
    im += d[a + i] * w * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (4 * Math.hypot(re, im)) / n;
}

describe('Violet: the sound', () => {
  it('runs from its own source text, as it does on the audio thread', () => {
    const create = new Function(`return ${createVioletCore.toString()}`)() as typeof createVioletCore;
    const core = create(SR, PLAIN);
    core.noteOn(1, 60, 1, 0, false);
    expect(rms(run(core, 0.1).l)).toBeGreaterThan(0.02);
  });

  it('starts a note on the exact sample and plays it in tune', () => {
    const core = createVioletCore(SR, PLAIN);
    core.noteOn(1, 69, 1, 1000, true);
    const { l } = run(core, 1);
    const first = l.findIndex((x) => x !== 0);
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(first).toBeLessThan(1003);
    expect(level(l, 440, 4800)).toBeGreaterThan(20 * level(l, 452, 4800));
  });

  it('keeps high notes clean: no false tones between the harmonics', () => {
    for (const wave of [0, 1]) {
      const core = createVioletCore(SR, { ...PLAIN, aWave: wave, aWidth: 0.3 });
      core.noteOn(1, 96, 1, 0, true); // C7, 2093 Hz
      const { l } = run(core, 0.6);
      const f = 440 * 2 ** (27 / 12);
      // Harmonics above 24 kHz would fold back to these places. A plain (naive) saw has them at about 0.09 of the main tone.
      for (const h of [13, 14, 15]) expect(level(l, SR - h * f, 4800) / level(l, f, 4800)).toBeLessThan(0.02);
    }
  });

  it('knobs change a note that is already sounding, without a click', () => {
    const core = createVioletCore(SR, PLAIN);
    core.noteOn(1, 45, 1, 0, false);
    const before = run(core, 0.5).l;
    core.setParams({ cutoff: 200 });
    const after = run(core, 0.5, 24000).l;
    // The 20th harmonic all but vanishes; the note itself stays.
    expect(level(after, 2200, 12000)).toBeLessThan(level(before, 2200, 12000) * 0.01);
    expect(level(after, 110, 12000)).toBeGreaterThan(level(before, 110, 12000) * 0.5);
    // The step where the knob moved is no bigger than the wave's own steps.
    let own = 0;
    for (let i = 1; i < before.length; i++) own = Math.max(own, Math.abs(before[i] - before[i - 1]));
    expect(Math.abs(after[0] - before[before.length - 1])).toBeLessThanOrEqual(own * 1.05);
  });

  it('envelope knobs act on held and released notes too', () => {
    const core = createVioletCore(SR, { ...PLAIN, ampR: 8 });
    core.noteOn(1, 57, 1, 0, false);
    const held = rms(run(core, 0.3).l, 9600);
    core.setParams({ ampS: 0.3, ampD: 0.05 });
    expect(rms(run(core, 0.3, 14400).l, 9600)).toBeCloseTo(held * 0.3, 2);
    core.noteOff(1, 0);
    run(core, 0.2, 28800);
    expect(core.voiceCount).toBe(1); // a long tail...
    core.setParams({ ampR: 0.02 });
    run(core, 0.2, 38400);
    expect(core.voiceCount).toBe(0); // ...cut short by turning Release down
  });

  it('mono plays one voice and returns to the key still held; glide slides', () => {
    const core = createVioletCore(SR, { ...PLAIN, mode: 1, glide: 0.2 });
    core.noteOn(1, 57, 1, 0, false);
    core.noteOn(2, 69, 1, 12000, false);
    const { l } = run(core, 0.9);
    expect(core.voiceCount).toBe(1);
    expect(level(l, 440, 28800, 12000)).toBeGreaterThan(5 * level(l, 220, 28800, 12000));
    expect(level(l, 440, 12000, 2400)).toBeLessThan(level(l, 440, 28800, 12000) * 0.5); // still on its way up
    core.noteOff(2, 0);
    const back = run(core, 0.6, 43200).l;
    expect(level(back, 220, 16000, 12000)).toBeGreaterThan(0.05);
  });

  it('stopping playback silences the sequencer but not the key you hold', () => {
    const core = createVioletCore(SR, PLAIN);
    core.noteOn(1, 60, 1, 0, false);
    core.noteOn(2, 64, 1, 0, true);
    core.noteOn(3, 67, 1, 9600, true);
    run(core, 0.1);
    core.silence(true);
    run(core, 0.3, 4800);
    expect(core.voiceCount).toBe(1);
    core.silence(false);
    run(core, 0.1, 19200);
    expect(core.voiceCount).toBe(0);
  });

  it('never plays more than its 16 voices for long', () => {
    const core = createVioletCore(SR, PLAIN);
    for (let i = 0; i < 40; i++) core.noteOn(i, 40 + i, 1, i * 100, false);
    run(core, 0.3);
    expect(core.voiceCount).toBe(16);
  });

  it('unison spreads left and right evenly; without it both sides match', () => {
    const wide = createVioletCore(SR, { ...PLAIN, uniVoices: 6, uniWidth: 1, uniDetune: 40 });
    wide.noteOn(1, 57, 1, 0, false);
    const w = run(wide, 2);
    expect(w.l).not.toEqual(w.r);
    expect(rms(w.l, 4800) / rms(w.r, 4800)).toBeGreaterThan(0.7);
    expect(rms(w.l, 4800) / rms(w.r, 4800)).toBeLessThan(1.4);
    const plain = createVioletCore(SR, PLAIN);
    plain.noteOn(1, 57, 1, 0, false);
    const p = run(plain, 0.2);
    expect(p.l).toEqual(p.r);
  });

  it('stays finite and under control with every knob at either end', () => {
    for (const k of VIOLET_KEYS) for (const end of [VIOLET_SPECS[k].min, VIOLET_SPECS[k].max]) {
      const core = createVioletCore(SR, { ...defaultViolet(), sync: 1, fm: 0.8, aWave: 1, reso: 1, uniVoices: 3, [k]: end });
      for (const [i, n] of [36, 60, 64, 108].entries()) core.noteOn(i, n, 1, 0, false);
      const { l, r } = run(core, 0.15);
      expect(l.every(Number.isFinite) && r.every(Number.isFinite), k).toBe(true);
      expect(Math.max(peak(l), peak(r)), k).toBeLessThanOrEqual(1.4);
    }
  });

  it('every preset makes a sound at a sensible level', () => {
    const levels = VIOLET_PRESETS.map((p) => {
      const core = createVioletCore(SR, p.params);
      const notes = p.params.mode !== 0 || p.category === 'Bass' ? [36] : [60, 64, 67];
      notes.forEach((n, i) => { core.noteOn(i, n, 0.8, 0, true); core.noteOff(i, 72000); });
      const { l } = run(core, 2);
      let loudest = 0;
      for (let i = 0; i + 4800 <= l.length; i += 2400) loudest = Math.max(loudest, rms(l, i, i + 4800));
      return { name: p.name, db: Math.round(20 * Math.log10(loudest)), peak: peak(l) };
    });
    if (process.env.SHOW_LEVELS) console.table(levels);
    for (const x of levels) {
      expect(x.db, x.name).toBeGreaterThan(-26);
      expect(x.db, x.name).toBeLessThan(-9);
      expect(x.peak, x.name).toBeLessThan(0.9);
    }
    expect(new Set(VIOLET_PRESETS.map((p) => p.id)).size).toBe(VIOLET_PRESETS.length);
    for (const p of VIOLET_PRESETS) expect(cleanViolet(p.params), p.name).toEqual(p.params);
  });
});

describe('Violet: in a project', () => {
  const withChannel = () => {
    const p = createDefaultProject();
    const ch = createInstrumentChannel(p, { kind: 'violet' }) as VioletChannel;
    p.channels.push(ch);
    return { p, ch };
  };

  it('saves and opens with every knob, and repairs bad values', () => {
    const { p, ch } = withChannel();
    ch.violet.cutoff = 777;
    ch.violet.mode = 2;
    ch.presetName = 'Mine';
    const text = serializeProject(p);
    const back = parseProject(text);
    expect(back.warnings).toEqual([]);
    expect(back.project.channels[2]).toEqual(ch);
    const broken = JSON.parse(text);
    broken.channels[2].violet = { cutoff: 'loud', uniVoices: 99, fType: 1.4 };
    const fixed = parseProject(JSON.stringify(broken)).project.channels[2] as VioletChannel;
    expect(fixed.violet).toMatchObject({ cutoff: defaultViolet().cutoff, uniVoices: 7, fType: 1, ampS: 0.8 });
  });

  it('every knob goes there and back, and works as a control target', () => {
    const { p, ch } = withChannel();
    for (const k of VIOLET_KEYS) {
      const s = VIOLET_SPECS[k];
      expect(violetFromNorm(k, 0), k).toBeCloseTo(s.min);
      expect(violetFromNorm(k, 1), k).toBeCloseTo(s.max);
      expect(violetFromNorm(k, violetToNorm(k, s.def)), k).toBeCloseTo(s.def);
      const t = getTarget(`violet:${ch.id}.${k}`)!;
      t.set(p, 1);
      expect(ch.violet[k], k).toBeCloseTo(s.max);
      expect(t.format(p), k).not.toBe('');
    }
    expect(getTarget(`violet:${ch.id}.nope`)).toBeUndefined();
  });

  it('swapping a channel to Violet keeps its id, notes and mixer', () => {
    const p = createDefaultProject();
    const ch = p.channels[1];
    if (ch.kind !== 'synth') throw new Error('expected a synth');
    ch.volume = 0.4;
    const pr = VIOLET_PRESETS[0];
    expect(swapChannelSound(p, ch, { kind: 'violet', name: pr.name, params: pr.params, presetName: pr.name }))
      .toMatchObject({ id: 'synth', kind: 'violet', volume: 0.4, name: pr.name, violet: pr.params });
  });

  it('MPK knobs K1 to K8 turn Violet while it is selected; your own mappings win', () => {
    const map = new MappingStore(null);
    const page = VIOLET_KNOB_PAGE.map((k) => `violet:v.${k}`);
    expect(map.resolve('MPK mini 3', mpkMiniMk3Profile, 1, 70, null)).toBe('channel:drums.volume');
    expect(map.resolve('MPK mini 3', mpkMiniMk3Profile, 1, 70, page)).toBe('violet:v.cutoff');
    expect(map.resolve('MPK mini 3', mpkMiniMk3Profile, 1, 77, page)).toBe('violet:v.fm');
    expect(map.resolve('Other', genericProfile, 1, 70, page)).toBeNull();
    map.learn({ deviceName: null, channel: 1, controller: 70, target: 'master.volume' });
    expect(map.resolve('MPK mini 3', mpkMiniMk3Profile, 1, 70, page)).toBe('master.volume');
  });

  it('keeps your own sounds, replacing one saved under the same name', () => {
    const mine = { id: 'a', name: 'Mine', category: 'Lead' as const, params: defaultViolet() };
    const all = withViolet(withViolet(parseUserPresets(null), mine), { ...mine, id: 'b', name: 'mine' });
    expect(all.violets.map((x) => x.id)).toEqual(['b']);
    expect(parseUserPresets(JSON.stringify(all)).violets).toEqual(all.violets);
    // Presets saved before Violet existed still open.
    expect(parseUserPresets('{"synths":[],"chains":[]}').violets).toEqual([]);
  });

  it('the AI sees its settings and can change them, in range', () => {
    const { p, ch } = withChannel();
    expect(JSON.stringify(describeProject(p))).toContain('violet (full synth)');
    const tone = (violet: unknown) => runTool(p, 'set_instrument_tone', { target: ch.id, violet }, () => undefined, (t) => t);
    expect(tone({ cutoff: 900, reso: 5, bogus: 1 }).isError).toBe(false);
    expect(ch.violet).toMatchObject({ cutoff: 900, reso: 1 });
    expect(ch.violet).not.toHaveProperty('bogus');
    expect(tone({}).isError).toBe(true);
    runTool(p, 'set_envelope', { target: ch.id, release_s: 1.5 }, () => undefined, (t) => t);
    expect(ch.violet.ampR).toBe(1.5);
  });
});
