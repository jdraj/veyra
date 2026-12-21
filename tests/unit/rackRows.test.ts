import { describe, expect, it } from 'vitest';
import { padUsed, type DrumChannel, type Project } from '../../src/project/model';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { createDefaultProject } from './helpers';

const drums = (p: Project) => p.channels.find((c): c is DrumChannel => c.kind === 'drums')!;

describe('drum sounds in the channel rack', () => {
  it('a new project shows the first 8 drum sounds', () => {
    expect(drums(createDefaultProject()).pads.map((p) => !!p.hidden)).toEqual([...Array(8).fill(false), ...Array(8).fill(true)]);
  });

  it('a removed sound stays removed after saving and opening', () => {
    const p = createDefaultProject();
    drums(p).pads[0].hidden = true;
    const back = parseProject(serializeProject(p)).project;
    expect(drums(back).pads[0].hidden).toBe(true);
    expect(drums(back).pads[1].hidden).toBeUndefined();
  });

  it('older files open looking the same: sounds 9-16 show only when used', () => {
    const p = createDefaultProject();
    drums(p).pads.forEach((pad) => delete pad.hidden);
    p.patterns[0].rows[11][0] = 100;
    const raw = JSON.parse(serializeProject(p));
    raw.version = 7;
    const back = parseProject(JSON.stringify(raw)).project;
    const hidden = drums(back).pads.map((x) => !!x.hidden);
    expect(hidden.slice(0, 8).every((h) => !h)).toBe(true);
    expect(hidden[11]).toBe(false);
    expect(hidden[12]).toBe(true);
    expect(padUsed(back, 11)).toBe(true);
  });
});
