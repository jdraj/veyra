import { describe, expect, it } from 'vitest';
import { formatPosition, PPQ, secondsPerTick, snapTick, ticksPerBar, ticksPerBeat, clampTempo } from '../../src/engine/transport/timing';

const ts44 = { numerator: 4, denominator: 4 };
const ts68 = { numerator: 6, denominator: 8 };

describe('timing', () => {
  it('converts tempo to seconds per tick', () => {
    expect(secondsPerTick(120) * PPQ).toBeCloseTo(0.5, 12);
    expect(secondsPerTick(90) * PPQ).toBeCloseTo(60 / 90, 12);
  });
  it('knows bar and beat lengths', () => {
    expect(ticksPerBeat(ts44)).toBe(PPQ);
    expect(ticksPerBar(ts44)).toBe(PPQ * 4);
    expect(ticksPerBeat(ts68)).toBe(PPQ / 2);
    expect(ticksPerBar(ts68)).toBe(PPQ * 3);
  });
  it('snaps to the grid', () => {
    expect(snapTick(PPQ * 1.4, 'beat', ts44)).toBe(PPQ);
    expect(snapTick(PPQ * 1.6, 'beat', ts44)).toBe(PPQ * 2);
    expect(snapTick(PPQ * 1.6, 'beat', ts44, true)).toBe(PPQ);
    expect(snapTick(PPQ * 5, 'bar', ts44)).toBe(PPQ * 4);
    expect(snapTick(123, 'off', ts44)).toBe(123);
    expect(snapTick(-50, 'beat', ts44)).toBe(0);
  });
  it('formats positions as bar.beat.sixteenth', () => {
    expect(formatPosition(0, ts44)).toBe('1.1.1');
    expect(formatPosition(PPQ * 4 + PPQ + PPQ / 4, ts44)).toBe('2.2.2');
    expect(formatPosition(PPQ * 3, ts68)).toBe('2.1.1');
  });
  it('keeps tempo in a safe range', () => {
    expect(clampTempo(5)).toBe(20);
    expect(clampTempo(999)).toBe(300);
    expect(clampTempo(NaN)).toBe(120);
    expect(clampTempo(128.456)).toBe(128.46);
  });
});
