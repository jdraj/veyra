import type Anthropic from '@anthropic-ai/sdk';
import { PPQ } from '../engine/transport/timing';
import { createPattern, currentPattern, findChannel, isInstrument, MAX_CHANNELS, newId, padOfKey, PATTERN_LENGTHS, patternTicks, type Note, type Project } from '../project/model';
import { createInstrumentChannel } from '../project/newChannel';
import { createEffect } from '../project/effects';
import { ATMOSPHERE_SYNTHS, INSTRUMENTS, STARTER_SYNTHS } from '../packs/builtin';
import { STEP_CHARS } from '../packs/types';
import { noteName } from '../midi/messages';

/**
 * The assistant's writing tools (phase A3): drum steps, piano roll notes,
 * patterns and new instrument channels. The assistant is told to use them
 * only when the person asks for music to be written or changed; a request
 * about the sound or the mix leaves the notes alone.
 */

type Tool = Anthropic.Beta.BetaTool;

const SYNTH_PRESETS = [...STARTER_SYNTHS.presets, ...ATMOSPHERE_SYNTHS.presets];
const PRESET_IDS = [...INSTRUMENTS.map((x) => x.id), ...SYNTH_PRESETS.map((x) => x.id)];

export const WRITING_TOOL_NAMES = new Set(['add_instrument', 'set_pattern', 'set_drum_steps', 'write_notes', 'edit_notes', 'humanize', 'set_drum_sound']);

/** What the writing tools know beyond the project: the piano roll selection and the drum sounds on offer. */
export interface WritingContext {
  /** Notes selected in the piano roll, by id. */
  selectedNoteIds: string[];
  /** Drum sounds from the loaded kits that a drum row can use. */
  drumSounds: { id: string; name: string; category?: string }[];
}
let context: WritingContext = { selectedNoteIds: [], drumSounds: [] };
export function setWritingContext(c: Partial<WritingContext>): void { context = { ...context, ...c }; }
export const writingContext = (): WritingContext => context;

