import { describe, expect, it } from 'vitest';
import { copyNotes, pasteStart, placeClip } from '../../src/project/noteClipboard';
import type { Note } from '../../src/project/model';

const n = (id: string, start: number, pitch: number, length = 240): Note => ({ id, start, pitch, length, velocity: 100 });

describe('note copy and paste', () => {
  it('copies notes relative to the first one, with the group length rounded up to the grid', () => {
    const clip = copyNotes([n('b', 1200, 64), n('a', 960, 60, 200)], 240)!;
    expect(clip.origin).toBe(960);
    expect(clip.span).toBe(480);
    expect(clip.notes).toEqual([
      { pitch: 60, start: 0, length: 200, velocity: 100 },
      { pitch: 64, start: 240, length: 240, velocity: 100 },
    ]);
    expect(copyNotes([], 240)).toBeNull();
  });

  it('pastes straight after the group, then after each paste, and wraps at the end of the pattern', () => {
    const clip = copyNotes([n('a', 0, 60, 960)], 240)!;
    const len = 3840;
    const first = pasteStart(clip, null, len);
    expect(first).toBe(960);
    const second = pasteStart(clip, first, len);
    expect(second).toBe(1920);
    expect(pasteStart(clip, 2880, len)).toBe(0); // 3840 is past the end: back to where it came from
    expect(placeClip(clip, second)).toEqual([{ pitch: 60, start: 1920, length: 960, velocity: 100 }]);
  });
});
