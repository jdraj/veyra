import type { EventSource, SchedEvent } from '../scheduler/scheduler';
import { clipLength, currentPattern, laneAudible, patternTicks, stepTick, type Pattern, type Project } from '../../project/model';

export type PlayMode = 'pattern' | 'song';

export interface DrumHit { pad: number; velocity: number }
/**
 * A note from the piano roll. `key` is the channel id (or `drums:<pad>` for a pitched drum
 * sample). `length` is in ticks, already cut at the pattern end.
 */
export interface SynthNote { key: string; pitch: number; velocity: number; length: number }

/** Push every step of `pat` that starts in [from, to) (pattern-local ticks), shifted by `offset`. */
function collectPattern(pat: Pattern, from: number, to: number, offset: number, out: SchedEvent[], cutAt = Infinity): void {
  for (let s = 0; s < pat.steps; s++) {
    const t = stepTick(s, pat.swing);
    if (t < from || t >= to) continue;
    for (let pad = 0; pad < pat.rows.length; pad++) {
      const v = pat.rows[pad][s];
      if (v > 0) out.push({ tick: t + offset, source: 'drums', data: { pad, velocity: v / 127 } satisfies DrumHit });
    }
  }
  const len = patternTicks(pat);
  for (const key in pat.notes) {
    for (const n of pat.notes[key]) {
      if (n.start < from || n.start >= to || n.start >= len) continue;
      const length = Math.min(n.length, len - n.start, cutAt - (n.start + offset));
      out.push({ tick: n.start + offset, source: 'notes', data: { key, pitch: n.pitch, velocity: n.velocity / 127, length } satisfies SynthNote });
    }
  }
}

/**
 * Turns patterns into drum hits and synth notes. In pattern mode the selected pattern repeats
 * from tick 0; in song mode every clip on the timeline plays its pattern.
 */
export class PatternSource implements EventSource {
  readonly id = 'patterns';
  mode: PlayMode = 'pattern';

  constructor(private readonly project: () => Project) {}

  /** The region playback should loop in pattern mode. */
  patternLoop(): { enabled: boolean; start: number; end: number } {
    return { enabled: true, start: 0, end: patternTicks(currentPattern(this.project())) };
  }

  collect(fromTick: number, toTick: number, out: SchedEvent[]): void {
    const p = this.project();
    if (this.mode === 'pattern') {
      collectPattern(currentPattern(p), fromTick, toTick, 0, out);
      return;
    }
    for (const clip of p.clips) {
      if (!laneAudible(p, clip.lane)) continue;
      const pat = p.patterns.find((x) => x.id === clip.patternId);
      if (!pat) continue;
      const end = clip.start + clipLength(clip, pat);
      if (end <= fromTick || clip.start >= toTick) continue;
      // A clip longer than its pattern repeats it; a shorter one cuts it off.
      const len = patternTicks(pat);
      const from = Math.max(clip.start, fromTick), to = Math.min(end, toTick);
      for (let rep = Math.floor((from - clip.start) / len); clip.start + rep * len < to; rep++) {
        const offset = clip.start + rep * len;
        collectPattern(pat, Math.max(0, from - offset), Math.min(len, to - offset), offset, out, end);
      }
    }
  }
}
