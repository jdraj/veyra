import { expect, it } from 'vitest';
import { duplicatePad } from '../../src/project/duplicate';
import type { DrumChannel, Project } from '../../src/project/model';
import { createDefaultProject } from './helpers';

const pads = (p: Project) => p.channels.find((c): c is DrumChannel => c.kind === 'drums')!.pads;

it('copies a drum sound with its steps and notes to the first free slot', () => {
  const p = createDefaultProject();
  p.patterns[0].rows[8][0] = 90; // slot 9 is out of the rack but in use: not free
  p.patterns[0].rows[0][4] = 100;
  p.patterns[0].notes['drums:0'] = [{ id: 'n', pitch: 62, start: 0, length: 240, velocity: 100 }];
  pads(p)[0].pitch = -3;
  expect(duplicatePad(p, 0)).toBe(9);
  expect(pads(p)[9]).toEqual(pads(p)[0]);
  expect(p.patterns[0].rows[9]).toEqual(p.patterns[0].rows[0]);
  expect(p.patterns[0].notes['drums:9'][0].pitch).toBe(62);
  // The copy is separate: changing it leaves the original alone.
  p.patterns[0].rows[9][4] = 0;
  pads(p)[9].pitch = 5;
  expect(p.patterns[0].rows[0][4]).toBe(100);
  expect(pads(p)[0].pitch).toBe(-3);
});

it('does nothing when all 16 slots are in use', () => {
  const p = createDefaultProject();
  pads(p).forEach((x) => delete x.hidden);
  const before = structuredClone(p);
  expect(duplicatePad(p, 0)).toBeNull();
  expect(p).toEqual(before);
});
