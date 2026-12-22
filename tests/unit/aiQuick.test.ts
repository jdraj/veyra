import { describe, expect, it } from 'vitest';
import { matchQuickFix, runQuickFix } from '../../src/ai/quick';
import type { DrumChannel, Project } from '../../src/project/model';
import { createDefaultProject } from './helpers';

const names = (id: string) => ({ 'kick-1': 'Kick' } as Record<string, string>)[id];
const fix = (p: Project, id: Parameters<typeof runQuickFix>[1], target: string | null) => runQuickFix(p, id, target, names, (t) => t);
const drums = (p: Project) => p.channels.find((c) => c.kind === 'drums') as DrumChannel;
const instrument = (p: Project) => p.channels.find((c) => c.kind !== 'drums')!;

describe('AI quick fixes (instant, no AI)', () => {
  it('stacks: brighter twice raises the high shelf twice', () => {
    const p = createDefaultProject();
    expect(fix(p, 'brighter', 'drums:0').length).toBe(1);
    fix(p, 'brighter', 'drums:0');
    expect(drums(p).pads[0].eq?.high).toBe(6);
    expect(drums(p).pads[1].eq).toBeUndefined();
  });

  it('cuts the low mids for less mud, deeper each time', () => {
    const p = createDefaultProject();
    const c = instrument(p);
    fix(p, 'clean', c.id);
    fix(p, 'clean', c.id);
    const eq = p.channels.find((x) => x.id === c.id)!.eq;
    expect(eq.midFreq).toBe(300);
    expect(eq.mid).toBe(-6);
  });

  it('turns on the compressor for a punchier instrument', () => {
    const p = createDefaultProject();
    const c = instrument(p);
    fix(p, 'punch', c.id);
    const now = p.channels.find((x) => x.id === c.id)!;
    expect(now.comp.on).toBe(true);
    expect(now.comp.ratio).toBeGreaterThanOrEqual(4);
  });

  it('sends a drum sound\'s space to the drum channel, and works song-wide', () => {
    const p = createDefaultProject();
    const before = drums(p).sends.reverb;
    fix(p, 'space', 'drums:0');
    expect(drums(p).sends.reverb).toBeCloseTo(Math.min(1, before + 0.15), 5);
    const decay = p.fx.reverb.decay;
    expect(fix(p, 'space', null).length).toBe(1);
    expect(p.fx.reverb.decay).toBeGreaterThan(decay);
    const vol = p.master.volume;
    fix(p, 'quieter', null);
    expect(p.master.volume).toBeLessThan(vol);
  });

  it('recognises plain requests and how much, and leaves anything else to the AI', () => {
    const id = (t: string, f: string[] = []) => matchQuickFix(t, f)?.id ?? null;
    expect(matchQuickFix('make it brighter', [])).toEqual({ id: 'brighter', amount: 1 });
    expect(matchQuickFix('Kick a bit punchier please!', ['Kick'])).toEqual({ id: 'punch', amount: 0.5 });
    expect(matchQuickFix('a lot darker', [])).toEqual({ id: 'darker', amount: 2 });
    expect(matchQuickFix('make it a little quieter', [])).toEqual({ id: 'quieter', amount: 0.5 });
    expect(id('too muddy')).toBe('clean');
    expect(id('make it less bright')).toBe('darker');
    expect(id('more reverb')).toBe('space');
    expect(id('turn it up')).toBe('louder');
    expect(id('speed it up')).toBeNull();
    expect(id('speed up')).toBe('faster');
    expect(id('snappier')).toBe('tighter');
    // Another sound named, a question, or anything more: the AI handles it.
    expect(id('make the snare brighter', ['Kick'])).toBeNull();
    expect(id('why is it brighter than the pad?')).toBeNull();
    expect(id('add a sidechain to the bass')).toBeNull();
    expect(id('too dry')).toBeNull();
    expect(id('faster attack')).toBeNull();
  });

  it('scales the move by the amount, and has tails and tempo', () => {
    const p = createDefaultProject();
    fix(p, 'brighter', 'drums:0');
    runQuickFix(p, 'brighter', 'drums:0', names, (t) => t, 0.5);
    expect(drums(p).pads[0].eq?.high).toBe(4.5);
    runQuickFix(p, 'tighter', 'drums:0', names, (t) => t);
    expect(drums(p).pads[0].env?.decay).toBeCloseTo(0.28, 3);
    const c = instrument(p);
    const before = c.kind === 'synth' ? c.synth.release : c.kind === 'sampled' ? c.params.release : 0;
    fix(p, 'longer', c.id);
    const now = p.channels.find((x) => x.id === c.id)!;
    expect(now.kind === 'synth' ? now.synth.release : now.kind === 'sampled' ? now.params.release : 0).toBeGreaterThan(before);
    const bpm = p.tempo;
    runQuickFix(p, 'faster', 'drums:0', names, (t) => t, 2);
    expect(p.tempo).toBe(bpm + 10);
  });
});
