import { describe, expect, it } from 'vitest';
import { Scheduler, type LoopRegion, type SchedEvent } from '../../src/engine/scheduler/scheduler';
import { MetronomeSource } from '../../src/engine/transport/metronome';
import { PPQ } from '../../src/engine/transport/timing';

function setup(opts: { tempo?: number; loop?: LoopRegion; ts?: { numerator: number; denominator: number } } = {}) {
  let now = 0;
  let tempo = opts.tempo ?? 120;
  let loop: LoopRegion = opts.loop ?? { enabled: false, start: 0, end: 0 };
  const ts = opts.ts ?? { numerator: 4, denominator: 4 };
  const met = new MetronomeSource(() => ts);
  const events: { ev: SchedEvent; time: number }[] = [];
  const s = new Scheduler({
    now: () => now,
    tempo: () => tempo,
    loop: () => loop,
    sources: () => [met],
    dispatch: (ev, time) => events.push({ ev, time }),
  });
  return {
    s, events,
    advance(to: number, step = 0.025) { while (now < to) { now = Math.min(to, now + step); s.pump(); } },
    setTempo(t: number) { tempo = t; },
    setLoop(l: LoopRegion) { loop = l; },
    get now() { return now; },
  };
}

describe('lookahead scheduler', () => {
  it('places every beat at the exact time at 120 BPM', () => {
    const h = setup();
    h.s.start(0, 0);
    h.advance(3.9);
    const times = h.events.map((e) => e.time);
    expect(times.slice(0, 8)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(h.events.map((e) => (e.ev.data as { accent: boolean }).accent).slice(0, 5)).toEqual([true, false, false, false, true]);
  });

  it('never schedules the same beat twice and never misses one, whatever the timer jitter', () => {
    const h = setup({ tempo: 97 });
    h.s.start(0, 0);
    let t = 0;
    let seed = 1;
    while (t < 20) {
      seed = (seed * 16807) % 2147483647;
      t += 0.005 + (seed / 2147483647) * 0.09; // 5 to 95 ms gaps
      h.advance(t, 1);
    }
    const beat = 60 / 97;
    const times = h.events.map((e) => e.time);
    for (let i = 0; i < times.length; i++) expect(times[i]).toBeCloseTo(i * beat, 9);
    expect(times.length).toBeGreaterThanOrEqual(Math.floor(20 / beat));
  });

  it('only schedules a short window ahead', () => {
    const h = setup();
    h.s.start(0, 0);
    expect(Math.max(...h.events.map((e) => e.time))).toBeLessThanOrEqual(h.s.lookahead + 1e-9);
  });

  it('wraps seamlessly at the loop end', () => {
    const bar = PPQ * 4;
    const h = setup({ loop: { enabled: true, start: 0, end: bar } });
    h.s.start(0, 0);
    h.advance(5.9);
    const times = h.events.map((e) => e.time);
    expect(times).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6].filter((t) => t <= times[times.length - 1]));
    // Every bar restarts with the accent.
    expect(h.events.filter((e) => (e.ev.data as { accent: boolean }).accent).map((e) => e.time)).toEqual([0, 2, 4, 6].filter((t) => t <= times[times.length - 1]));
  });

  it('reports the playhead correctly across loop wraps', () => {
    const bar = PPQ * 4;
    const h = setup({ loop: { enabled: true, start: 0, end: bar } });
    h.s.start(0, 0);
    h.advance(3);
    expect(h.s.positionAt(1)).toBeCloseTo(PPQ * 2, 6);
    expect(h.s.positionAt(2.5)).toBeCloseTo(PPQ, 6); // second time round
  });

  it('jumps back into the loop if it is switched on behind the playhead', () => {
    const h = setup();
    h.s.start(PPQ * 8, 0);
    h.setLoop({ enabled: true, start: 0, end: PPQ * 4 });
    h.advance(0.6);
    expect(h.s.positionAt(0.55)).toBeLessThan(PPQ * 4);
  });

  it('follows tempo changes from the next unscheduled beat', () => {
    const h = setup({ tempo: 120 });
    h.s.start(0, 0);
    h.advance(1.9);
    h.setTempo(60);
    h.advance(6);
    const times = h.events.map((e) => e.time);
    const gaps = times.slice(1).map((t, i) => +(t - times[i]).toFixed(6));
    expect(gaps.slice(0, 3)).toEqual([0.5, 0.5, 0.5]);
    expect(gaps.slice(-3)).toEqual([1, 1, 1]);
    // No beat lands twice or goes backwards.
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('handles odd time signatures', () => {
    const h = setup({ ts: { numerator: 7, denominator: 8 }, tempo: 120 });
    h.s.start(0, 0);
    h.advance(4);
    const accents = h.events.filter((e) => (e.ev.data as { accent: boolean }).accent).map((e) => e.time);
    // 7/8 at 120 quarter-note BPM: an eighth = 0.25 s, a bar = 1.75 s
    expect(accents.slice(0, 3)).toEqual([0, 1.75, 3.5]);
  });
});
