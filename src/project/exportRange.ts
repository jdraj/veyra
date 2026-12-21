import { secondsPerTick } from '../engine/transport/timing';
import { audioClipTicks, clipLength, currentPattern, patternTicks, type Project } from './model';

export type ExportWhat = 'song' | 'pattern';

/** How long the reverb and delay are allowed to ring out after the last note. */
export function tailSeconds(p: Project): number {
  const delayRing = p.fx.delay.feedback > 0.01 ? Math.min(6, 2 + p.fx.delay.feedback * 6) : 0;
  return Math.max(1, p.fx.reverb.decay + 0.5, delayRing);
}

/** The ticks to export: the whole arrangement, or the current pattern repeated `loops` times. */
export function exportRange(p: Project, what: ExportWhat, loops = 4): { start: number; end: number } | null {
  if (what === 'pattern') return { start: 0, end: patternTicks(currentPattern(p)) * Math.max(1, loops) };
  let end = 0;
  for (const c of p.clips) {
    const pat = p.patterns.find((x) => x.id === c.patternId);
    if (pat) end = Math.max(end, c.start + clipLength(c, pat));
  }
  for (const a of p.audioClips) end = Math.max(end, a.start + audioClipTicks(a, p.tempo));
  return end > 0 ? { start: 0, end } : null;
}

export function rangeSeconds(p: Project, r: { start: number; end: number }): number {
  return (r.end - r.start) * secondsPerTick(p.tempo);
}
