import { padNoteKey, padUsed, type DrumChannel, type Project } from './model';

/**
 * Copy a drum sound (its sound, settings, and steps and notes in every
 * pattern) to a free drum slot. Returns the slot, or null when all 16 are in
 * use. A slot out of the rack that a pattern still plays isn't free.
 */
export function duplicatePad(p: Project, pad: number): number | null {
  const d = p.channels.find((c): c is DrumChannel => c.kind === 'drums');
  if (!d?.pads[pad]) return null;
  const to = d.pads.findIndex((x, i) => i !== pad && x.hidden && !padUsed(p, i));
  if (to < 0) return null;
  d.pads[to] = JSON.parse(JSON.stringify(d.pads[pad]));
  delete d.pads[to].hidden;
  for (const pat of p.patterns) {
    pat.rows[to] = [...pat.rows[pad]];
    const notes = pat.notes[padNoteKey(pad)];
    if (notes?.length) pat.notes[padNoteKey(to)] = notes.map((n) => ({ ...n, id: `${n.id}-c` }));
  }
  return to;
}
