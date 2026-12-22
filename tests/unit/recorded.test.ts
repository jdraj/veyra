import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_INSTRUMENTS, findRecorded, instrumentInfo, pickSample, RECORDED_INSTRUMENTS, sampleRateFor } from '../../src/engine/instruments/recorded';
import { INSTRUMENTS } from '../../src/packs/builtin';

describe('recorded instruments', () => {
  it('every recording listed is shipped, with a valid loop if it has one', () => {
    for (const inst of RECORDED_INSTRUMENTS) {
      for (const s of inst.layers.flatMap((l) => l.samples)) {
        expect(existsSync(`public/instruments/${inst.id}/${s.file}`), `${inst.id}/${s.file}`).toBe(true);
        if (s.loop) expect(s.loop[1] - s.loop[0]).toBeGreaterThan(0.5);
        expect(Math.abs(s.cents ?? 0)).toBeLessThanOrEqual(60);
      }
      expect(inst.layers.at(-1)!.upTo).toBe(1);
    }
  });

  it('every note in range plays from a recording close to it', () => {
    for (const inst of RECORDED_INSTRUMENTS) {
      const far = inst.id.startsWith('bass') ? 24 : 7; // the basses were recorded over one octave
      for (let n = inst.low; n <= inst.high; n++) {
        for (const v of [0.1, 0.5, 1]) expect(Math.abs(pickSample(inst, n, v).note - n), `${inst.id} ${n}`).toBeLessThanOrEqual(far);
      }
    }
  });

  it('harder playing picks a harder recording, and playback speed corrects the tuning', () => {
    const piano = findRecorded('piano')!;
    expect(pickSample(piano, 60, 0.2).file).toBe('C4-1.ogg');
    expect(pickSample(piano, 60, 0.6).file).toBe('C4-2.ogg');
    expect(pickSample(piano, 60, 1).file).toBe('C4-3.ogg');
    expect(sampleRateFor({ note: 60, file: '' }, 72)).toBeCloseTo(2);
    expect(sampleRateFor({ note: 60, file: '', cents: 50 }, 60)).toBeCloseTo(2 ** (-0.5 / 12)); // sharp recording, slower
  });

  it('every instrument preset names an instrument that exists, and older ids kept their place', () => {
    for (const p of INSTRUMENTS) expect(ALL_INSTRUMENTS.some((i) => i.id === p.instrumentId), p.id).toBe(true);
    for (const id of ['piano', 'epiano', 'guitar-clean', 'guitar-drive', 'guitar-lead', 'bass-guitar']) expect(findRecorded(id)).toBeDefined();
    expect(instrumentInfo('sitar').name).toBe('Sitar');
  });

  it('the recorded kit only stands in for sounds that exist', () => {
    const read = (k: string) => JSON.parse(readFileSync(`public/kits/${k}/kit.json`, 'utf8')) as { sounds: { id: string; file: string; replaces?: boolean }[] };
    const old = new Set([...read('veyra-starter').sounds, ...read('veyra-essentials').sounds].map((s) => s.id));
    for (const s of read('veyra-recorded').sounds) {
      expect(old.has(s.id), s.id).toBe(!!s.replaces);
      expect(existsSync(`public/kits/veyra-recorded/${s.file}`)).toBe(true);
    }
  });
});
