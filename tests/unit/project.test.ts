import { describe, expect, it } from 'vitest';
import { History } from '../../src/project/history';
import { createDefaultProject, faderToGain } from '../../src/project/model';
import { parseProject, serializeProject, ProjectFileError } from '../../src/project/serialize';
import { getTarget } from '../../src/project/targets';

describe('undo history', () => {
  it('undoes and redoes changes', () => {
    const h = new History(createDefaultProject());
    h.apply('Change tempo', (p) => { p.tempo = 90; });
    h.apply('Loop off', (p) => { p.loop.enabled = false; });
    expect(h.get().tempo).toBe(90);
    expect(h.undo()).toBe('Loop off');
    expect(h.get().loop.enabled).toBe(true);
    expect(h.undo()).toBe('Change tempo');
    expect(h.get().tempo).toBe(120);
    expect(h.undo()).toBeNull();
    h.redo();
    expect(h.get().tempo).toBe(90);
  });

  it('merges a knob drag into one undo step', () => {
    let t = 0;
    const h = new History(createDefaultProject(), undefined, () => t);
    for (let i = 0; i < 30; i++) { t += 16; h.apply('Change master', (p) => { p.master.volume = i / 30; }, { mergeKey: 'ui:master.volume' }); }
    h.undo();
    expect(h.get().master.volume).toBe(0.8);
    expect(h.canUndo).toBe(false);
  });

  it('a new change clears redo; no-op changes are ignored', () => {
    const h = new History(createDefaultProject());
    h.apply('a', (p) => { p.tempo = 100; });
    h.undo();
    h.apply('b', (p) => { p.tempo = 110; });
    expect(h.canRedo).toBe(false);
    h.apply('nothing', () => {});
    expect(h.undoLabel).toBe('b');
  });

  it('tracks unsaved changes', () => {
    const h = new History(createDefaultProject());
    expect(h.dirty).toBe(false);
    h.apply('a', (p) => { p.tempo = 100; });
    expect(h.dirty).toBe(true);
    h.markSaved();
    expect(h.dirty).toBe(false);
    h.undo();
    expect(h.dirty).toBe(true);
  });
});

describe('project files', () => {
  it('round-trips a project', () => {
    const p = createDefaultProject();
    p.name = 'Night Drive';
    p.tempo = 87.5;
    p.timeSignature = { numerator: 6, denominator: 8 };
    const ch = p.channels.find((c) => c.kind === 'synth')!;
    if (ch.kind === 'synth') ch.synth.cutoff = 900;
    const back = parseProject(serializeProject(p));
    expect(back.project).toEqual(p);
    expect(back.warnings).toEqual([]);
  });

  it('rejects files that are not Veyra projects, or come from a newer version', () => {
    expect(() => parseProject('hello')).toThrow(ProjectFileError);
    expect(() => parseProject('{"format":"other"}')).toThrow(ProjectFileError);
    expect(() => parseProject(JSON.stringify({ ...createDefaultProject(), version: 99 }))).toThrow(/newer version/);
  });

  it('repairs damaged values instead of crashing', () => {
    const raw = { ...createDefaultProject(), tempo: 'fast', loop: { enabled: true, start: 500, end: 100 }, master: { volume: 7 } };
    const { project, warnings } = parseProject(JSON.stringify(raw));
    expect(project.tempo).toBe(120);
    expect(project.loop.end).toBeGreaterThan(project.loop.start);
    expect(project.master.volume).toBe(0.8);
    expect(warnings.length).toBeGreaterThan(0);
  });
});

describe('control targets', () => {
  it('maps knob positions to musical ranges', () => {
    const p = createDefaultProject();
    const cutoff = getTarget('synth:synth.cutoff')!;
    cutoff.set(p, 0);
    expect(cutoff.format(p)).toBe('40 Hz');
    cutoff.set(p, 1);
    expect(cutoff.format(p)).toBe('18.0 kHz');
    const pan = getTarget('channel:drums.pan')!;
    pan.set(p, 0);
    expect(pan.format(p)).toBe('100L');
    pan.set(p, 0.5);
    expect(pan.format(p)).toBe('C');
    expect(getTarget('master.volume')!.format(p)).toBe('+0.0 dB');
    expect(getTarget('nonsense')).toBeUndefined();
  });
  it('fader position 0.8 is unity gain', () => {
    expect(faderToGain(0.8)).toBeCloseTo(1, 9);
    expect(faderToGain(0)).toBe(0);
  });
});
