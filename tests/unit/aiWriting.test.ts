import { describe, expect, it } from 'vitest';
import { runTool } from '../../src/ai/tools';
import { describeProject } from '../../src/ai/describe';
import { parsePitch } from '../../src/ai/writing';
import { currentPattern, type DrumChannel, type Project } from '../../src/project/model';
import { PPQ } from '../../src/engine/transport/timing';
import { createDefaultProject } from './helpers';

const run = (p: Project, name: string, input: unknown) => runTool(p, name, input, () => undefined, (t) => t);
const drums = (p: Project) => p.channels.find((c) => c.kind === 'drums') as DrumChannel;

describe('AI writing tools (beats, notes, patterns, instruments)', () => {
  it('reads note names', () => {
    expect(parsePitch('C4')).toBe(60);
    expect(parsePitch('F#2')).toBe(42);
    expect(parsePitch('Bb3')).toBe(58);
    expect(parsePitch(64)).toBe(64);
    expect(parsePitch('H2')).toBeNull();
  });

  it('programs a drum row from characters, repeating a short one', () => {
    const p = createDefaultProject();
    const out = run(p, 'set_drum_steps', { target: 'drums:0', steps: 'X---' });
    expect(out.isError).toBe(false);
    const row = currentPattern(p).rows[0];
    expect(row.length).toBe(currentPattern(p).steps);
    expect(row[0]).toBe(127);
    expect(row[4]).toBe(127);
    expect(row[1]).toBe(0);
    expect(run(p, 'set_drum_steps', { target: 'synth', steps: 'x' }).isError).toBe(true);
  });

  it('brings back a drum row taken out of the rack when it writes on it', () => {
    const p = createDefaultProject();
    drums(p).pads[5].hidden = true;
    run(p, 'set_drum_steps', { target: 'drums:5', steps: '--x-' });
    expect(drums(p).pads[5].hidden).toBeUndefined();
  });

  it('adds an instrument and writes chords into it, replacing by default', () => {
    const p = createDefaultProject();
    const added = run(p, 'add_instrument', { preset: 'clean-guitar', name: 'Country Guitar' });
    expect(added.isError).toBe(false);
    const target = JSON.parse(added.text).target as string;
    expect(p.channels.find((c) => c.id === target)?.name).toBe('Country Guitar');
    const chord = (root: string[], beat: number) => root.map((pitch) => ({ pitch, start: beat, length: 1 }));
    const out = run(p, 'write_notes', { target, notes: [...chord(['C3', 'E3', 'G3'], 0), ...chord(['F3', 'A3', 'C4'], 1), { pitch: 'G3', start: 99, length: 1 }] });
    expect(out.isError).toBe(false);
    expect(JSON.parse(out.text)).toMatchObject({ written: 6, skipped_outside_pattern_or_unreadable: 1 });
    const notes = currentPattern(p).notes[target];
    expect(notes.length).toBe(6);
    expect(notes.find((n) => n.pitch === 53)?.start).toBe(PPQ);
    run(p, 'write_notes', { target, notes: [{ pitch: 'C5', start: 2, length: 0.5 }], replace: false });
    expect(currentPattern(p).notes[target].length).toBe(7);
    run(p, 'write_notes', { target, notes: [{ pitch: 'C5', start: 0, length: 4 }] });
    expect(currentPattern(p).notes[target].length).toBe(1);
  });

  it('starts a new pattern so the current one is kept, and sets the key', () => {
    const p = createDefaultProject();
    const first = currentPattern(p).id;
    run(p, 'set_drum_steps', { target: 'drums:0', steps: 'x---' });
    run(p, 'set_pattern', { new_pattern: true, name: 'Country', steps: 32, swing: 55 });
    expect(currentPattern(p).id).not.toBe(first);
    expect(currentPattern(p)).toMatchObject({ name: 'Country', steps: 32, swing: 55 });
    expect(p.patterns.find((x) => x.id === first)!.rows[0][0]).toBe(100);
    run(p, 'set_song', { key_root: 'G', scale: 'major' });
    expect(p.key).toMatchObject({ root: 7, scale: 'major' });
  });

  it('shows the AI the current pattern\'s steps and notes', () => {
    const p = createDefaultProject();
    run(p, 'set_drum_steps', { target: 'drums:2', steps: '----X---' });
    run(p, 'write_notes', { target: 'synth', notes: [{ pitch: 'A3', start: 0.5, length: 0.25, velocity: 90 }] });
    const s = describeProject(p) as { current_pattern: { drum_steps: Record<string, string>; notes_by_target: Record<string, unknown[]> } };
    expect(s.current_pattern.drum_steps['drums:2'].startsWith('----X---')).toBe(true);
    expect(s.current_pattern.notes_by_target.synth).toEqual([['A3', 0.5, 0.25, 90]]);
  });
});
