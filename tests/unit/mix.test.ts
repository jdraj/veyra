import { describe, expect, it } from 'vitest';
import { PatternSource } from '../../src/engine/sequencer/patterns';
import type { SchedEvent } from '../../src/engine/scheduler/scheduler';
import { limitSample, limiterCurve } from '../../src/engine/mixer/effects';
import { encodeWav, peakDb } from '../../src/engine/render/wav';
import { exportRange, rangeSeconds, tailSeconds } from '../../src/project/exportRange';
import { defaultEq, delayTicks } from '../../src/project/model';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { getTarget } from '../../src/project/targets';
import { History } from '../../src/project/history';
import { createDefaultProject, createPattern, PPQ } from './helpers';

describe('clips longer or shorter than their pattern', () => {
  const setup = (length?: number) => {
    const p = createDefaultProject();
    const b = createPattern('B', 16, 'pat-b'); // one bar
    b.rows[0][0] = 100;
    (b.notes.synth ??= []).push({ id: 'n', pitch: 60, start: PPQ * 3, length: PPQ * 2, velocity: 100 });
    p.patterns.push(b);
    p.clips = [{ id: 'c', patternId: 'pat-b', lane: 0, start: PPQ * 4, ...(length ? { length } : {}) }];
    const src = new PatternSource(() => p);
    src.mode = 'song';
    const out: SchedEvent[] = [];
    src.collect(0, PPQ * 32, out);
    return out;
  };
  it('plays once by default', () => {
    expect(setup().filter((e) => e.source === 'drums').map((e) => e.tick)).toEqual([PPQ * 4]);
  });
  it('repeats the pattern to fill a longer clip', () => {
    expect(setup(PPQ * 12).filter((e) => e.source === 'drums').map((e) => e.tick)).toEqual([PPQ * 4, PPQ * 8, PPQ * 12]);
  });
  it('cuts off a shorter clip, including notes that would ring past its end', () => {
    const ev = setup(PPQ * 3.5);
    expect(ev.filter((e) => e.source === 'drums').length).toBe(1);
    const note = ev.find((e) => e.source === 'notes')!;
    expect(note.tick).toBe(PPQ * 7);
    expect((note.data as { length: number }).length).toBe(PPQ / 2);
  });
  it('collects a repeat correctly when the window starts in the middle of it', () => {
    const p = createDefaultProject();
    const b = createPattern('B', 16, 'pat-b');
    b.rows[0][4] = 100; // beat 2
    p.patterns.push(b);
    p.clips = [{ id: 'c', patternId: 'pat-b', lane: 0, start: 0, length: PPQ * 8 }];
    const src = new PatternSource(() => p);
    src.mode = 'song';
    const out: SchedEvent[] = [];
    src.collect(PPQ * 4.5, PPQ * 6, out);
    expect(out.map((e) => e.tick)).toEqual([PPQ * 5]);
  });
});

describe('limiter', () => {
  it('leaves normal levels alone and never lets peaks reach 0 dB', () => {
    expect(limitSample(0.5)).toBe(0.5);
    expect(limitSample(-0.7)).toBe(-0.7);
    expect(limitSample(1.5)).toBeLessThan(1);
    expect(limitSample(1.5)).toBeGreaterThan(0.9);
    expect(limitSample(-3)).toBeGreaterThan(-1);
    const c = limiterCurve();
    expect(Math.max(...c)).toBeLessThan(1);
    // Smooth: no jumps between neighbouring points.
    let jump = 0;
    for (let i = 1; i < c.length; i++) jump = Math.max(jump, Math.abs(c[i] - c[i - 1]));
    expect(jump).toBeLessThan(0.001);
  });
});

