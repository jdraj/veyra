import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runTool } from '../../src/ai/tools';
import { myPresets, removeMyPreset } from '../../src/ui/myPresets';
import { cleanSynth, parseUserPresets, withSynth } from '../../src/packs/userPresets';
import { fillChoices, fillSteps } from '../../src/project/fill';
import { swapChannelSound } from '../../src/project/newChannel';
import { typingNote } from '../../src/ui/pianoroll/typingKeys';
import { findTonal } from '../../src/engine/instruments/tonal';
import { INSTRUMENTS } from '../../src/packs/builtin';
import { currentPattern, type Project, type SynthChannel } from '../../src/project/model';
import { createDefaultProject } from './helpers';

const run = (p: Project, name: string, input: unknown) => runTool(p, name, input, () => undefined, (t) => t);

describe('AI sound design tools', () => {
  it('designs a synth patch on a new channel from a description, with effects', () => {
    const p = createDefaultProject();
    const out = run(p, 'design_synth', {
      new_channel: true, name: '80s Pluck', wave: 'square', cutoff_hz: 1800, filter_env: 0.6, attack_s: 0.002, decay_s: 0.25, sustain: 0, release_s: 0.3, detune_cents: 12,
      effects: [{ type: 'chorus', settings: { mix: 0.4 } }, { type: 'delay', settings: { mix: 0.2 } }],
    });
    expect(out.isError).toBe(false);
    const ch = p.channels.find((c) => c.name === '80s Pluck') as SynthChannel;
    expect(ch.kind).toBe('synth');
    expect(ch.synth).toMatchObject({ wave: 'square', cutoff: 1800, sustain: 0, decay: 0.25, detune: 12 });
    expect(ch.effects.map((e) => e.type)).toEqual(['chorus', 'delay']);
    expect(JSON.parse(out.text).target).toBe(ch.id);
  });

  it('reshapes an existing synth, can start from a preset, and rejects non-synths', () => {
    const p = createDefaultProject();
    expect(run(p, 'design_synth', { target: 'synth', start_from: 'nope' }).isError).toBe(true);
    expect(run(p, 'design_synth', { target: 'synth', wave: 'sine', cutoff_hz: 99999, release_s: 2 }).isError).toBe(false);
    const ch = p.channels.find((c) => c.id === 'synth') as SynthChannel;
    expect(ch.synth.wave).toBe('sine');
    expect(ch.synth.cutoff).toBeLessThanOrEqual(20000);
    expect(ch.synth.release).toBe(2);
    expect(run(p, 'design_synth', { target: 'drums' }).isError).toBe(true);
  });

  it('sets a whole effect chain, replacing or adding', () => {
    const p = createDefaultProject();
    expect(run(p, 'set_effect_chain', { target: 'synth', effects: [{ type: 'lofi' }, { type: 'reverb', settings: { mix: 0.3 } }] }).isError).toBe(false);
    expect(p.channels.find((c) => c.id === 'synth')!.effects.map((e) => e.type)).toEqual(['lofi', 'reverb']);
    run(p, 'set_effect_chain', { target: 'synth', effects: [{ type: 'delay' }], replace: false });
    expect(p.channels.find((c) => c.id === 'synth')!.effects.map((e) => e.type)).toEqual(['lofi', 'reverb', 'delay']);
    expect(run(p, 'set_effect_chain', { target: 'drums:0', effects: [{ type: 'filter' }] }).isError).toBe(false);
    expect(run(p, 'set_effect_chain', { target: 'synth', effects: [{ type: 'bogus' }] }).isError).toBe(true);
  });

  it('saves patches and chains to My presets, and updates one saved again by name', () => {
    const p = createDefaultProject();
    run(p, 'design_synth', { target: 'synth', wave: 'triangle', cutoff_hz: 900 });
    expect(run(p, 'save_preset', { kind: 'synth', target: 'synth', name: 'Soft Bell', category: 'Keys' }).isError).toBe(false);
    expect(run(p, 'save_preset', { kind: 'synth', target: 'synth', name: 'soft bell', category: 'Keys' }).isError).toBe(false);
    const saved = myPresets().synths.filter((s) => s.name.toLowerCase() === 'soft bell');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ category: 'Keys', params: { wave: 'triangle', cutoff: 900 } });
    expect(run(p, 'save_preset', { kind: 'chain', name: 'Lo-fi Keys', effects: [{ type: 'lofi' }, { type: 'filter', settings: { cutoff: 3000 } }] }).isError).toBe(false);
    expect(myPresets().chains.find((c) => c.name === 'Lo-fi Keys')!.effects.map((e) => e.type)).toEqual(['lofi', 'filter']);
    // A saved chain can be put on a channel like the built-in effects pack.
    const id = myPresets().chains.find((c) => c.name === 'Lo-fi Keys')!.id;
    expect(run(p, 'add_effect_preset', { target: 'drums', preset: id }).isError).toBe(false);
    expect(run(p, 'save_preset', { kind: 'chain', name: 'Empty', target: 'synth' }).isError).toBe(true);
    removeMyPreset(id);
    expect(myPresets().chains.some((c) => c.id === id)).toBe(false);
  });
});

