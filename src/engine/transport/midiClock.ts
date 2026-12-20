import type { EventSource, SchedEvent } from '../scheduler/scheduler';
import { PPQ } from './timing';

/** MIDI clock runs at 24 pulses per quarter note. */
export const CLOCK_TICKS = PPQ / 24;

/**
 * Emits MIDI clock pulses so external gear (like the MPK mini's arpeggiator)
 * follows Veyra's tempo. The engine turns each pulse into a timed 0xF8 byte.
 */
export class MidiClockSource implements EventSource {
  readonly id = 'midiclock';
  enabled = false;

  collect(fromTick: number, toTick: number, out: SchedEvent[]): void {
    if (!this.enabled) return;
    for (let t = Math.ceil(fromTick / CLOCK_TICKS) * CLOCK_TICKS; t < toTick; t += CLOCK_TICKS) {
      out.push({ tick: t, source: this.id });
    }
  }
}
