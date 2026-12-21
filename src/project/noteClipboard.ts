import type { Note } from './model';

/**
 * Copied piano roll notes. Positions are kept relative to the first copied
 * note so the group can be pasted anywhere, in any channel or pattern.
 */
export interface NoteClip {
  notes: Omit<Note, 'id'>[];
  /** Where the group started when it was copied (ticks). */
  origin: number;
  /** How far apart repeated pastes go: the group's length, rounded up to the grid. */
  span: number;
}

export function copyNotes(notes: Note[], grid: number): NoteClip | null {
  if (!notes.length) return null;
  const origin = Math.min(...notes.map((n) => n.start));
  const end = Math.max(...notes.map((n) => n.start + n.length));
  const step = grid > 0 ? grid : 1;
  const span = Math.max(step, Math.ceil((end - origin) / step) * step);
  return {
    origin,
    span,
    notes: [...notes]
      .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
      .map((n) => ({ pitch: n.pitch, start: n.start - origin, length: n.length, velocity: n.velocity })),
  };
}

/**
 * Where a paste goes: straight after the copied group (or after the last
 * paste), like duplicating. When that runs off the end of the pattern it
 * goes back to where the group was copied from.
 */
export function pasteStart(clip: NoteClip, after: number | null, patternLen: number): number {
  const at = (after ?? clip.origin) + clip.span;
  return at < patternLen ? at : clip.origin < patternLen ? clip.origin : 0;
}

export function placeClip(clip: NoteClip, at: number): Omit<Note, 'id'>[] {
  return clip.notes.map((n) => ({ ...n, start: n.start + at }));
}