describe('WAV export', () => {
  it('writes a valid 16-bit stereo header and samples', () => {
    const l = new Float32Array([0, 0.5, -0.5, 1]);
    const r = new Float32Array([0, 0, 0, -1]);
    const wav = encodeWav([l, r], 44100, 16);
    const v = new DataView(wav);
    const str = (o: number) => String.fromCharCode(...new Uint8Array(wav, o, 4));
    expect([str(0), str(8), str(12), str(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(16);
    expect(wav.byteLength).toBe(44 + 16);
    // Dither moves a sample by at most one step.
    expect(Math.abs(v.getInt16(44 + 4, true) - 16384)).toBeLessThanOrEqual(1);
    expect(v.getInt16(44 + 12, true)).toBeGreaterThanOrEqual(32766);
  });
  it('writes 24-bit samples exactly', () => {
    const wav = encodeWav([new Float32Array([0.25, -1])], 48000, 24);
    const v = new DataView(wav);
    const s24 = (o: number) => { const x = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16); return x & 0x800000 ? x - 0x1000000 : x; };
    expect(s24(44)).toBe(Math.round(0.25 * 8388607));
    expect(s24(47)).toBe(-8388607);
    expect(v.getUint16(32, true)).toBe(3);
  });
  it('measures the peak', () => {
    expect(peakDb([new Float32Array([0.5, -0.25])])).toBeCloseTo(-6.02, 1);
  });
});

describe('export range', () => {
  it('covers the whole arrangement, or N loops of the pattern', () => {
    const p = createDefaultProject();
    expect(exportRange(p, 'song')).toBeNull();
    expect(exportRange(p, 'pattern', 4)).toEqual({ start: 0, end: PPQ * 16 });
    p.clips = [{ id: 'a', patternId: 'pat-1', lane: 0, start: 0 }, { id: 'b', patternId: 'pat-1', lane: 1, start: PPQ * 8, length: PPQ * 8 }];
    expect(exportRange(p, 'song')).toEqual({ start: 0, end: PPQ * 16 });
    expect(rangeSeconds(p, { start: 0, end: PPQ * 4 })).toBeCloseTo(2, 6); // 4 beats at 120 BPM
    expect(tailSeconds(p)).toBeGreaterThanOrEqual(p.fx.reverb.decay);
  });
});

describe('mixer settings', () => {
  it('delay times follow the beat', () => {
    expect(delayTicks('1/4')).toBe(PPQ);
    expect(delayTicks('1/8d')).toBe(PPQ * 0.75);
    expect(delayTicks('1/8t')).toBe(PPQ / 3);
  });
  it('mixer knobs read and write through targets', () => {
    const p = createDefaultProject();
    const eq = getTarget('channel:drums.eqLow')!;
    eq.set(p, 1);
    expect(p.channels[0].eq.low).toBe(12);
    expect(eq.format(p)).toBe('+12.0 dB');
    getTarget('channel:synth.sendReverb')!.set(p, 0.5);
    expect(p.channels[1].sends.reverb).toBe(0.5);
    getTarget('channel:drums.compRatio')!.set(p, 0);
    expect(p.channels[0].comp.ratio).toBe(1);
    const fb = getTarget('fx.delay.feedback')!;
    fb.set(p, 1);
    expect(p.fx.delay.feedback).toBeCloseTo(0.9);
    expect(getTarget('channel:drums.eqMidFreq')!.get(createDefaultProject())).toBeCloseTo(getTarget('channel:drums.eqMidFreq')!.defaultNorm!, 6);
  });
  it('round-trips mixer settings and clip lengths, and upgrades version 3 files', () => {
    const p = createDefaultProject();
    p.channels[0].eq = { low: 3, lowFreq: 90, mid: -2, midFreq: 800, midQ: 2, high: 1.5, highFreq: 10000 };
    p.channels[0].comp = { on: true, threshold: -24, ratio: 6 };
    p.channels[1].sends = { reverb: 0.4, delay: 0.2 };
    p.fx = { reverb: { decay: 2.5 }, delay: { division: '1/8t', feedback: 0.5, tone: 3000 } };
    p.master.limiter = false;
    p.clips = [{ id: 'c', patternId: 'pat-1', lane: 0, start: 0, length: PPQ * 8 }];
    expect(parseProject(serializeProject(p)).project).toEqual(p);

    const old = createDefaultProject() as any;
    old.version = 3;
    delete old.fx;
    delete old.master.limiter;
    for (const c of old.channels) { delete c.eq; delete c.comp; delete c.sends; }
    const { project, warnings } = parseProject(JSON.stringify(old));
    expect(warnings).toEqual([]);
    expect(project.master.limiter).toBe(true);
    expect(project.channels[0].eq).toEqual(defaultEq());
    expect(project.fx.delay.division).toBe('1/8d');
  });
});

describe('autosave helpers', () => {
  it('markUnsaved makes a clean project dirty', () => {
    const h = new History({ a: 1 });
    expect(h.dirty).toBe(false);
    h.markUnsaved();
    expect(h.dirty).toBe(true);
    h.markSaved();
    expect(h.dirty).toBe(false);
  });
});
