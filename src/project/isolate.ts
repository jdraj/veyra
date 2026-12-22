import { ticksPerBar } from '../engine/transport/timing';
import { anySolo, channelAudible, padAudible } from './audible';
import { audioClipTicks, clipLength, currentPattern, isInstrument, laneAudible, padNoteKey, padOfKey, trackOf, type Pattern, type Project } from './model';

/**
 * Picking out one part of a project (an instrument channel, one drum sound, or
 * the samples on the timeline) so it can be rendered on its own and measured.
 * Used by the AI's mix analysis to find parts that clash.
 */

export interface Part {
  /** A channel id, "drums:N" for one drum sound, or "samples". */
  key: string;
  name: string;
}

/** The patterns that play: the current one, or the ones placed on audible tracks of the song. */
export function playingPatterns(p: Project, what: 'song' | 'pattern'): Pattern[] {
  if (what === 'pattern') return [currentPattern(p)];
  const ids = new Set(p.clips.filter((c) => laneAudible(p, c.lane)).map((c) => c.patternId));
  return p.patterns.filter((x) => ids.has(x.id));
}

/** The parts you can hear: audible channels and drum sounds that have something to play. */
export function audibleParts(p: Project, what: 'song' | 'pattern', soundName: (id: string) => string | undefined): Part[] {
  const pats = playingPatterns(p, what);
  const out: Part[] = [];
  for (const c of p.channels) {
    if (!channelAudible(p, c)) continue;
    if (isInstrument(c)) {
      if (pats.some((x) => (x.notes[c.id]?.length ?? 0) > 0)) out.push({ key: c.id, name: c.name });
    } else if (c.kind === 'drums') {
      c.pads.forEach((pad, i) => {
        if (pad.gain <= 0 || !padAudible(p, i)) return;
        const used = pats.some((x) => x.rows[i]?.some((v) => v > 0) || (x.notes[padNoteKey(i)]?.length ?? 0) > 0);
        if (used) out.push({ key: padNoteKey(i), name: soundName(pad.soundId) ?? `Drum ${i + 1}` });
      });
    }
  }
  // Samples play through their track's channel, or straight into the master (silent while something is soloed).
  const heard = (lane: number) => {
    const ch = p.channels.find((c) => c.id === trackOf(p, lane).channel);
    return laneAudible(p, lane) && (ch ? channelAudible(p, ch) : !anySolo(p));
  };
  if (what === 'song' && p.audioClips.some((a) => heard(a.lane))) out.push({ key: 'samples', name: 'Samples on the timeline' });
  return out;
}

/** A copy of the project in which only this part plays. */
export function isolatePart(project: Project, key: string): Project {
  const p = structuredClone(project);
  const pad = padOfKey(key);
  if (key === 'samples') {
    for (const c of p.channels) if (c.kind !== 'audio') c.mute = true;
    return p;
  }
  p.audioClips = [];
  for (const c of p.channels) c.solo = pad !== null ? c.kind === 'drums' : c.id === key;
  for (const c of p.channels) if (c.kind === 'drums') for (const x of c.pads) delete x.solo;
  if (pad !== null) {
    for (const pat of p.patterns) {
      pat.rows = pat.rows.map((row, i) => (i === pad ? row : row.map(() => 0)));
      for (const k of Object.keys(pat.notes)) {
        const other = padOfKey(k);
        if (other !== null && other !== pad) delete pat.notes[k];
      }
    }
  }
  return p;
}

/**
 * The busiest stretch of the song, `bars` long: where the most clips play at
 * once, so parts that clash are heard together. Returns ticks.
 */
export function busiestWindow(p: Project, range: { start: number; end: number }, bars: number): { start: number; end: number } {
  const bar = ticksPerBar(p.timeSignature);
  const len = Math.min(range.end - range.start, bars * bar);
  const spans: [number, number][] = [];
  for (const c of p.clips) {
    const pat = p.patterns.find((x) => x.id === c.patternId);
    if (pat && laneAudible(p, c.lane)) spans.push([c.start, c.start + clipLength(c, pat)]);
  }
  for (const a of p.audioClips) if (laneAudible(p, a.lane)) spans.push([a.start, a.start + audioClipTicks(a, p.tempo)]);
  let best = range.start, bestScore = -1;
  for (let s = range.start; s + len <= range.end; s += bar) {
    let score = 0;
    for (const [a, b] of spans) score += Math.max(0, Math.min(b, s + len) - Math.max(a, s));
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return { start: best, end: best + len };
}
