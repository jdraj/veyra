import { describe, expect, it } from 'vitest';
import { bandFrames, bandShares, findClashes, loudness, samplePeakDb, stereo, truePeakDb } from '../../src/engine/analysis/meter';
import { audibleParts, busiestWindow, isolatePart } from '../../src/project/isolate';
import { analyzeMix, type Renderer } from '../../src/ai/listen';
import { runTool } from '../../src/ai/tools';
import { currentPattern, type Project } from '../../src/project/model';
import { PPQ } from '../../src/engine/transport/timing';
import { createDefaultProject } from './helpers';

const SR = 48000;
const sine = (freq: number, amp: number, seconds: number, sr = SR, phase = 0) =>
  Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / sr + phase));
const run = (p: Project, name: string, input: unknown) => runTool(p, name, input, () => undefined, (t) => t);

describe('mix meter', () => {
  it('measures loudness like BS.1770 (a 1 kHz full-scale sine on one channel is -3 LUFS)', () => {
    const s = sine(997, 1, 5);
    const silent = new Float32Array(s.length);
    expect(loudness([s, silent], SR).integrated).toBeCloseTo(-3.01, 1);
    expect(loudness([s, s], SR).integrated).toBeCloseTo(0, 1);
    const quiet = sine(997, 0.1, 5);
    expect(loudness([quiet, quiet], SR).integrated).toBeCloseTo(-20, 1);
    expect(loudness([silent, silent], SR).integrated).toBeLessThan(-100);
  });

  it('ignores silence when measuring (gating)', () => {
    const s = sine(997, 0.1, 5);
    const withGap = new Float32Array(s.length * 2);
    withGap.set(s);
    expect(loudness([withGap, withGap], SR).integrated).toBeCloseTo(-20, 0);
  });

  it('finds peaks between samples (true peak)', () => {
    // A quarter-sample-rate sine sampled at 45 degrees: every sample is 0.707, the wave reaches 1.
    const x = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((Math.PI / 2) * i + Math.PI / 4));
    expect(samplePeakDb([x])).toBeCloseTo(-3, 0);
    expect(truePeakDb([x])).toBeGreaterThan(-0.6);
  });

  it('splits energy into frequency bands', () => {
    const low = bandShares(bandFrames(sine(45, 0.5, 2), SR, [60, 250, 2000, 6000]));
    expect(low[0]).toBeGreaterThan(0.8);
    const air = bandShares(bandFrames(sine(9000, 0.5, 2), SR, [60, 250, 2000, 6000]));
    expect(air[4]).toBeGreaterThan(0.8);
  });

  it('measures stereo correlation', () => {
    const s = sine(80, 0.5, 1);
    expect(stereo([s, s], SR).correlation).toBeCloseTo(1, 3);
    expect(stereo([s, s.map((v) => -v)], SR).correlation).toBeCloseTo(-1, 3);
    expect(stereo([s, s], SR).widthDb).toBeLessThan(-100);
  });

  it('finds parts that fill the same band at the same moments', () => {
    const frames = 40;
    const pulses = (offset: number) => Float32Array.from({ length: frames }, (_, i) => (i % 4 === offset ? 1 : 0.001));
    const quiet = () => new Float32Array(frames).fill(0.0001);
    const kick = [pulses(0), quiet()];
    const bassOnBeat = [pulses(0), quiet()];
    const bassOffBeat = [pulses(2), quiet()];
    const clashes = findClashes([kick, bassOnBeat]);
    expect(clashes).toHaveLength(1);
    expect(clashes[0]).toMatchObject({ a: 0, b: 1, band: 0 });
    expect(clashes[0].overlap).toBeGreaterThan(0.9);
    expect(findClashes([kick, bassOffBeat])).toHaveLength(0);
  });
});

function beatWithBass(): Project {
  const p = createDefaultProject();
  run(p, 'set_drum_steps', { target: 'drums:0', steps: 'x---x---x---x---' });
  run(p, 'set_drum_steps', { target: 'drums:2', steps: '--x---x---x---x-' });
  run(p, 'write_notes', { target: 'synth', notes: [{ pitch: 'C2', start: 0, length: 4 }] });
  return p;
}

