import { describe, expect, it } from 'vitest';
import { PatternSource } from '../../src/engine/sequencer/patterns';
import type { SchedEvent } from '../../src/engine/scheduler/scheduler';
import { STARTER_BEATS, STARTER_SYNTHS } from '../../src/packs/builtin';
import { STEP_CHARS } from '../../src/packs/types';
import { createDefaultProject, createPattern, PPQ, stepTick, STARTER_PAD_ORDER } from './helpers';
import { parseProject, serializeProject } from '../../src/project/serialize';

const collect = (src: PatternSource, from: number, to: number) => {
  const out: SchedEvent[] = [];
  src.collect(from, to, out);
  return out.map((e) => ({ tick: e.tick, ...(e.data as { pad: number; velocity: number }) }));
};

describe('patterns', () => {
  it('places steps on 16ths, with swing pushing every second 16th late', () => {
    expect([0, 1, 2, 3].map((s) => stepTick(s, 50))).toEqual([0, PPQ / 4, PPQ / 2, (3 * PPQ) / 4]);
    // 66% swing: the off-16th sits two thirds of the way through the 8th (a triplet feel).
    expect(stepTick(1, 66)).toBe(Math.round(0.66 * (PPQ / 2)));
    expect(stepTick(2, 66)).toBe(PPQ / 2);
  });

  it('pattern mode plays the selected pattern', () => {
    const p = createDefaultProject();
    p.patterns[0].rows[0][0] = 127;
    p.patterns[0].rows[1][4] = 64;
    const src = new PatternSource(() => p);
    expect(collect(src, 0, PPQ * 4)).toEqual([
      { tick: 0, pad: 0, velocity: 1 },
      { tick: PPQ, pad: 1, velocity: 64 / 127 },
    ]);
    expect(src.patternLoop()).toEqual({ enabled: true, start: 0, end: PPQ * 4 });
    expect(collect(src, 1, PPQ)).toEqual([]);
  });

  it('song mode plays each clip at its place on the timeline', () => {
    const p = createDefaultProject();
    const b = createPattern('B', 16, 'pat-b');
    b.rows[2][0] = 100;
    p.patterns.push(b);
    p.patterns[0].rows[0][0] = 100;
    p.clips = [
      { id: 'c1', patternId: 'pat-1', lane: 0, start: 0 },
      { id: 'c2', patternId: 'pat-b', lane: 1, start: PPQ * 4 },
      { id: 'c3', patternId: 'pat-1', lane: 0, start: PPQ * 8 },
    ];
    const src = new PatternSource(() => p);
    src.mode = 'song';
    expect(collect(src, 0, PPQ * 16).map((e) => [e.tick, e.pad])).toEqual([[0, 0], [PPQ * 4, 2], [PPQ * 8, 0]]);
    // A window that starts inside a clip only gets the rest of it.
    expect(collect(src, PPQ * 4 + 1, PPQ * 8)).toEqual([]);
  });

  it('upgrades a phase 1 project with an empty pattern', () => {
    const v1 = { ...createDefaultProject(), version: 1 } as Record<string, unknown>;
    delete v1.patterns; delete v1.clips; delete v1.currentPatternId;
    const { project } = parseProject(JSON.stringify(v1));
    expect(project.patterns).toHaveLength(1);
    expect(project.currentPatternId).toBe(project.patterns[0].id);
    expect(project.clips).toEqual([]);
  });

  it('saves and opens patterns and clips', () => {
    const p = createDefaultProject();
    p.patterns[0].rows[3] = p.patterns[0].rows[3].map((_, i) => (i % 2 ? 80 : 0));
    p.patterns[0].swing = 62;
    p.clips = [{ id: 'c1', patternId: 'pat-1', lane: 2, start: PPQ * 8 }];
    expect(parseProject(serializeProject(p)).project).toEqual(p);
  });

  it('drops clips that point at missing patterns', () => {
    const p = createDefaultProject();
    p.clips = [{ id: 'c1', patternId: 'nope', lane: 0, start: 0 }];
    expect(parseProject(serializeProject(p)).project.clips).toEqual([]);
  });
});

describe('built-in packs', () => {
  it('every beat set row is the right length and uses known sounds and symbols', () => {
    for (const b of STARTER_BEATS.beats) {
      for (const [sound, line] of Object.entries(b.rows)) {
        expect(STARTER_PAD_ORDER, `${b.name}: ${sound}`).toContain(sound);
        expect(line.length, `${b.name}: ${sound}`).toBe(b.steps);
        for (const ch of line) expect(STEP_CHARS, `${b.name}: '${ch}'`).toHaveProperty(ch);
      }
      expect(b.swing).toBeGreaterThanOrEqual(50);
      expect(b.swing).toBeLessThanOrEqual(75);
    }
  });
  it('synth presets have unique ids and sane values', () => {
    const ids = new Set(STARTER_SYNTHS.presets.map((p) => p.id));
    expect(ids.size).toBe(STARTER_SYNTHS.presets.length);
    for (const p of STARTER_SYNTHS.presets) {
      expect(p.params.cutoff).toBeGreaterThanOrEqual(40);
      expect(p.params.sustain).toBeLessThanOrEqual(1);
    }
  });
});
