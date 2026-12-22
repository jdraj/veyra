/**
 * Filling a drum row in one go, e.g. a kick on the first beat of every bar or
 * a hi-hat on every 8th note. Steps that are already on keep their velocity.
 */
export function fillSteps(row: number[], every: number, velocity = 100): number[] {
  const n = Math.max(1, Math.round(every));
  return row.map((v, i) => (i % n === 0 && v === 0 ? velocity : v));
}

/** The fill choices offered on a drum row, in 16th-note steps (4/4: 16 steps per bar). */
export function fillChoices(stepsPerBar: number): { label: string; every: number }[] {
  const beat = Math.max(1, Math.round(stepsPerBar / 4));
  return [
    { label: 'Fill: first beat of every bar', every: stepsPerBar },
    { label: 'Fill: every beat', every: beat },
    { label: 'Fill: every 8th note', every: Math.max(1, beat / 2) },
  ];
}
