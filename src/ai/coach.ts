import { useSyncExternalStore } from 'react';
import type { QuickFixId } from './quick';

/**
 * Roadmap stage 8, coach mode: with it on, every change comes with a short
 * lesson on the theory or mixing idea behind it, shown under the change. The
 * AI writes lessons for its own changes; quick fixes have fixed ones written
 * here, so they teach too without the internet. Off by default.
 */

const KEY = 'veyra.aiCoach';
let on = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'on';
const listeners = new Set<() => void>();
export const coachOn = (): boolean => on;
export function setCoach(v: boolean): void {
  on = v;
  try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch { /* ignore */ }
  listeners.forEach((fn) => fn());
}
export function useCoach(): boolean {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => on);
}

/** Added to each request while coach mode is on. */
export const COACH_INSTRUCTION = 'Coach mode is on: the user is learning. After your usual short answer, add a line "Coach notes:" followed by one line per idea, each starting with "- ", that teaches the theory or mixing principle behind what you did or said (why that frequency, why that ratio, why those chords), in plain words, one or two sentences each, at most 4 lines. Name the idea so they can look it up (for example "high-pass filter", "relative minor", "sidechain").';

/** Split a reply into the answer and its coach notes. */
export function splitLessons(text: string): { text: string; lessons: string[] } {
  const m = /(^|\n)\s*\**coach notes\**\s*:?\s*\**\s*(\n|$)/i.exec(text);
  if (!m) return { text, lessons: [] };
  const lessons = text.slice(m.index + m[0].length).split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 6);
  return { text: text.slice(0, m.index).trim() || text.trim(), lessons };
}

/** The lesson behind each quick fix. */
export const QUICK_LESSONS: Record<QuickFixId, string> = {
  brighter: 'Brightness lives above about 5 kHz. A high-shelf boost lifts everything up there at once, which adds "air" and clarity; too much sounds harsh or hissy.',
  darker: 'A high-shelf cut softens the top end. Darker sounds feel further away and leave room for brighter parts like vocals and hi-hats.',
  warmer: 'Warmth is roughly 100-300 Hz. A gentle boost there makes a sound fuller; pushing it too far makes it muddy.',
  clean: 'Mud builds up around 200-500 Hz when many parts overlap there. Cutting that range on some of them (subtractive EQ) clears the mix better than boosting others.',
  punch: 'A compressor with a slower attack lets the first hit (the transient) through before turning the rest down, so the hit stands out: that is punch.',
  space: 'Reverb puts a sound in a room. Sending to a shared reverb, rather than one reverb per channel, makes parts sound like they are in the same space.',
  dry: 'Less reverb brings a sound closer and makes it clearer. Keep bass and kick fairly dry so the low end stays tight.',
  louder: 'Faders set the balance between parts. Raise the most important part first; if everything goes up, nothing stands out and the master clips sooner.',
  quieter: 'Turning things down is often the best mix move: it makes room for the parts that matter and leaves headroom before the master limiter.',
  tighter: 'A shorter decay or release ends each note sooner, so notes don\'t smear into each other. Tight drums and bass make a groove feel locked in.',
  longer: 'A longer release or decay lets notes ring and blend, which suits pads and slow songs but can blur fast parts.',
  faster: 'Tempo shapes the energy: a few BPM faster feels more urgent. Genres have typical ranges (house about 120-128, trap 130-150 with half-time feel).',
  slower: 'Slower tempos give each note more room and feel heavier or more relaxed. Lo-fi and R&B often sit at 70-95 BPM.',
};
