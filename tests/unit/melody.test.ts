import { describe, expect, it } from 'vitest';
import { PatternSource } from '../../src/engine/sequencer/patterns';
import type { SchedEvent } from '../../src/engine/scheduler/scheduler';
import { MidiClockSource, CLOCK_TICKS } from '../../src/engine/transport/midiClock';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { quantizeNotes, quantizeRecorded, MIN_NOTE_TICKS } from '../../src/project/recording';
import { inScale, snapPitchToScale } from '../../src/project/scales';
import { MidiManager } from '../../src/midi/manager';
import { createDefaultProject, createPattern, PPQ, PROJECT_VERSION } from './helpers';

const synthEvents = (src: PatternSource, from: number, to: number) => {
  const out: SchedEvent[] = [];
  src.collect(from, to, out);
  return out.filter((e) => e.source === 'notes').map((e) => ({ tick: e.tick, ...(e.data as object) }));
};

describe('piano roll notes in the sequencer', () => {
  it('plays notes at their start with their length and velocity', () => {
    const p = createDefaultProject();
    (p.patterns[0].notes.synth ??= []).push({ id: 'a', pitch: 60, start: 0, length: PPQ, velocity: 127 });
    (p.patterns[0].notes.synth ??= []).push({ id: 'b', pitch: 64, start: PPQ * 2, length: PPQ / 2, velocity: 64 });
    const src = new PatternSource(() => p);
    expect(synthEvents(src, 0, PPQ * 4)).toEqual([
      { tick: 0, key: 'synth', pitch: 60, velocity: 1, length: PPQ },
      { tick: PPQ * 2, key: 'synth', pitch: 64, velocity: 64 / 127, length: PPQ / 2 },
    ]);
    expect(synthEvents(src, 1, PPQ * 2)).toEqual([]);
  });

  it('cuts a note off at the end of the pattern', () => {
    const p = createDefaultProject();
    (p.patterns[0].notes.synth ??= []).push({ id: 'a', pitch: 60, start: PPQ * 3, length: PPQ * 4, velocity: 100 });
    const src = new PatternSource(() => p);
    expect(synthEvents(src, 0, PPQ * 4)[0]).toMatchObject({ tick: PPQ * 3, length: PPQ });
  });

  it('song mode plays each clip\'s notes at the clip position', () => {
    const p = createDefaultProject();
    const b = createPattern('B', 16, 'pat-b');
    (b.notes.synth ??= []).push({ id: 'n', pitch: 48, start: PPQ, length: 240, velocity: 100 });
    p.patterns.push(b);
    p.clips = [{ id: 'c1', patternId: 'pat-b', lane: 0, start: PPQ * 8 }];
    const src = new PatternSource(() => p);
    src.mode = 'song';
    expect(synthEvents(src, 0, PPQ * 16).map((e) => e.tick)).toEqual([PPQ * 9]);
  });
});

describe('recording quantize', () => {
  const L = PPQ * 4;
  it('snaps start to the nearest grid line and length to whole steps', () => {
    expect(quantizeRecorded(250, 200, L, 240)).toEqual({ start: 240, length: 240 });
    expect(quantizeRecorded(370, 500, L, 240)).toEqual({ start: 480, length: 480 });
  });
  it('wraps a note played just before the loop point to the start', () => {
    expect(quantizeRecorded(L - 30, 240, L, 240)).toEqual({ start: 0, length: 240 });
  });
  it('keeps exact timing with the grid off, with a minimum length', () => {
    expect(quantizeRecorded(123.4, 5, L, 0)).toEqual({ start: 123, length: MIN_NOTE_TICKS });
  });
  it('never makes a note longer than the pattern', () => {
    expect(quantizeRecorded(0, L * 3, L, 240).length).toBe(L);
  });
  it('quantizes existing notes without letting them run past the end', () => {
    const q = quantizeNotes([{ start: L - 100, length: 300 }, { start: 130, length: 100 }], L, 240);
    expect(q).toEqual([{ start: 0, length: 240 }, { start: 240, length: 240 }]);
  });
});

