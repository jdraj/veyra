import { describe, expect, it } from 'vitest';
import { runTool } from '../../src/ai/tools';
import { describeProject } from '../../src/ai/describe';
import { parsePitch, setWritingContext } from '../../src/ai/writing';
import { aiTools } from '../../src/ai/tools';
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

  it('edits only the selected notes, and shows the selection to the AI', () => {
    const p = createDefaultProject();
    run(p, 'write_notes', { target: 'synth', notes: [{ pitch: 'C4', start: 0, length: 1 }, { pitch: 'E4', start: 1, length: 1 }, { pitch: 'G4', start: 2, length: 1 }] });
    const notes = currentPattern(p).notes.synth;
    setWritingContext({ selectedNoteIds: [notes[1].id] });
    const s = describeProject(p) as { current_pattern: { selected_notes_by_target?: Record<string, unknown[]> } };
    expect(s.current_pattern.selected_notes_by_target?.synth).toEqual([['E4', 1, 1, 100]]);
    expect(run(p, 'edit_notes', { target: 'synth', which: 'selected', transpose_semitones: 12, set_velocity: 70 }).isError).toBe(false);
    const after = currentPattern(p).notes.synth.map((n) => [n.pitch, n.velocity]);
    expect(after).toEqual([[60, 100], [76, 70], [67, 100]]);
    run(p, 'edit_notes', { target: 'synth', which: 'range', from_beat: 2, to_beat: 4, delete: true });
    expect(currentPattern(p).notes.synth.length).toBe(2);
    run(p, 'edit_notes', { target: 'synth', which: 'all', shift_beats: 0.5, length_scale: 0.5 });
    expect(currentPattern(p).notes.synth[0]).toMatchObject({ start: PPQ / 2, length: PPQ / 2 });
    setWritingContext({ selectedNoteIds: [] });
    expect(run(p, 'edit_notes', { target: 'synth', which: 'selected', transpose_semitones: 1 }).isError).toBe(true);
  });

  it('copies a pattern for a variation and writes a fill over just the end of a row', () => {
    const p = createDefaultProject();
    run(p, 'set_drum_steps', { target: 'drums:1', steps: '----x-------x---' });
    const first = currentPattern(p).id;
    run(p, 'set_pattern', { duplicate: true });
    expect(currentPattern(p).id).not.toBe(first);
    expect(currentPattern(p).name).toMatch(/variation/);
    run(p, 'set_drum_steps', { target: 'drums:1', steps: 'xxXX', from_step: 12 });
    const row = currentPattern(p).rows[1];
    expect(row[4]).toBe(100);
    expect(row.slice(12, 16)).toEqual([100, 100, 127, 127]);
    expect(p.patterns.find((x) => x.id === first)!.rows[1][13]).toBe(0);
  });

  it('humanises velocities and timing a little, keeping steps on the grid', () => {
    const p = createDefaultProject();
    run(p, 'set_drum_steps', { target: 'drums:2', steps: 'x-x-' });
    run(p, 'write_notes', { target: 'synth', notes: Array.from({ length: 8 }, (_, i) => ({ pitch: 'C4', start: i * 0.5, length: 0.25, velocity: 100 })) });
    expect(run(p, 'humanize', { target: drums(p).id, velocity_amount: 0.2 }).isError).toBe(false);
    for (const v of currentPattern(p).rows[2]) expect(v === 0 || (v >= 80 && v <= 120)).toBe(true);
    run(p, 'humanize', { target: 'synth', timing_ms: 10, velocity_amount: 0.1 });
    const maxShift = Math.round(0.01 * (p.tempo / 60) * PPQ);
    currentPattern(p).notes.synth.forEach((n, i) => {
      expect(Math.abs(n.start - (i * PPQ) / 2)).toBeLessThanOrEqual(maxShift);
      expect(n.velocity).toBeGreaterThanOrEqual(90);
      expect(n.velocity).toBeLessThanOrEqual(110);
    });
  });

  it('offers the kits\' drum sounds and puts one on a row', () => {
    setWritingContext({ drumSounds: [{ id: 'shaker-1', name: 'Shaker', category: 'Percussion' }] });
    expect(aiTools().some((t) => t.name === 'set_drum_sound')).toBe(true);
    const p = createDefaultProject();
    drums(p).pads[9].hidden = true;
    expect(run(p, 'set_drum_sound', { target: 'drums:9', sound: 'shaker-1' }).isError).toBe(false);
    expect(drums(p).pads[9]).toMatchObject({ soundId: 'shaker-1' });
    expect(drums(p).pads[9].hidden).toBeUndefined();
    expect(run(p, 'set_drum_sound', { target: 'drums:9', sound: 'nope' }).isError).toBe(true);
    setWritingContext({ drumSounds: [] });
    expect(aiTools().some((t) => t.name === 'set_drum_sound')).toBe(false);
  });
});
