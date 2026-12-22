/**
 * Recorded instruments: real instruments sampled note by note, shipped as
 * small audio files (public/instruments) and described by recorded.json, which
 * scripts/build-recorded-sounds.mjs writes. Credits: docs/CREDITS.md.
 *
 * An instrument here with the same id as a synthesised one (tonal.ts) takes
 * its place, so songs that already use that id get the recording. The
 * synthesised one stays as a stand-in if the files cannot be read.
 */
import data from './recorded.json';
import { findTonal, TONAL_INSTRUMENTS } from './tonal';

export interface RecordedSample {
  /** The MIDI note that was recorded. */
  note: number;
  file: string;
  /** How far the recording is from that note's exact pitch, in cents. */
  cents?: number;
  /** Loop points in seconds, for instruments that sustain while a note is held. */
  loop?: number[];
}
/** Samples of one playing strength; `upTo` is the highest velocity (0-1) that uses it. */
export interface RecordedLayer { upTo: number; samples: RecordedSample[] }
export interface RecordedInstrument {
  id: string;
  name: string;
  source: string;
  low: number;
  high: number;
  /** Turned up by this much when played (the files leave room for sharp peaks). */
  gain: number;
  layers: RecordedLayer[];
}

export const RECORDED_INSTRUMENTS: RecordedInstrument[] = data;

const byId = new Map(RECORDED_INSTRUMENTS.map((i) => [i.id, i]));
export function findRecorded(id: string): RecordedInstrument | undefined {
  return byId.get(id);
}

export interface InstrumentInfo { id: string; name: string; low: number; high: number }

/** Every built-in sampled instrument, recorded or synthesised, for lists and note ranges. */
export const ALL_INSTRUMENTS: InstrumentInfo[] = [
  ...TONAL_INSTRUMENTS.map((t) => byId.get(t.id) ?? t),
  ...RECORDED_INSTRUMENTS.filter((r) => !TONAL_INSTRUMENTS.some((t) => t.id === r.id)),
].map(({ id, name, low, high }) => ({ id, name, low, high }));

export function instrumentInfo(id: string): InstrumentInfo {
  return ALL_INSTRUMENTS.find((i) => i.id === id) ?? findTonal(id);
}

const nearestIn = (samples: RecordedSample[], note: number): RecordedSample =>
  samples.reduce((a, b) => (Math.abs(b.note - note) < Math.abs(a.note - note) ? b : a));

/** Further than this from a recorded note, another layer's closer recording sounds more natural. */
const FAR = 4;

/** The recording to play for a note: right strength first, unless only another strength was recorded near it. */
export function pickSample(inst: RecordedInstrument, note: number, velocity: number): RecordedSample {
  const at = Math.max(0, inst.layers.findIndex((l) => velocity <= l.upTo));
  const wanted = nearestIn(inst.layers[at].samples, note);
  const off = Math.abs(wanted.note - note);
  if (off <= FAR) return wanted;
  const other = nearestIn(inst.layers.flatMap((l) => l.samples), note);
  return Math.abs(other.note - note) < off ? other : wanted;
}

/** Playback speed that turns a recording into the note asked for. */
export function sampleRateFor(s: RecordedSample, note: number): number {
  return Math.pow(2, (note - s.note - (s.cents ?? 0) / 100) / 12);
}

// ---------- loading ----------

interface Loaded { promise: Promise<AudioBuffer>; buffer?: AudioBuffer }
/** Decoded recordings, shared by live playing, previews and export. */
const cache = new Map<string, Loaded>();
/** How many live channels use each instrument; the rest are dropped after a while to free memory. */
const users = new Map<string, number>();
const SWEEP_AFTER = 45_000;
let sweepTimer: ReturnType<typeof setTimeout> | undefined;

function sweepLater(): void {
  clearTimeout(sweepTimer);
  sweepTimer = setTimeout(() => {
    for (const key of cache.keys()) if (!users.get(key.slice(0, key.indexOf('/')))) cache.delete(key);
  }, SWEEP_AFTER);
}

export function keepLoaded(id: string): void {
  users.set(id, (users.get(id) ?? 0) + 1);
}
export function letGo(id: string): void {
  users.set(id, Math.max(0, (users.get(id) ?? 0) - 1));
  sweepLater();
}

export function loadedSample(inst: RecordedInstrument, s: RecordedSample): AudioBuffer | undefined {
  return cache.get(`${inst.id}/${s.file}`)?.buffer;
}

async function fetchSample(ctx: BaseAudioContext, key: string): Promise<AudioBuffer> {
  const res = await fetch(new URL(`instruments/${key}`, document.baseURI));
  if (!res.ok) throw new Error(`Could not load ${key} (${res.status})`);
  return ctx.decodeAudioData(await res.arrayBuffer());
}

export function loadSample(ctx: BaseAudioContext, inst: RecordedInstrument, s: RecordedSample): Promise<AudioBuffer> {
  const key = `${inst.id}/${s.file}`;
  const have = cache.get(key);
  if (have) return have.promise;
  const entry: Loaded = { promise: fetchSample(ctx, key) };
  entry.promise.then((b) => { entry.buffer = b; }, () => cache.delete(key)); // a failed load may be tried again later
  cache.set(key, entry);
  if (!users.get(inst.id)) sweepLater();
  return entry.promise;
}