export function writingTools(): Tool[] {
  const presetList = [
    ...INSTRUMENTS.map((x) => `${x.id} (${x.name}, ${x.category})`),
    ...SYNTH_PRESETS.map((x) => `${x.id} (${x.name}, synth ${x.category})`),
  ].join('; ');
  return [
    {
      name: 'add_instrument',
      description: `Add a new instrument channel, ready for notes. Use it only when the song needs an instrument it doesn't have yet. Give it a name, and in the same reply write its notes with write_notes using that name as the target. Presets: ${presetList}.`,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['preset'],
        properties: { preset: { type: 'string', enum: PRESET_IDS }, name: { type: 'string', description: 'Optional channel name, e.g. "Country Guitar"' } },
      },
    },
    {
      name: 'set_pattern',
      description: `Start a new empty pattern (new_pattern: true), or a copy of the current one to make a variation of it (duplicate: true), so the user's current pattern stays as it is; or change the current pattern's length in 16th-note steps (${PATTERN_LENGTHS.join(', ')}) and swing (50 straight .. 75 heavy shuffle). The pattern that is current is the one the other writing tools write into.`,
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          clear_parts: { type: 'array', items: { type: 'string' }, description: 'After any copy: empty these parts of the current pattern, by target ("drums" for every drum row, "drums:N", or an instrument channel). Use it to make a drop or breakdown version without, say, the drums.' },
          new_pattern: { type: 'boolean' }, duplicate: { type: 'boolean', description: 'Copy the current pattern (steps and notes) as a new pattern and work on the copy' }, name: { type: 'string' },
          steps: { type: 'number', enum: PATTERN_LENGTHS }, swing: { type: 'number', minimum: 50, maximum: 75 },
        },
      },
    },
    {
      name: 'set_drum_steps',
      description: 'Program one drum sound\'s row in the current pattern\'s step sequencer, replacing that row. One character per 16th-note step: "X" accent, "x" normal hit, "o" soft ghost note, "-" rest. A shorter string repeats to fill the pattern, so "x---" is a hit on every beat. With from_step, only the steps from there on are written (no repeating) and the rest of the row is kept: use it for fills, e.g. the last 4 steps of the pattern. Call it once per drum sound, all in the same reply.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target', 'steps'],
        properties: {
          target: { type: 'string', description: 'A drum sound, "drums:0" to "drums:15", from the project summary' },
          steps: { type: 'string', pattern: '^[Xxo\\-.]+$' },
          from_step: { type: 'number', minimum: 0, description: 'First step to write (0 = the first). Leave out to replace the whole row.' },
        },
      },
    },
    {
      name: 'write_notes',
      description: 'Write notes into the piano roll of an instrument channel (or of a drum sound, for melodic 808s) in the current pattern. Times are in beats from the start of the pattern (1 beat = a quarter note; 0.25 = a 16th). Chords are notes with the same start. By default this replaces the channel\'s notes in this pattern; set replace false to add to them. Pitches are note names with an octave ("C4" is middle C, "F#2", "Bb3") or MIDI numbers.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target', 'notes'],
        properties: {
          target: { type: 'string', description: 'An instrument channel target, or "drums:N". For a channel added with add_instrument in this same reply, give the name you gave it.' },
          replace: { type: 'boolean' },
          notes: {
            type: 'array', maxItems: 256,
            items: {
              type: 'object', additionalProperties: false, required: ['pitch', 'start', 'length'],
              properties: {
                pitch: { type: ['string', 'number'] },
                start: { type: 'number', minimum: 0, description: 'Start, in beats' },
                length: { type: 'number', minimum: 0.0625, description: 'Length, in beats' },
                velocity: { type: 'number', minimum: 1, maximum: 127 },
              },
            },
          },
        },
      },
    },
    {
      name: 'edit_notes',
      description: 'Change notes already in a part of the current pattern: the notes the user selected in the piano roll ("selected", see the project summary), all of them, or those in a range of beats. Moves are relative: transpose in semitones (12 = an octave), shift in beats, scale velocity or length. Or delete them. Use this to change a melody or chords without rewriting them.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target', 'which'],
        properties: {
          target: { type: 'string', description: 'An instrument channel target, or "drums:N"' },
          which: { type: 'string', enum: ['selected', 'all', 'range'] },
          from_beat: { type: 'number', minimum: 0, description: 'For "range": first beat (notes starting at or after it)' },
          to_beat: { type: 'number', minimum: 0, description: 'For "range": notes starting before this beat' },
          transpose_semitones: { type: 'number', minimum: -48, maximum: 48 },
          shift_beats: { type: 'number' },
          set_velocity: { type: 'number', minimum: 1, maximum: 127 },
          velocity_scale: { type: 'number', minimum: 0.1, maximum: 3 },
          length_scale: { type: 'number', minimum: 0.1, maximum: 8 },
          delete: { type: 'boolean' },
        },
      },
    },
    {
      name: 'humanize',
      description: 'Make a part feel played rather than programmed: small random changes to velocity (drum steps and notes) and timing (notes only; steps stay on the grid). Target an instrument channel, one drum sound ("drums:N"), or the drum channel to do every drum row.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: {
          target: { type: 'string' },
          velocity_amount: { type: 'number', minimum: 0, maximum: 0.5, description: 'How much velocity varies, 0..0.5 (0.15 is subtle)' },
          timing_ms: { type: 'number', minimum: 0, maximum: 40, description: 'Largest timing push or pull in milliseconds (8 is subtle)' },
          which: { type: 'string', enum: ['selected', 'all'], description: 'For notes: only the selected ones, or all (default)' },
        },
      },
    },
    ...(context.drumSounds.length ? [{
      name: 'set_drum_sound',
      description: `Put a different drum sound on a drum row (its steps stay), e.g. a shaker or a rimshot for a style that needs one. Prefer an empty or hidden row (no steps in any pattern) so nothing the user made changes sound. Sounds: ${context.drumSounds.map((d) => `${d.id} (${d.name}${d.category ? `, ${d.category}` : ''})`).join('; ')}.`,
      input_schema: {
        type: 'object' as const, additionalProperties: false, required: ['target', 'sound'],
        properties: { target: { type: 'string', description: '"drums:0" to "drums:15"' }, sound: { type: 'string', enum: context.drumSounds.map((d) => d.id) } },
      },
    } as Tool] : []),
  ];
}

