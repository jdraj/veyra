/**
 * Turning a played note into a piano roll note. Pure functions, so the
 * timing rules are unit tested without audio or MIDI.
 */

/** Shortest note kept when the grid is off: a 64th note at 960 PPQ. */
export const MIN_NOTE_TICKS = 60;

/**
 * `start` is where the key went down (pattern ticks, may be past the end on
 * the last step), `length` how long it was held (ticks). With a grid, the
 * start snaps to the nearest grid line (wrapping to 0 at the pattern end) and
 * the length to whole grid steps, at least one.
 */
export function quantizeRecorded(start: number, length: number, patternLen: number, grid: number): { start: number; length: number } {
  let s = start;
  let l = length;
  if (grid > 0) {
    s = Math.round(s / grid) * grid;
    l = Math.max(grid, Math.round(l / grid) * grid);
  } else {
    s = Math.round(s);
    l = Math.max(MIN_NOTE_TICKS, Math.round(l));
  }
  s = ((s % patternLen) + patternLen) % patternLen;
  return { start: s, length: Math.min(l, patternLen) };
}

/** Snap every note start (and length) in a list to the grid. Returns new objects. */
export function quantizeNotes<T extends { start: number; length: number }>(notes: T[], patternLen: number, grid: number): T[] {
  if (grid <= 0) return notes.map((n) => ({ ...n }));
  return notes.map((n) => {
    const q = quantizeRecorded(n.start, n.length, patternLen, grid);
    return { ...n, start: q.start, length: Math.min(q.length, patternLen - q.start) };
  });
}