describe('stored presets', () => {
  it('keep values in range and drop broken entries', () => {
    expect(cleanSynth({ cutoff: -5, sustain: 9, wave: 'noise' })).toMatchObject({ cutoff: 20, sustain: 1, wave: 'sawtooth' });
    const parsed = parseUserPresets(JSON.stringify({ synths: [{ id: 'a', name: '  My   Pad ', category: 'Pad', params: {} }, { name: 'no id' }], chains: [{ id: 'c', name: 'x', effects: [{ type: 'nope' }] }] }));
    expect(parsed.synths).toHaveLength(1);
    expect(parsed.synths[0].name).toBe('My Pad');
    expect(parsed.chains).toHaveLength(0);
    expect(parseUserPresets('not json')).toEqual({ synths: [], violets: [], chains: [] });
    const two = withSynth(withSynth({ synths: [], violets: [], chains: [] }, { ...parsed.synths[0] }), { ...parsed.synths[0], id: 'b', name: 'my pad' });
    expect(two.synths.map((s) => s.id)).toEqual(['b']);
  });
});

describe('channel rack helpers', () => {
  it('fills a row on the first beat of every bar, every beat or every 8th, keeping existing steps', () => {
    const row = new Array(32).fill(0);
    row[3] = 60;
    const [bar, beat, eighth] = fillChoices(16);
    expect(bar.every).toBe(16);
    expect(fillSteps(row, bar.every).flatMap((v, i) => (v ? [i] : []))).toEqual([0, 3, 16]);
    expect(fillSteps(row, beat.every).filter((v) => v === 100)).toHaveLength(8);
    expect(fillSteps(row, eighth.every)[3]).toBe(60);
  });

  it('swaps a channel\'s sound and keeps its notes and mixer', () => {
    const p = createDefaultProject();
    run(p, 'write_notes', { target: 'synth', notes: [{ pitch: 'C4', start: 0, length: 1 }] });
    const ch = p.channels.find((c) => c.id === 'synth') as SynthChannel;
    ch.volume = 0.5;
    const epiano = INSTRUMENTS.find((i) => i.id === 'electric-piano')!;
    const swapped = swapChannelSound(p, ch, { kind: 'sampled', instrumentId: epiano.instrumentId, name: epiano.name, params: epiano.params, presetName: epiano.name });
    expect(swapped).toMatchObject({ id: 'synth', kind: 'sampled', instrumentId: 'epiano', volume: 0.5, name: 'Electric Piano' });
    ch.name = 'My Keys';
    expect(swapChannelSound(p, ch, { kind: 'sampled', instrumentId: 'piano', name: 'Grand Piano' }).name).toBe('My Keys');
    expect(currentPattern(p).notes.synth).toHaveLength(1);
  });

  it('maps the computer keyboard to notes like a piano', () => {
    expect(typingNote('KeyZ', 48)).toBe(48);
    expect(typingNote('KeyS', 48)).toBe(49);
    expect(typingNote('KeyQ', 48)).toBe(60);
    expect(typingNote('KeyI', 48)).toBe(72);
    expect(typingNote('KeyA', 48)).toBeNull();
  });
});

describe('Indian instruments', () => {
  it('renders a sitar and a bansuri, and offers them as instruments', () => {
    for (const id of ['sitar', 'bansuri']) {
      const inst = findTonal(id);
      expect(inst.id).toBe(id);
      const d = inst.render(62, 22050);
      expect(d.length).toBeGreaterThan(22050);
      expect(d.every(Number.isFinite)).toBe(true);
      expect(Math.max(...d.map(Math.abs))).toBeGreaterThan(0.5);
    }
    expect(INSTRUMENTS.filter((i) => i.category === 'World').map((i) => i.instrumentId)).toEqual(['kalimba', 'sitar', 'bansuri']);
  });

  it('ships tabla strokes in the Essentials kit', () => {
    const kitJson = JSON.parse(readFileSync('public/kits/veyra-essentials/kit.json', 'utf8')) as { sounds: { id: string; category: string }[] };
    const world = kitJson.sounds.filter((s) => s.category === 'World').map((s) => s.id);
    expect(world).toEqual(['tabla-na', 'tabla-tin', 'tabla-tun', 'tabla-ge', 'tabla-dha', 'ghungroo']);
  });
});

