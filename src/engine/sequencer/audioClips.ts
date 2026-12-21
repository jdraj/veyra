import type { EventSource, SchedEvent } from '../scheduler/scheduler';
import { audioClipTicks, laneAudible, type Project } from '../../project/model';
import type { PlayMode } from './patterns';

/** An audio clip starting, from `offset` ticks into it. */
export interface AudioClipStart { id: string; offset: number }

/**
 * Samples placed on the timeline. In song mode each clip starts when the
 * playhead reaches it; `running` finds clips already playing when playback
 * starts or jumps into the middle of them.
 */
export class AudioClipSource implements EventSource {
  readonly id = 'audio';

  constructor(private readonly project: () => Project, private readonly mode: () => PlayMode) {}

  collect(fromTick: number, toTick: number, out: SchedEvent[]): void {
    if (this.mode() !== 'song') return;
    const p = this.project();
    for (const c of p.audioClips) {
      if (c.start < fromTick || c.start >= toTick || !laneAudible(p, c.lane)) continue;
      out.push({ tick: c.start, source: 'audio', data: { id: c.id, offset: 0 } satisfies AudioClipStart });
    }
  }

  /** Clips that are part-way through at `tick`. */
  running(tick: number): AudioClipStart[] {
    if (this.mode() !== 'song') return [];
    const p = this.project();
    return p.audioClips
      .filter((c) => c.start < tick && tick < c.start + audioClipTicks(c, p.tempo) && laneAudible(p, c.lane))
      .map((c) => ({ id: c.id, offset: tick - c.start }));
  }
}
