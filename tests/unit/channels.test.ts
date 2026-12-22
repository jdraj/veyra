import { describe, expect, it } from 'vitest';
import { PatternSource } from '../../src/engine/sequencer/patterns';
import type { SchedEvent } from '../../src/engine/scheduler/scheduler';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { defaultEq, defaultSampled, padNoteKey, type SampledChannel } from '../../src/project/model';
import { getTarget } from '../../src/project/targets';
import { instrumentInfo } from '../../src/engine/instruments/recorded';
import { findTonal, nearestRoot, noteHz, pluckedString, ROOT_SPACING, TONAL_INSTRUMENTS } from '../../src/engine/instruments/tonal';
import { encodeMp3 } from '../../src/engine/render/mp3';
import { STARTER_SETS } from '../../src/packs/sets';
import { ATMOSPHERE_SYNTHS, INSTRUMENTS, MORE_BEATS, STARTER_BEATS, STARTER_SYNTHS } from '../../src/packs/builtin';
import { createDefaultProject, createPattern, PPQ, STARTER_PAD_ORDER, PROJECT_VERSION } from './helpers';

const piano = (id = 'piano'): SampledChannel => ({
  id, name: 'Piano', kind: 'sampled', instrumentId: 'piano', params: defaultSampled(),
  volume: 0.7, pan: 0, mute: false, solo: false,
  eq: defaultEq(), comp: { on: false, threshold: -18, ratio: 4 }, sends: { reverb: 0.1, delay: 0 }, effects: [],
});

const noteEvents = (src: PatternSource, from: number, to: number) => {
  const out: SchedEvent[] = [];
  src.collect(from, to, out);
  return out.filter((e) => e.source === 'notes').map((e) => ({ tick: e.tick, ...(e.data as { key: string; pitch: number }) }));
};

describe('several instrument channels', () => {
  it('plays every channel\'s notes, each tagged with its channel', () => {
    const p = createDefaultProject();
    p.channels.push(piano());
    p.patterns[0].notes = {
      synth: [{ id: 'a', pitch: 60, start: 0, length: PPQ, velocity: 100 }],
      piano: [{ id: 'b', pitch: 64, start: PPQ, length: PPQ, velocity: 100 }],
      [padNoteKey(4)]: [{ id: 'c', pitch: 55, start: PPQ * 2, length: PPQ, velocity: 100 }],
    };
    const ev = noteEvents(new PatternSource(() => p), 0, PPQ * 4);
    expect(ev.map((e) => [e.key, e.pitch, e.tick])).toEqual([['synth', 60, 0], ['piano', 64, PPQ], ['drums:4', 55, PPQ * 2]]);
  });

  it('saves and loads extra channels, sampled instruments and per-channel notes', () => {
    const p = createDefaultProject();
    p.channels.push(piano(), { ...piano('guitar'), name: 'Guitar', instrumentId: 'guitar-clean', params: { attack: 0.01, release: 0.8, tone: 4000 } });
    p.patterns[0].notes = { guitar: [{ id: 'g', pitch: 52, start: 0, length: 240, velocity: 80 }], 'drums:4': [{ id: 'd', pitch: 48, start: 0, length: 240, velocity: 80 }] };
    p.tracks[2].mute = true;
    const back = parseProject(serializeProject(p));
    expect(back.warnings).toEqual([]);
    expect(back.project).toEqual(p);
  });

  it('upgrades a version 4 file: its synth notes belong to the synth channel', () => {
    const p = createDefaultProject() as any;
    p.version = 4;
    delete p.tracks;
    p.patterns[0].notes = [{ id: 'a', pitch: 60, start: 0, length: 240, velocity: 90 }];
    const { project, warnings } = parseProject(JSON.stringify(p));
    expect(warnings).toEqual([]);
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.patterns[0].notes.synth.map((n) => n.id)).toEqual(['a']);
    expect(project.tracks.every((t) => !t.mute && !t.solo)).toBe(true);
  });

  it('drops notes of a channel that is not in the file, and duplicate channel ids', () => {
    const p = createDefaultProject() as any;
    p.channels.push(piano(), piano());
    p.patterns[0].notes = { ghost: [{ id: 'x', pitch: 60, start: 0, length: 240, velocity: 90 }] };
    const { project } = parseProject(JSON.stringify(p));
    expect(project.channels.filter((c) => c.id === 'piano')).toHaveLength(1);
    expect(project.patterns[0].notes).toEqual({});
  });

  it('has knobs (and MIDI learn targets) for a sampled instrument', () => {
    const p = createDefaultProject();
    p.channels.push(piano());
    const t = getTarget('inst:piano.tone')!;
    t.set(p, 0);
    expect((p.channels[2] as SampledChannel).params.tone).toBeCloseTo(300);
    expect(t.format(p)).toBe('300 Hz');
  });
});

describe('timeline tracks', () => {
  const setup = () => {
    const p = createDefaultProject();
    const b = createPattern('B', 16, 'pat-b');
    b.rows[0][0] = 100;
    p.patterns.push(b);
    p.clips = [{ id: 'c1', patternId: 'pat-b', lane: 0, start: 0 }, { id: 'c2', patternId: 'pat-b', lane: 1, start: PPQ * 4 }];
    const src = new PatternSource(() => p);
    src.mode = 'song';
    const ticks = () => { const out: SchedEvent[] = []; src.collect(0, PPQ * 16, out); return out.filter((e) => e.source === 'drums').map((e) => e.tick); };
    return { p, ticks };
  };
  it('a muted track does not play', () => {
    const { p, ticks } = setup();
    expect(ticks()).toEqual([0, PPQ * 4]);
    p.tracks[0].mute = true;
    expect(ticks()).toEqual([PPQ * 4]);
  });
  it('soloing a track plays only soloed tracks', () => {
    const { p, ticks } = setup();
    p.tracks[0].solo = true;
    expect(ticks()).toEqual([0]);
  });
});

