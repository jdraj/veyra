import type Anthropic from '@anthropic-ai/sdk';
import { ticksPerBar } from '../engine/transport/timing';
import { audioClipTicks, clipLength, newId, TRACK_COUNT, type Pattern, type Project } from '../project/model';

/**
 * The assistant's arranging tools (roadmap stage 3): pattern clips on the
 * song timeline, named sections, and the timeline tracks. Bars are counted
 * from 1, as the timeline ruler shows them; tracks from 1 to 8.
 */

type Tool = Anthropic.Beta.BetaTool;

export const ARRANGE_TOOL_NAMES = new Set(['place_pattern', 'clear_timeline', 'set_section', 'set_track']);

export function arrangeTools(): Tool[] {
  return [
    {
      name: 'place_pattern',
      description: 'Place a pattern on the song timeline as a clip. It repeats to fill the length. Bars count from 1 like the timeline ruler. Several clips can play at once on different tracks (e.g. a drum pattern on track 1 and a chords pattern on track 2). Leave out track to use the first track that is free there.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['pattern', 'start_bar'],
        properties: {
          pattern: { type: 'string', description: 'The pattern\'s name, from the project summary' },
          start_bar: { type: 'number', minimum: 1 },
          bars: { type: 'number', minimum: 0.25, maximum: 256, description: 'How long the clip plays, in bars (default: one pattern length)' },
          track: { type: 'number', minimum: 1, maximum: TRACK_COUNT },
        },
      },
    },
    {
      name: 'clear_timeline',
      description: 'Remove pattern clips from the timeline: those that start from from_bar up to (not including) to_bar, on one track or all. Leave out the bars to clear the whole timeline. Samples placed on the timeline are never removed. Only clear what the user asked you to rearrange.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          from_bar: { type: 'number', minimum: 1 }, to_bar: { type: 'number', minimum: 1 },
          track: { type: 'number', minimum: 1, maximum: TRACK_COUNT },
        },
      },
    },
    {
      name: 'set_section',
      description: 'Name a section of the song at a bar ("Intro", "Verse 1", "Chorus", "Drop", "Outro"). It shows on the timeline ruler and lasts until the next section. An empty name removes the section at that bar.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['bar', 'name'],
        properties: { bar: { type: 'number', minimum: 1 }, name: { type: 'string', maxLength: 30 } },
      },
    },
    {
      name: 'set_track',
      description: 'Name, mute or solo one of the 8 timeline tracks. Muting a track silences every clip on it for the whole song; for a drop in one section, place a copy of the pattern without the part instead.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['track'],
        properties: { track: { type: 'number', minimum: 1, maximum: TRACK_COUNT }, name: { type: 'string', maxLength: 40 }, mute: { type: 'boolean' }, solo: { type: 'boolean' } },
      },
    },
  ];
}

export class ArrangeError extends Error {}

const findPattern = (p: Project, name: unknown): Pattern | undefined => {
  const n = String(name ?? '').trim().toLowerCase();
  return p.patterns.find((x) => x.id === name) ?? p.patterns.find((x) => x.name.toLowerCase() === n)
    ?? (n === 'current' ? p.patterns.find((x) => x.id === p.currentPatternId) : undefined);
};