describe('isolating parts', () => {
  it('lists the audible parts and plays one at a time', () => {
    const p = beatWithBass();
    const parts = audibleParts(p, 'pattern', (id) => id);
    expect(parts.map((x) => x.key)).toEqual(['drums:0', 'drums:2', 'synth']);
    const kick = isolatePart(p, 'drums:0');
    expect(currentPattern(kick).rows[2].every((v) => v === 0)).toBe(true);
    expect(currentPattern(kick).rows[0].some((v) => v > 0)).toBe(true);
    expect(kick.channels.find((c) => c.id === 'drums')!.solo).toBe(true);
    expect(kick.channels.find((c) => c.id === 'synth')!.solo).toBe(false);
    const synth = isolatePart(p, 'synth');
    expect(synth.channels.find((c) => c.id === 'synth')!.solo).toBe(true);
    expect(currentPattern(p).rows[2].some((v) => v > 0)).toBe(true); // the original is untouched
    p.channels.find((c) => c.id === 'synth')!.mute = true;
    expect(audibleParts(p, 'pattern', (id) => id).map((x) => x.key)).toEqual(['drums:0', 'drums:2']);
  });

  it('picks the busiest stretch of the song', () => {
    const p = beatWithBass();
    const bar = PPQ * 4;
    p.clips = [
      { id: 'a', patternId: 'pat-1', lane: 0, start: 0, length: 16 * bar },
      { id: 'b', patternId: 'pat-1', lane: 1, start: 8 * bar, length: 8 * bar },
    ];
    expect(busiestWindow(p, { start: 0, end: 16 * bar }, 8)).toEqual({ start: 8 * bar, end: 16 * bar });
  });
});

describe('analyze_mix', () => {
  // A stand-in for the engine: the kick and the synth bass both boom at 50 Hz, the hat hisses at 8 kHz.
  const fake: Renderer = async (p, o) => {
    const n = Math.round(o.seconds * o.sampleRate);
    const out = new Float32Array(n);
    const pat = currentPattern(p);
    const solo = p.channels.some((c) => c.solo);
    const plays = (id: string) => { const c = p.channels.find((x) => x.id === id)!; return !c.mute && (!solo || c.solo); };
    const beat = (60 / p.tempo) * o.sampleRate;
    for (let i = 0; i < n; i++) {
      const t = i / o.sampleRate;
      const inBeat = (i % beat) / o.sampleRate;
      if (plays('drums') && pat.rows[0].some((v) => v > 0) && inBeat < 0.25) out[i] += 0.4 * Math.sin(2 * Math.PI * 50 * t);
      if (plays('drums') && pat.rows[2].some((v) => v > 0)) out[i] += 0.05 * Math.sin(2 * Math.PI * 8000 * t);
      if (plays('synth') && (pat.notes.synth?.length ?? 0) > 0) out[i] += 0.3 * Math.sin(2 * Math.PI * 50 * t);
    }
    return [out, out];
  };

  it('measures the mix and finds the kick and bass clash', async () => {
    const p = beatWithBass();
    const status: string[] = [];
    const r = await analyzeMix(p, fake, (id) => id, { what: 'pattern', parts: true }, (s) => status.push(s)) as {
      master: { loudness_lufs: number; energy_share_pct: Record<string, number> };
      parts: { target: string; strongest: string }[];
      clashes: { targets: string[]; band: string }[];
      findings: string[];
    };
    expect(r.master.loudness_lufs).toBeLessThan(0);
    expect(r.master.loudness_lufs).toBeGreaterThan(-30);
    expect(r.master.energy_share_pct.sub).toBeGreaterThan(50);
    expect(r.parts.map((x) => x.target)).toEqual(['drums:0', 'drums:2', 'synth']);
    expect(r.parts[2].strongest).toMatch(/lows/);
    expect(r.parts[1].strongest).toMatch(/highs/);
    expect(r.clashes[0].targets).toEqual(['drums:0', 'synth']);
    expect(r.clashes[0].band).toMatch(/lows/);
    expect(r.clashes.some((c) => c.targets.includes('drums:2'))).toBe(false);
    expect(status).toContain('Listening to the mix…');
    expect(currentPattern(p).rows[2].some((v) => v > 0)).toBe(true);
  });

  it('says when there is nothing to hear', async () => {
    const p = createDefaultProject();
    const r = await analyzeMix(p, fake, (id) => id, { what: 'song', parts: true }) as { findings: string[]; parts?: unknown };
    expect(r.findings[0]).toMatch(/silent/);
    expect(r.parts).toBeUndefined();
  });
});

describe('master level tool', () => {
  it('sets the master fader and limiter', () => {
    const p = createDefaultProject();
    expect(run(p, 'set_mixer', { target: 'master', volume_db: -3, limiter: false }).isError).toBe(false);
    expect(p.master.volume).toBeLessThan(0.8);
    expect(p.master.limiter).toBe(false);
    expect(run(p, 'set_mixer', { target: 'master', pan: 1 }).isError).toBe(true);
  });
});