/** Estimate the pitch near `hz` by autocorrelation (with a parabola through the peak). */
function estimateHz(d: Float32Array, sr: number, hz: number): number {
  const from = Math.round(sr * 0.1), N = 8192;
  const ac = (lag: number) => { let s = 0; for (let i = 0; i < N; i++) s += d[from + i] * d[from + i + lag]; return s; };
  const P = sr / hz;
  let best = -Infinity, bestLag = 0;
  for (let lag = Math.floor(P * 0.8); lag < P * 1.25; lag++) { const v = ac(lag); if (v > best) { best = v; bestLag = lag; } }
  const a = ac(bestLag - 1), b = ac(bestLag), c = ac(bestLag + 1);
  return sr / (bestLag + (0.5 * (a - c)) / (a - 2 * b + c));
}

describe('built-in instruments', () => {
  it('plucked strings are in tune (within 3 cents)', () => {
    for (const note of [40, 45, 52, 57, 64]) {
      const d = pluckedString(note, 44100, 44100, { brightness: 0.7, sustain: 3, pickPos: 0.18, seed: 1 });
      const cents = 1200 * Math.log2(estimateHz(d, 44100, noteHz(note)) / noteHz(note));
      expect(Math.abs(cents)).toBeLessThan(3);
    }
  });

  it('the lead guitar is in tune before its vibrato starts (within 5 cents)', () => {
    const lead = findTonal('guitar-lead');
    expect(lead.id).toBe('guitar-lead');
    for (const note of [52, 64, 76]) {
      const d = lead.render(note, 44100);
      const cents = 1200 * Math.log2(estimateHz(d, 44100, noteHz(note)) / noteHz(note));
      expect(Math.abs(cents)).toBeLessThan(5);
    }
  });

  it('every instrument renders a clean, non-silent sample, low to high', () => {
    for (const inst of TONAL_INSTRUMENTS) {
      for (const root of [inst.low, Math.round((inst.low + inst.high) / 2), inst.high]) {
        const d = inst.render(nearestRoot(inst, root), 22050);
        let peak = 0, finite = true;
        for (const v of d) { if (!Number.isFinite(v)) finite = false; peak = Math.max(peak, Math.abs(v)); }
        expect(finite).toBe(true);
        expect(peak).toBeGreaterThan(0.3);
        expect(peak).toBeLessThanOrEqual(0.86);
      }
    }
  });

  it('every note is played from a sample at most two semitones away', () => {
    for (const inst of TONAL_INSTRUMENTS) {
      for (let n = inst.low; n <= inst.high; n++) expect(Math.abs(nearestRoot(inst, n) - n)).toBeLessThanOrEqual(ROOT_SPACING / 2);
    }
  });
});

describe('packs', () => {
  it('starter sets use presets and sounds that exist, and notes that fit', () => {
    const synthIds = new Set([...STARTER_SYNTHS.presets, ...ATMOSPHERE_SYNTHS.presets].map((p) => p.id));
    for (const set of STARTER_SETS) {
      for (const [sound, line] of Object.entries(set.drums)) {
        expect(STARTER_PAD_ORDER).toContain(sound);
        expect(line).toHaveLength(set.steps);
      }
      for (const part of set.parts) {
        let range: [number, number] = [0, 127];
        if ('synth' in part.sound) expect(synthIds.has(part.sound.synth)).toBe(true);
        else {
          const id = part.sound.instrument;
          const pr = INSTRUMENTS.find((x) => x.id === id);
          expect(pr, `${set.id}: ${id}`).toBeDefined();
          const t = instrumentInfo(pr!.instrumentId);
          range = [t.low - 2, t.high + 2];
        }
        for (const [pitch, start, len] of part.notes) {
          expect(pitch).toBeGreaterThanOrEqual(range[0]);
          expect(pitch).toBeLessThanOrEqual(range[1]);
          expect(start + len).toBeLessThanOrEqual(set.steps);
        }
      }
    }
  });

  it('beat sets only use starter kit sounds, with one character per step', () => {
    for (const b of [...STARTER_BEATS.beats, ...MORE_BEATS.beats]) {
      for (const [sound, line] of Object.entries(b.rows)) {
        expect(STARTER_PAD_ORDER).toContain(sound);
        expect(line).toHaveLength(b.steps);
      }
    }
  });
});

describe('MP3 export', () => {
  it('encodes a stereo render to MP3 frames of about the right size', async () => {
    const sr = 44100, secs = 2;
    const l = new Float32Array(sr * secs), r = new Float32Array(sr * secs);
    for (let i = 0; i < l.length; i++) { l[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr); r[i] = 0.5 * Math.sin((2 * Math.PI * 660 * i) / sr); }
    let last = 0;
    const mp3 = await encodeMp3([l, r], sr, 320, (f) => { last = f; });
    expect(last).toBe(1);
    // Every MP3 frame starts with 11 set bits (the frame sync).
    expect(mp3[0]).toBe(0xff);
    expect(mp3[1] & 0xe0).toBe(0xe0);
    // 320 kbps for 2 s is 80 KB.
    expect(mp3.length).toBeGreaterThan(70_000);
    expect(mp3.length).toBeLessThan(90_000);
  });
});