/** Where every clip on a lane sits, in ticks: [start, end). */
function laneSpans(p: Project, lane: number): [number, number][] {
  const out: [number, number][] = [];
  for (const c of p.clips) {
    const pat = p.patterns.find((x) => x.id === c.patternId);
    if (c.lane === lane && pat) out.push([c.start, c.start + clipLength(c, pat)]);
  }
  for (const a of p.audioClips) if (a.lane === lane) out.push([a.start, a.start + audioClipTicks(a, p.tempo)]);
  return out;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function runArrangeTool(p: Project, name: string, input: Record<string, unknown>): { text: string; change: string } {
  const bar = ticksPerBar(p.timeSignature);
  const toTicks = (b: number) => Math.round((b - 1) * bar);
  switch (name) {
    case 'place_pattern': {
      const pat = findPattern(p, input.pattern);
      if (!pat) throw new ArrangeError(`No pattern "${String(input.pattern)}". Patterns: ${p.patterns.map((x) => x.name).join(', ')}.`);
      const startBar = num(input.start_bar);
      if (startBar === null || startBar < 1) throw new ArrangeError('start_bar must be 1 or more.');
      const start = toTicks(Math.round(startBar * 4) / 4);
      const bars = num(input.bars);
      const length = bars !== null ? Math.max(60, Math.round((Math.round(bars * 4) / 4) * bar)) : undefined;
      const len = length ?? clipLength({ id: '', patternId: pat.id, lane: 0, start: 0 }, pat);
      let lane: number;
      const asked = num(input.track);
      if (asked !== null) {
        lane = Math.round(asked) - 1;
        if (lane < 0 || lane >= TRACK_COUNT) throw new ArrangeError(`track must be 1 to ${TRACK_COUNT}.`);
      } else {
        lane = Array.from({ length: TRACK_COUNT }, (_, i) => i).find((l) => laneSpans(p, l).every(([a, b]) => b <= start || a >= start + len)) ?? -1;
        if (lane < 0) throw new ArrangeError('Every track is busy there. Clear some clips first or pick a track.');
      }
      // A clip on the same track that overlaps would play over this one: trim or remove it.
      p.clips = p.clips.filter((c) => {
        if (c.lane !== lane) return true;
        const cp = p.patterns.find((x) => x.id === c.patternId);
        if (!cp) return true;
        const end = c.start + clipLength(c, cp);
        if (end <= start || c.start >= start + len) return true;
        if (c.start < start) { c.length = start - c.start; return true; }
        return false;
      });
      p.clips.push({ id: newId('clip'), patternId: pat.id, lane, start, ...(length !== undefined ? { length } : {}) });
      const barsNow = Math.round((len / bar) * 100) / 100;
      return { text: JSON.stringify({ ok: true, pattern: pat.name, track: lane + 1, start_bar: startBar, bars: barsNow }), change: `placed ${pat.name} at bar ${startBar}` };
    }
    case 'clear_timeline': {
      const from = num(input.from_bar), to = num(input.to_bar), track = num(input.track);
      const a = from !== null ? toTicks(from) : -Infinity, b = to !== null ? toTicks(to) : Infinity;
      const before = p.clips.length;
      p.clips = p.clips.filter((c) => !(c.start >= a && c.start < b && (track === null || c.lane === Math.round(track) - 1)));
      const removed = before - p.clips.length;
      if (!removed) throw new ArrangeError('No pattern clips start there.');
      return { text: JSON.stringify({ ok: true, removed }), change: `removed ${removed} clip${removed === 1 ? '' : 's'} from the timeline` };
    }
    case 'set_section': {
      const at = num(input.bar);
      if (at === null || at < 1) throw new ArrangeError('bar must be 1 or more.');
      const start = toTicks(Math.round(at));
      const label = String(input.name ?? '').trim().slice(0, 30);
      p.markers = p.markers.filter((m) => m.start !== start);
      if (label) p.markers.push({ start, name: label });
      p.markers.sort((x, y) => x.start - y.start);
      return { text: JSON.stringify({ ok: true, bar: Math.round(at), name: label || null }), change: label ? `section "${label}" at bar ${Math.round(at)}` : `removed the section at bar ${Math.round(at)}` };
    }
    case 'set_track': {
      const n = num(input.track);
      const lane = n === null ? -1 : Math.round(n) - 1;
      if (lane < 0 || lane >= TRACK_COUNT) throw new ArrangeError(`track must be 1 to ${TRACK_COUNT}.`);
      const t = p.tracks[lane] ?? (p.tracks[lane] = { name: `Track ${lane + 1}`, mute: false, solo: false });
      const parts: string[] = [];
      if (typeof input.name === 'string' && input.name.trim()) { t.name = input.name.trim().slice(0, 40); parts.push(`named "${t.name}"`); }
      if (typeof input.mute === 'boolean') { t.mute = input.mute; parts.push(input.mute ? 'muted' : 'unmuted'); }
      if (typeof input.solo === 'boolean') { t.solo = input.solo; parts.push(input.solo ? 'soloed' : 'unsoloed'); }
      if (!parts.length) throw new ArrangeError('Nothing to change.');
      return { text: JSON.stringify({ ok: true, track: lane + 1, ...t }), change: `track ${lane + 1} ${parts.join(', ')}` };
    }
    default:
      throw new ArrangeError(`Unknown tool ${name}.`);
  }
}

/** The song timeline for the project summary, in bars and tracks counted from 1. */
export function arrangementSummary(p: Project, soundName: (id: string) => string | undefined) {
  const bar = ticksPerBar(p.timeSignature);
  const b = (t: number) => Math.round((t / bar) * 100) / 100;
  const clips = p.clips.map((c) => {
    const pat = p.patterns.find((x) => x.id === c.patternId)!;
    return { track: c.lane + 1, pattern: pat?.name ?? '?', start_bar: b(c.start) + 1, bars: pat ? b(clipLength(c, pat)) : 0 };
  }).sort((x, y) => x.start_bar - y.start_bar || x.track - y.track);
  const samples = p.audioClips.map((a) => ({ track: a.lane + 1, sample: soundName(a.soundId) ?? a.soundId, start_bar: b(a.start) + 1, bars: b(audioClipTicks(a, p.tempo)) }));
  const ends = [...clips.map((c) => c.start_bar - 1 + c.bars), ...samples.map((s) => s.start_bar - 1 + s.bars)];
  const tracks = p.tracks.map((t, i) => ({ track: i + 1, ...t })).filter((t) => t.mute || t.solo || t.name !== `Track ${t.track}`);
  return {
    song_length_bars: ends.length ? Math.ceil(Math.max(...ends)) : 0,
    sections: p.markers.map((m) => ({ bar: b(m.start) + 1, name: m.name })),
    clips,
    ...(samples.length ? { samples } : {}),
    ...(tracks.length ? { tracks_changed: tracks } : {}),
  };
}
