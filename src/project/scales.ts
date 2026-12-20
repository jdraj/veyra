/** Keys and scales for the piano roll. Pure music theory, no audio. */

export type ScaleId = 'major' | 'minor' | 'harmonic-minor' | 'dorian' | 'phrygian' | 'minor-pentatonic' | 'major-pentatonic' | 'blues' | 'chromatic';

export const SCALES: { id: ScaleId; name: string; steps: number[] }[] = [
  { id: 'major', name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmonic-minor', name: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'dorian', name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', name: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'minor-pentatonic', name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10] },
  { id: 'major-pentatonic', name: 'Major pentatonic', steps: [0, 2, 4, 7, 9] },
  { id: 'blues', name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
  { id: 'chromatic', name: 'Chromatic (no scale)', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export const ROOT_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function isScaleId(v: unknown): v is ScaleId {
  return SCALES.some((s) => s.id === v);
}

export function scaleSteps(scale: ScaleId): number[] {
  return (SCALES.find((s) => s.id === scale) ?? SCALES[SCALES.length - 1]).steps;
}

export function inScale(pitch: number, root: number, scale: ScaleId): boolean {
  return scaleSteps(scale).includes((((pitch - root) % 12) + 12) % 12);
}

/** The nearest pitch in the scale; ties go down. */
export function snapPitchToScale(pitch: number, root: number, scale: ScaleId): number {
  for (let d = 0; d < 12; d++) {
    if (inScale(pitch - d, root, scale)) return pitch - d;
    if (inScale(pitch + d, root, scale)) return pitch + d;
  }
  return pitch;
}