describe('scales', () => {
  it('knows which notes are in a key', () => {
    // A minor: A B C D E F G
    expect([57, 59, 60, 62, 64, 65, 67].every((n) => inScale(n, 9, 'minor'))).toBe(true);
    expect(inScale(61, 9, 'minor')).toBe(false);
    expect(inScale(61, 0, 'chromatic')).toBe(true);
  });
  it('snaps to the nearest scale note, ties going down', () => {
    expect(snapPitchToScale(61, 0, 'major')).toBe(60); // C# -> C
    expect(snapPitchToScale(66, 0, 'major')).toBe(65); // F# -> F
    expect(snapPitchToScale(64, 0, 'major')).toBe(64);
  });
});

describe('project files with notes', () => {
  it('round-trips notes and the key', () => {
    const p = createDefaultProject();
    (p.patterns[0].notes.synth ??= []).push({ id: 'a', pitch: 60, start: 0, length: 240, velocity: 90 });
    p.key = { root: 7, scale: 'dorian', snapToScale: true };
    const back = parseProject(serializeProject(p));
    expect(back.project).toEqual(p);
    expect(back.warnings).toEqual([]);
  });
  it('upgrades a version 2 project: no notes, default key', () => {
    const p = createDefaultProject() as any;
    p.version = 2;
    delete p.key;
    for (const pat of p.patterns) delete pat.notes;
    const { project, warnings } = parseProject(JSON.stringify(p));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.patterns[0].notes).toEqual({});
    expect(project.key).toEqual({ root: 0, scale: 'minor', snapToScale: false });
    expect(warnings).toEqual([]);
  });
  it('drops broken notes and says so', () => {
    const p = createDefaultProject() as any;
    p.patterns[0].notes = [
      { id: 'ok', pitch: 60, start: 0, length: 240, velocity: 90 },
      { id: 'bad', pitch: 200, start: 0, length: 240, velocity: 90 },
      { id: 'late', pitch: 60, start: PPQ * 99, length: 240, velocity: 90 },
    ];
    const { project, warnings } = parseProject(JSON.stringify(p));
    expect(project.patterns[0].notes.synth.map((n) => n.id)).toEqual(['ok']);
    expect(warnings[0]).toMatch(/2 invalid notes/);
  });
});

describe('MIDI clock out', () => {
  it('pulses 24 times per quarter note, only when enabled', () => {
    const src = new MidiClockSource();
    const out: SchedEvent[] = [];
    src.collect(0, PPQ, out);
    expect(out).toEqual([]);
    src.enabled = true;
    src.collect(0, PPQ, out);
    expect(out.length).toBe(24);
    expect(out[1].tick).toBe(CLOCK_TICKS);
    out.length = 0;
    src.collect(CLOCK_TICKS + 1, CLOCK_TICKS * 3, out);
    expect(out.map((e) => e.tick)).toEqual([CLOCK_TICKS * 2]);
  });

  it('sends to the named output only while it is connected', async () => {
    const sent: { bytes: number[]; ts?: number }[] = [];
    const out = { id: 'o1', name: 'MPK mini 3', state: 'connected', send: (bytes: number[], ts?: number) => sent.push({ bytes, ts }) };
    const access = { inputs: new Map(), outputs: new Map([['o1', out]]), onstatechange: null };
    const m = new MidiManager({ action: () => {}, control: () => {} });
    await m.init({ requestMIDIAccess: async () => access } as unknown as Navigator);
    expect([...m.outputs.values()].map((o) => o.name)).toEqual(['MPK mini 3']);
    expect(m.send('MPK mini 3', [0xf8], 100)).toBe(true);
    expect(m.send('Other', [0xf8])).toBe(false);
    out.state = 'disconnected';
    expect(m.send('MPK mini 3', [0xf8])).toBe(false);
    expect(sent).toEqual([{ bytes: [0xf8], ts: 100 }]);
  });
});