export class WritingError extends Error {}

const LETTER: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** "C4" = 60, "F#2", "Bb3", or a MIDI number. Null if it can't be read. */
export function parsePitch(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v >= 0 && v <= 127 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*([A-Ga-g])([#b♯♭]?)(-?\d)\s*$/.exec(v);
  if (!m) return /^\s*\d+\s*$/.test(v) ? parsePitch(Number(v)) : null;
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] ? -1 : 0;
  const n = (Number(m[3]) + 1) * 12 + LETTER[m[1].toLowerCase()] + acc;
  return n >= 0 && n <= 127 ? n : null;
}

const beatsToTicks = (b: number) => Math.round((b * PPQ) / (PPQ / 8)) * (PPQ / 8); // to the nearest 32nd

/** Run one writing tool. Returns the line for the person and the text for the model. */
export function runWritingTool(p: Project, name: string, input: Record<string, unknown>, nameOf: (t: string) => string): { text: string; change: string } {
  switch (name) {
    case 'add_instrument': {
      if (p.channels.length >= MAX_CHANNELS) throw new WritingError(`The project already has ${MAX_CHANNELS} channels.`);
      const inst = INSTRUMENTS.find((x) => x.id === input.preset);
      const syn = SYNTH_PRESETS.find((x) => x.id === input.preset);
      if (!inst && !syn) throw new WritingError('Unknown preset.');
      const label = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 40) : undefined;
      const ch = inst
        ? createInstrumentChannel(p, { kind: 'sampled', instrumentId: inst.instrumentId, name: label ?? inst.name, params: inst.params, presetName: inst.name, reverb: inst.reverb, effects: (inst.effects ?? []).map((e) => createEffect(e.type, e.params)) })
        : createInstrumentChannel(p, { kind: 'synth', name: label ?? syn!.name, params: syn!.params, presetName: syn!.name, reverb: syn!.reverb });
      p.channels.push(ch);
      return { text: JSON.stringify({ ok: true, target: ch.id, name: ch.name }), change: `added ${ch.name}` };
    }
    case 'set_pattern': {
      const parts: string[] = [];
      let pat = currentPattern(p);
      const steps = PATTERN_LENGTHS.includes(input.steps as number) ? (input.steps as number) : null;
      if (input.duplicate === true) {
        const copy = structuredClone(pat);
        copy.id = newId('pat');
        copy.name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : `${pat.name} variation`;
        for (const list of Object.values(copy.notes)) for (const n of list) n.id = newId('note');
        p.patterns.splice(p.patterns.indexOf(pat) + 1, 0, copy);
        p.currentPatternId = copy.id;
        pat = copy;
        parts.push(`copied the pattern as "${pat.name}"`);
        if (steps && steps !== pat.steps) {
          pat.rows = pat.rows.map((row) => Array.from({ length: steps }, (_, i) => row[i] ?? 0));
          pat.steps = steps;
        }
      } else if (input.new_pattern === true) {
        const label = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : `Pattern ${p.patterns.length + 1}`;
        pat = createPattern(label, steps ?? pat.steps);
        p.patterns.push(pat);
        p.currentPatternId = pat.id;
        parts.push(`new pattern "${pat.name}"`);
      } else {
        if (typeof input.name === 'string' && input.name.trim()) { pat.name = input.name.trim().slice(0, 60); parts.push(`renamed pattern to "${pat.name}"`); }
        if (steps && steps !== pat.steps) {
          pat.rows = pat.rows.map((row) => Array.from({ length: steps }, (_, i) => row[i] ?? 0));
          pat.steps = steps;
          parts.push(`pattern length ${steps} steps`);
        }
      }
      if (Array.isArray(input.clear_parts)) {
        const drums = p.channels.find((c) => c.kind === 'drums');
        const cleared: string[] = [];
        for (const raw of input.clear_parts) {
          const t = String(raw);
          const pad = padOfKey(t);
          if (drums && t === drums.id) { pat.rows = pat.rows.map((row) => row.map(() => 0)); cleared.push('drums'); continue; }
          if (pad !== null && pad >= 0 && pad < 16) { pat.rows[pad] = pat.rows[pad].map(() => 0); delete pat.notes[t]; cleared.push(nameOf(t)); continue; }
          const c = findChannel(p, t) ?? p.channels.find((x) => x.name.toLowerCase() === t.trim().toLowerCase());
          if (c && isInstrument(c)) { delete pat.notes[c.id]; cleared.push(c.name); }
        }
        if (cleared.length) parts.push(`without ${cleared.join(', ')}`);
      }
      if (typeof input.swing === 'number' && Number.isFinite(input.swing)) {
        pat.swing = Math.round(Math.min(75, Math.max(50, input.swing)));
        parts.push(`swing ${pat.swing}`);
      }
      if (!parts.length) throw new WritingError('Nothing to change.');
      return { text: JSON.stringify({ ok: true, pattern: pat.name, steps: pat.steps, beats: pat.steps / 4, swing: pat.swing }), change: parts.join(', ') };
    }
    case 'set_drum_steps': {
      const t = String(input.target ?? '');
      const pad = padOfKey(t);
      const drums = p.channels.find((c) => c.kind === 'drums');
      if (pad === null || pad < 0 || pad > 15 || drums?.kind !== 'drums') throw new WritingError('target must be a drum sound, "drums:0" to "drums:15".');
      const chars = String(input.steps ?? '').replace(/\./g, '-');
      if (!chars || /[^Xxo-]/.test(chars)) throw new WritingError('steps may only use X, x, o and -.');
      const pat = currentPattern(p);
      const from = typeof input.from_step === 'number' && Number.isFinite(input.from_step) ? Math.floor(input.from_step) : null;
      if (from === null) pat.rows[pad] = Array.from({ length: pat.steps }, (_, i) => STEP_CHARS[chars[i % chars.length]] ?? 0);
      else {
        if (from < 0 || from >= pat.steps) throw new WritingError(`from_step must be 0 to ${pat.steps - 1}.`);
        const row = Array.from({ length: pat.steps }, (_, i) => pat.rows[pad]?.[i] ?? 0);
        for (let i = 0; i < chars.length && from + i < pat.steps; i++) row[from + i] = STEP_CHARS[chars[i]] ?? 0;
        pat.rows[pad] = row;
      }
      // A row taken out of the rack comes back when the AI writes on it.
      if (drums.pads[pad].hidden) delete drums.pads[pad].hidden;
      const hits = pat.rows[pad].filter((v) => v > 0).length;
      return { text: JSON.stringify({ ok: true, target: t, hits, row: rowString(pat.rows[pad]) }), change: `drum steps for ${nameOf(t)}` };
    }
    case 'write_notes': {
      const asked = String(input.target ?? '');
      const pad = padOfKey(asked);
      // A channel added in the same reply can be named instead of its target.
      const c = pad === null ? findChannel(p, asked) ?? p.channels.find((x) => x.name.toLowerCase() === asked.trim().toLowerCase()) : null;
      const t = c ? c.id : asked;
      if (pad === null && (!c || !isInstrument(c))) throw new WritingError(`No instrument channel "${t}". Use a target from the project summary, or add_instrument first.`);
      if (pad !== null && (pad < 0 || pad > 15)) throw new WritingError(`No drum sound ${t}.`);
      if (!Array.isArray(input.notes)) throw new WritingError('notes is missing.');
      const pat = currentPattern(p);
      const len = patternTicks(pat);
      const out: Note[] = [];
      let skipped = 0;
      for (const raw of input.notes.slice(0, 256)) {
        const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const pitch = parsePitch(n.pitch);
        const start = typeof n.start === 'number' && Number.isFinite(n.start) ? beatsToTicks(n.start) : -1;
        const length = typeof n.length === 'number' && Number.isFinite(n.length) ? Math.max(PPQ / 16, beatsToTicks(n.length)) : 0;
        if (pitch === null || start < 0 || start >= len || length <= 0) { skipped++; continue; }
        const velocity = typeof n.velocity === 'number' && Number.isFinite(n.velocity) ? Math.round(Math.min(127, Math.max(1, n.velocity))) : 100;
        out.push({ id: newId('note'), pitch, start, length: Math.min(length, len - start), velocity });
      }
      if (!out.length) throw new WritingError(`None of the notes fit: the pattern is ${pat.steps / 4} beats long (starts 0 to ${pat.steps / 4 - 0.25}), and pitches look like "C4".`);
      pat.notes[t] = input.replace === false ? [...(pat.notes[t] ?? []), ...out] : out;
      return {
        text: JSON.stringify({ ok: true, target: t, written: out.length, ...(skipped ? { skipped_outside_pattern_or_unreadable: skipped } : {}), total_notes: pat.notes[t].length }),
        change: `${out.length} note${out.length === 1 ? '' : 's'} for ${nameOf(t)}`,
      };
    }
    case 'edit_notes': {
      const { t, list } = notesTarget(p, input.target);
      const pat = currentPattern(p);
      const len = patternTicks(pat);
      const picked = pickNotes(list, input);
      if (!picked.length) throw new WritingError(input.which === 'selected' ? 'No notes are selected in this part. Ask the user to select some, or use "all" or "range".' : 'No notes match.');
      if (input.delete === true) {
        const gone = new Set(picked.map((n) => n.id));
        pat.notes[t] = list.filter((n) => !gone.has(n.id));
        return { text: JSON.stringify({ ok: true, target: t, deleted: gone.size, total_notes: pat.notes[t].length }), change: `deleted ${gone.size} note${gone.size === 1 ? '' : 's'} of ${nameOf(t)}` };
      }
      const num = (k: string) => (typeof input[k] === 'number' && Number.isFinite(input[k]) ? (input[k] as number) : null);
      const tr = num('transpose_semitones'), shift = num('shift_beats'), setVel = num('set_velocity'), velScale = num('velocity_scale'), lenScale = num('length_scale');
      if (tr === null && shift === null && setVel === null && velScale === null && lenScale === null) throw new WritingError('Nothing to change.');
      for (const n of picked) {
        if (tr !== null) n.pitch = Math.max(0, Math.min(127, n.pitch + Math.round(tr)));
        if (shift !== null) n.start = Math.max(0, Math.min(len - 1, n.start + beatsToTicks(shift)));
        if (setVel !== null) n.velocity = Math.round(Math.min(127, Math.max(1, setVel)));
        if (velScale !== null) n.velocity = Math.round(Math.min(127, Math.max(1, n.velocity * velScale)));
        if (lenScale !== null) n.length = Math.max(PPQ / 16, Math.round(n.length * lenScale));
        n.length = Math.min(n.length, len - n.start);
      }
      return { text: JSON.stringify({ ok: true, target: t, changed: picked.length, notes: notesSummary(picked, 32) }), change: `edited ${picked.length} note${picked.length === 1 ? '' : 's'} of ${nameOf(t)}` };
    }
    case 'humanize': {
      const asked = String(input.target ?? '');
      const pat = currentPattern(p);
      const velAmt = typeof input.velocity_amount === 'number' ? Math.min(0.5, Math.max(0, input.velocity_amount)) : 0.15;
      const ms = typeof input.timing_ms === 'number' ? Math.min(40, Math.max(0, input.timing_ms)) : 8;
      const jitter = () => Math.random() * 2 - 1;
      const vary = (v: number) => Math.round(Math.min(127, Math.max(1, v * (1 + jitter() * velAmt))));
      const drums = p.channels.find((c) => c.kind === 'drums');
      const pad = padOfKey(asked);
      const rows = drums && asked === drums.id ? pat.rows.map((_, i) => i) : pad !== null && pad >= 0 && pad < 16 ? [pad] : [];
      let steps = 0;
      for (const r of rows) pat.rows[r] = pat.rows[r].map((v) => (v > 0 ? (steps++, vary(v)) : 0));
      let notes = 0;
      if (!(drums && asked === drums.id)) {
        const { t, list } = notesTarget(p, asked, rows.length > 0);
        const picked = list.length ? pickNotes(list, { which: input.which === 'selected' ? 'selected' : 'all' }) : [];
        const maxTicks = Math.round((ms / 1000) * (p.tempo / 60) * PPQ);
        const len = patternTicks(pat);
        for (const n of picked) {
          n.velocity = vary(n.velocity);
          n.start = Math.max(0, Math.min(len - 1, n.start + Math.round(jitter() * maxTicks)));
          n.length = Math.min(n.length, len - n.start);
          notes++;
        }
        if (picked.length) pat.notes[t] = [...list];
      }
      if (!steps && !notes) throw new WritingError('Nothing to humanise: that part has no steps or notes in this pattern.');
      return { text: JSON.stringify({ ok: true, target: asked, steps_varied: steps, notes_varied: notes }), change: `humanised ${nameOf(asked)}` };
    }
    case 'set_drum_sound': {
      const t = String(input.target ?? '');
      const pad = padOfKey(t);
      const drums = p.channels.find((c) => c.kind === 'drums');
      if (pad === null || pad < 0 || pad > 15 || drums?.kind !== 'drums') throw new WritingError('target must be a drum sound, "drums:0" to "drums:15".');
      const sound = context.drumSounds.find((d) => d.id === input.sound);
      if (!sound) throw new WritingError('Unknown sound. Use one from the list.');
      drums.pads[pad].soundId = sound.id;
      if (drums.pads[pad].hidden) delete drums.pads[pad].hidden;
      return { text: JSON.stringify({ ok: true, target: t, sound: sound.name }), change: `${sound.name} on drum row ${pad + 1}` };
    }
    default:
      throw new WritingError(`Unknown tool ${name}.`);
  }
}

