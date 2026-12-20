/**
 * Musical time. Everything in Veyra is placed in ticks; the transport turns
 * ticks into seconds. 960 ticks per quarter note gives room for triplets and
 * fine swing without rounding errors.
 */
export const PPQ = 960;

export interface TimeSignature {
  numerator: number; // beats per bar
  denominator: number; // beat unit: 2, 4, 8 or 16
}

export type Snap = 'off' | 'bar' | 'beat' | '1/8' | '1/16';
export const SNAP_OPTIONS: Snap[] = ['bar', 'beat', '1/8', '1/16', 'off'];

export const MIN_TEMPO = 20;
export const MAX_TEMPO = 300;

/** Tempo is always quarter notes per minute, as in every mainstream DAW. */
export function secondsPerTick(bpm: number): number {
  return 60 / (bpm * PPQ);
}

export function ticksPerBeat(ts: TimeSignature): number {
  return (PPQ * 4) / ts.denominator;
}

export function ticksPerBar(ts: TimeSignature): number {
  return ticksPerBeat(ts) * ts.numerator;
}

export function snapSize(snap: Snap, ts: TimeSignature): number {
  switch (snap) {
    case 'bar': return ticksPerBar(ts);
    case 'beat': return ticksPerBeat(ts);
    case '1/8': return PPQ / 2;
    case '1/16': return PPQ / 4;
    default: return 1;
  }
}

/** Rounds a tick to the nearest snap line (or floors when `floor` is set). */
export function snapTick(tick: number, snap: Snap, ts: TimeSignature, floor = false): number {
  const size = snapSize(snap, ts);
  const n = floor ? Math.floor(tick / size) : Math.round(tick / size);
  return Math.max(0, n * size);
}

/** 1-based "bar.beat.sixteenth" like every DAW's position display. */
export function formatPosition(tick: number, ts: TimeSignature): string {
  const t = Math.max(0, Math.floor(tick));
  const bar = Math.floor(t / ticksPerBar(ts));
  const inBar = t - bar * ticksPerBar(ts);
  const beat = Math.floor(inBar / ticksPerBeat(ts));
  const sixteenth = Math.floor((inBar - beat * ticksPerBeat(ts)) / (PPQ / 4));
  return `${bar + 1}.${beat + 1}.${sixteenth + 1}`;
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(3).padStart(6, '0')}`;
}

export function isValidTimeSignature(ts: TimeSignature): boolean {
  return Number.isInteger(ts.numerator) && ts.numerator >= 1 && ts.numerator <= 32 &&
    [2, 4, 8, 16].includes(ts.denominator);
}

export function clampTempo(bpm: number): number {
  if (!Number.isFinite(bpm)) return 120;
  return Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, Math.round(bpm * 100) / 100));
}
