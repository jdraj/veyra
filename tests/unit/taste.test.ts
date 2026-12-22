import { beforeEach, describe, expect, it } from 'vitest';

// A minimal localStorage for the store.
const mem = new Map<string, string>();
(globalThis as { localStorage?: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); },
  removeItem: (k: string) => { mem.delete(k); }, clear: () => mem.clear(), key: () => null, length: 0,
} as Storage;

const t = await import('../../src/ai/taste');

describe('learning taste', () => {
  beforeEach(() => { t.clearTaste(); t.setLearning(true); });

  it('summarises what was kept and undone, and notes', () => {
    t.recordOutcome('make the kick punchier', ['kick compressor ratio 4'], true);
    t.recordOutcome('more space on the vocal', ['hall reverb on Vocals'], false);
    t.addNote('I like dark, short reverbs');
    const s = t.tasteSummary();
    expect(s).toMatch(/remember:\n- I like dark, short reverbs/);
    expect(s).toMatch(/kept:\n- "make the kick punchier": kick compressor ratio 4/);
    expect(s).toMatch(/undid \(avoid repeating them\):\n- "more space on the vocal"/);
  });

  it('stays on this PC and survives a restart', () => {
    t.addNote('never add delay to my vocals');
    expect(JSON.parse(mem.get('veyra.aiTaste.v1')!).notes[0].text).toBe('never add delay to my vocals');
  });

  it('can be switched off, deleted line by line, and cleared', () => {
    const n = t.addNote('bass-heavy mixes')!;
    t.recordOutcome('brighter', ['high shelf +3 dB'], true);
    t.setLearning(false);
    expect(t.tasteSummary()).toBe('');
    t.recordOutcome('darker', ['high shelf -3 dB'], true);
    expect(t.getTaste().outcomes).toHaveLength(1);
    t.setLearning(true);
    t.removeNote(n.id);
    expect(t.getTaste().notes).toHaveLength(0);
    t.clearTaste();
    expect(t.tasteSummary()).toBe('');
  });

  it('keeps a bounded history and no duplicate notes', () => {
    for (let i = 0; i < t.MAX_OUTCOMES + 5; i++) t.recordOutcome(`req ${i}`, ['x'], true);
    expect(t.getTaste().outcomes).toHaveLength(t.MAX_OUTCOMES);
    t.addNote('Warm vocals'); t.addNote('warm vocals');
    expect(t.getTaste().notes).toHaveLength(1);
  });

  it('remember_preference saves a note', () => {
    const r = t.runTasteTool({ preference: 'I like my 808s long' });
    expect(r.change).toMatch(/remembered/);
    expect(t.getTaste().notes.map((n) => n.text)).toContain('I like my 808s long');
  });
});
