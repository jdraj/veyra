import { type AudioChannel, type Project, defaultComp, defaultEq, TRACK_COUNT } from './model';
import { channelId, uniqueName } from './newChannel';

/**
 * Lining a recorded take up with the music.
 *
 * You hear a note `outputLatency` after Veyra schedules it, and your voice
 * reaches Veyra `inputLatency` after you sing. So a sample captured at audio
 * time t belongs with the music Veyra scheduled at t - (output + input
 * latency) - any manual offset. Audio from before the record point (the
 * count-in) is trimmed off.
 */
export interface TakeTiming {
  /** Audio-clock time of the take's first sample. */
  firstTime: number;
  /** Playback anchor: `anchorTick` was scheduled at `anchorTime`. */
  anchorTick: number;
  anchorTime: number;
  secondsPerTick: number;
  /** Output + input + manual offset, in seconds. */
  latency: number;
  /** Where recording was started on the timeline (ticks); nothing before it is kept. */
  recordTick: number;
  /** Length of the take in seconds. */
  seconds: number;
}

/** Where the take goes (ticks) and how much of its start to cut (seconds); null if nothing is left. */
export function placeTake(t: TakeTiming): { start: number; trim: number } | null {
  const tick = t.anchorTick + (t.firstTime - t.latency - t.anchorTime) / t.secondsPerTick;
  let trim = 0;
  let start = tick;
  if (start < t.recordTick) {
    trim = (t.recordTick - start) * t.secondsPerTick;
    start = t.recordTick;
  }
  if (trim >= t.seconds - 0.05) return null;
  return { start: Math.round(start), trim };
}

/** The audio channel a track records into, created (named after the track) if it has none. Mutates `p`. */
export function ensureTrackChannel(p: Project, lane: number): AudioChannel {
  while (p.tracks.length <= lane && p.tracks.length < TRACK_COUNT) p.tracks.push({ name: `Track ${p.tracks.length + 1}`, mute: false, solo: false });
  const track = p.tracks[lane];
  const have = p.channels.find((c) => c.id === track.channel);
  if (have?.kind === 'audio') return have;
  const ch: AudioChannel = {
    kind: 'audio', id: channelId(p, `audio ${track.name}`), name: uniqueName(p, track.name),
    volume: 0.8, pan: 0, mute: false, solo: false, eq: defaultEq(), comp: defaultComp(), sends: { reverb: 0, delay: 0 }, effects: [],
  };
  p.channels.push(ch);
  track.channel = ch.id;
  return ch;
}

/** The next free take name for a track: "Take 3 - Vocals". */
export function takeName(existing: string[], track: string): string {
  let n = 1;
  const re = new RegExp(`^Take (\\d+) - ${track.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  for (const e of existing) { const m = re.exec(e); if (m) n = Math.max(n, Number(m[1]) + 1); }
  return `Take ${n} - ${track}`.slice(0, 60);
}


