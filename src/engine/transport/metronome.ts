import type { EventSource, SchedEvent } from '../scheduler/scheduler';
import { ticksPerBar, ticksPerBeat, type TimeSignature } from './timing';

export interface ClickEvent { accent: boolean }

/** Emits one click per beat, accented on the first beat of each bar. */
export class MetronomeSource implements EventSource {
  readonly id = 'metronome';
  enabled = true;

  constructor(private readonly timeSignature: () => TimeSignature) {}

  collect(fromTick: number, toTick: number, out: SchedEvent[]): void {
    if (!this.enabled) return;
    const ts = this.timeSignature();
    const beat = ticksPerBeat(ts);
    const bar = ticksPerBar(ts);
    for (let t = Math.ceil(fromTick / beat) * beat; t < toTick; t += beat) {
      out.push({ tick: t, source: this.id, data: { accent: t % bar === 0 } satisfies ClickEvent });
    }
  }
}