/** A drum row as the same characters the tool takes. */
export function rowString(row: number[]): string {
  return row.map((v) => (v <= 0 ? '-' : v >= 120 ? 'X' : v < 70 ? 'o' : 'x')).join('');
}

/** Notes as compact [name, start beat, length in beats, velocity] lists for the project summary. */
export function notesSummary(notes: Note[], max = 96): (string | number)[][] {
  return [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch).slice(0, max)
    .map((n) => [noteName(n.pitch), Math.round((n.start / PPQ) * 1000) / 1000, Math.round((n.length / PPQ) * 1000) / 1000, n.velocity]);
}

/** The notes of a part in the current pattern (an instrument channel by target or name, or "drums:N"). */
function notesTarget(p: Project, raw: unknown, optional = false): { t: string; list: Note[] } {
  const asked = String(raw ?? '');
  const pad = padOfKey(asked);
  const c = pad === null ? findChannel(p, asked) ?? p.channels.find((x) => x.name.toLowerCase() === asked.trim().toLowerCase()) : null;
  if (pad === null && (!c || !isInstrument(c))) {
    if (optional) return { t: asked, list: [] };
    throw new WritingError(`No instrument channel "${asked}".`);
  }
  const t = c ? c.id : asked;
  return { t, list: currentPattern(p).notes[t] ?? [] };
}

/** Which notes an edit applies to: the piano roll selection, all, or a range of beats. */
function pickNotes(list: Note[], input: Record<string, unknown>): Note[] {
  if (input.which === 'selected') {
    const sel = new Set(context.selectedNoteIds);
    return list.filter((n) => sel.has(n.id));
  }
  if (input.which === 'range') {
    const from = typeof input.from_beat === 'number' ? input.from_beat * PPQ : 0;
    const to = typeof input.to_beat === 'number' ? input.to_beat * PPQ : Infinity;
    return list.filter((n) => n.start >= from && n.start < to);
  }
  return list;
}

