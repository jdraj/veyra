import { describe, expect, it } from 'vitest';
import { aiTools, runTool } from '../../src/ai/tools';
import { describeProject, focusName } from '../../src/ai/describe';
import { replyCost, resolveModel } from '../../src/ai/assistant';
import { History } from '../../src/project/history';
import type { DrumChannel, Project } from '../../src/project/model';
import { createDefaultProject } from './helpers';

const names = (id: string) => ({ 'kick-1': 'Kick' } as Record<string, string>)[id];
const run = (p: Project, name: string, input: unknown) => runTool(p, name, input, names, (t) => t);
const drums = (p: Project) => p.channels.find((c) => c.kind === 'drums') as DrumChannel;

describe('AI assistant tools', () => {
  it('has a tool for each control, the writing tools and the arranging tools', () => {
    const tools = aiTools().map((t) => t.name);
    expect(tools).toContain('set_eq');
    expect(tools).toContain('add_effect_preset');
    expect(tools).toEqual(expect.arrayContaining(['write_notes', 'set_drum_steps', 'set_pattern', 'add_instrument']));
    expect(tools).toEqual(expect.arrayContaining(['place_pattern', 'clear_timeline', 'set_section', 'set_track']));
    for (const t of aiTools()) expect(t.input_schema.type).toBe('object');
  });

  it('changes one drum sound only, and reports its new settings', () => {
    const p = createDefaultProject();
    const out = run(p, 'set_eq', { target: 'drums:0', low_db: 4, low_hz: 70 });
    expect(out.isError).toBe(false);
    expect(drums(p).pads[0].eq?.low).toBe(4);
    expect(drums(p).pads[0].eq?.lowFreq).toBe(70);
    expect(drums(p).pads[1].eq).toBeUndefined();
    expect(drums(p).eq.low).toBe(0);
    expect(JSON.parse(out.text).now.target).toBe('drums:0');
  });

  it('keeps every value inside its range', () => {
    const p = createDefaultProject();
    run(p, 'set_eq', { target: 'drums', high_db: 40 });
    expect(drums(p).eq.high).toBe(12);
    run(p, 'set_tuning', { target: 'drums:2', semitones: 99 });
    expect(drums(p).pads[2].pitch).toBe(24);
    run(p, 'add_effect', { target: 'drums:2', type: 'delay', settings: { feedback: 5, time: 4 } });
    expect(drums(p).pads[2].effects![0].params.feedback).toBe(0.9);
    expect(drums(p).pads[2].effects![0].params.time).toBe(4);
  });

  it('adds presets, changes and removes effects by id', () => {
    const p = createDefaultProject();
    expect(run(p, 'add_effect_preset', { target: 'drums:0', preset: 'small-room' }).isError).toBe(false);
    const fx = drums(p).pads[0].effects![0];
    run(p, 'change_effect', { target: 'drums:0', effect_id: fx.id, settings: { mix: 0.5 }, enabled: false });
    expect(drums(p).pads[0].effects![0]).toMatchObject({ on: false, params: { mix: 0.5 } });
    run(p, 'remove_effect', { target: 'drums:0', effect_id: fx.id });
    expect(drums(p).pads[0].effects).toBeUndefined();
  });

  it('mixer volume is in dB (0 dB is the unity fader position)', () => {
    const p = createDefaultProject();
    run(p, 'set_mixer', { target: 'drums', volume_db: 0, pan: -2, reverb_send: 0.3 });
    expect(drums(p).volume).toBeCloseTo(0.8);
    expect(drums(p).pan).toBe(-1);
    expect(drums(p).sends.reverb).toBe(0.3);
  });

  it('explains mistakes instead of changing anything', () => {
    const p = createDefaultProject();
    const before = JSON.stringify(p);
    expect(run(p, 'set_eq', { target: 'nope', low_db: 3 }).isError).toBe(true);
    expect(run(p, 'set_envelope', { target: 'drums', decay_s: 0.2 }).isError).toBe(true);
    expect(run(p, 'set_tuning', { target: 'drums', semitones: 2 }).isError).toBe(true);
    expect(run(p, 'delete_notes', {}).isError).toBe(true);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('describes the project without the notes themselves', () => {
    const p = createDefaultProject();
    const text = JSON.stringify(describeProject(p, names));
    expect(text).toContain('"target":"drums:0"');
    expect(text).not.toContain('"pitch"');
    expect(focusName(p, null)).toBe('Whole song');
  });

  it('estimates the cost of a reply', () => {
    expect(replyCost('claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(4);
    expect(replyCost('claude-haiku-5-5', { input_tokens: 0, output_tokens: 1_000_000 })).toBeCloseTo(0.5);
  });
});

describe('history: one undo step for a whole AI reply', () => {
  it('merges changes with the same key however far apart, and can rename the step', () => {
    let t = 0;
    const h = new History({ n: 0 }, undefined, () => t);
    h.apply('a', (d) => { d.n = 1; }, { mergeKey: 'ai:1', mergeAlways: true });
    t += 60_000;
    h.apply('b', (d) => { d.n = 2; }, { mergeKey: 'ai:1', mergeAlways: true });
    h.relabelLast('ai:1', 'AI: punchier kick');
    expect(h.undoLabel).toBe('AI: punchier kick');
    h.undo();
    expect(h.get().n).toBe(0);
  });

  it('Auto picks a quick model for tweaks and a stronger one for writing music', () => {
    expect(resolveModel('auto-gemini', 'make the kick punchier')).toBe('gemini-flash-lite-latest');
    expect(resolveModel('auto-gemini', 'write a country beat')).toBe('gemini-flash-latest');
    expect(resolveModel('auto-claude', 'the pad is too bright')).toBe('claude-haiku-5-5');
    expect(resolveModel('auto-claude', 'add a chord progression on piano')).toBe('claude-sonnet-5-5');
    expect(resolveModel('gemini-pro-latest', 'anything')).toBe('gemini-pro-latest');
  });
});
