import { describe, expect, it } from 'vitest';
import { QUICK_LESSONS, splitLessons } from '../../src/ai/coach';
import { QUICK_FIXES } from '../../src/ai/quick';

describe('coach mode', () => {
  it('splits the coach notes off a reply', () => {
    const r = splitLessons('Cut 300 Hz on the pad by 4 dB.\n\nCoach notes:\n- Subtractive EQ: cutting is cleaner than boosting.\n- Masking: two parts in one range hide each other.');
    expect(r.text).toBe('Cut 300 Hz on the pad by 4 dB.');
    expect(r.lessons).toEqual(['Subtractive EQ: cutting is cleaner than boosting.', 'Masking: two parts in one range hide each other.']);
  });
  it('copes with bold headings and numbered lines', () => {
    const r = splitLessons('Done.\n**Coach notes:**\n1. Relative minor: A minor shares C major\'s notes.');
    expect(r.lessons).toEqual(['Relative minor: A minor shares C major\'s notes.']);
  });
  it('leaves a reply without notes alone', () => {
    expect(splitLessons('Raised the kick 2 dB.')).toEqual({ text: 'Raised the kick 2 dB.', lessons: [] });
  });
  it('has a lesson for every quick fix', () => {
    for (const f of QUICK_FIXES) expect(QUICK_LESSONS[f.id].length).toBeGreaterThan(40);
  });
});
