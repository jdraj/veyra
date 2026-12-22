/**
 * Playing notes from the computer keyboard while the piano roll has focus,
 * laid out like a piano: the bottom letter row (Z X C V...) is one octave with
 * the row above (S D G H J) as the black keys, and the Q W E R row with the
 * number row is the octave above. Physical key positions (KeyboardEvent.code),
 * so it works on any keyboard layout.
 */
export const TYPING_KEYS: Record<string, number> = {
  KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12, KeyL: 13, Period: 14,
  KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23, KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
};

/** The note for a key, with the Z key on `base` (48 = C3), or null. */
export function typingNote(code: string, base: number): number | null {
  const off = TYPING_KEYS[code];
  if (off === undefined) return null;
  const n = base + off;
  return n >= 0 && n <= 127 ? n : null;
}

export const TYPING_BASE_DEFAULT = 48;
export const clampBase = (b: number) => Math.min(96, Math.max(12, b));
