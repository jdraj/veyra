import { PPQ, secondsPerTick, type Snap, type TimeSignature } from '../engine/transport/timing';
import type { ScaleId } from './scales';
import type { Effect } from './effects';
import type { VioletParams } from './violet';

/**
 * The project model: one plain, serialisable description of the whole song.
 * The UI draws it, the engine plays it, and saving writes it to disk.
 * Nothing here holds audio objects, so it can be cloned, diffed and undone.
 */

export const PROJECT_FORMAT = 'veyra-project';
export const PROJECT_VERSION = 11;

export type OscWave = 'sawtooth' | 'square' | 'triangle' | 'sine';

export interface SynthParams {
  wave: OscWave;
  cutoff: number; // Hz
  resonance: number; // filter Q
  envAmount: number; // 0..1, how far the filter opens on each note
  attack: number; // seconds
  decay: number; // seconds
  sustain: number; // 0..1
  release: number; // seconds
  detune: number; // cents between the two oscillators
  /** A slow wobble on the filter, for pads that move. Rate in Hz, depth 0..1 (up to +-2 octaves). */
  lfoRate: number;
  lfoDepth: number;
}

/**
 * Three-band EQ. Gains in dB (-12..+12). Every band's frequency can be moved
 * (the Sound shaper's EQ graph drags them); the mixer knobs set the gains.
 */
export interface EqSettings {
  low: number; // low shelf
  lowFreq: number; // Hz, 30..500 (default 120)
  mid: number; // bell
  midFreq: number; // Hz, 200..5000
  midQ: number; // bell width, 0.3..8 (higher = narrower)
  high: number; // high shelf
  highFreq: number; // Hz, 2000..16000 (default 8000)
}

export interface CompSettings {
  on: boolean;
  threshold: number; // dB, -40..0
  ratio: number; // 1..20
}

export interface ChannelBase {
  id: string;
  name: string;
  volume: number; // fader position 0..1 (0.8 = 0 dB)
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  eq: EqSettings;
  comp: CompSettings;
  /** Post-fader send levels to the shared reverb and delay, 0..1. */
  sends: { reverb: number; delay: number };
  /** Insert effects, in order (version 6). */
  effects: Effect[];
}

export const DELAY_DIVISIONS = ['1/4', '1/8', '1/8d', '1/8t', '1/16', '1/4d'] as const;
export type DelayDivision = (typeof DELAY_DIVISIONS)[number];

/** The two shared effects every channel can send to. */
export interface FxSettings {
  reverb: { decay: number }; // seconds, 0.3..6
  delay: { division: DelayDivision; feedback: number; tone: number }; // feedback 0..0.9, tone Hz 500..12000
}

export function delayTicks(d: DelayDivision): number {
  switch (d) {
    case '1/4': return PPQ;
    case '1/8': return PPQ / 2;
    case '1/8d': return (PPQ * 3) / 4;
    case '1/8t': return PPQ / 3;
    case '1/16': return PPQ / 4;
    case '1/4d': return (PPQ * 3) / 2;
  }
}

export function defaultEq(): EqSettings {
  return { low: 0, lowFreq: 120, mid: 0, midFreq: 1000, midQ: 0.9, high: 0, highFreq: 8000 };
}
export function defaultComp(): CompSettings {
  return { on: false, threshold: -18, ratio: 4 };
}
export function defaultFx(): FxSettings {
  return { reverb: { decay: 1.8 }, delay: { division: '1/8d', feedback: 0.35, tone: 4000 } };
}

/** Shaping one drum sound: fade in, hold, then fade out (cut a long 808 short, tighten a kick). */
export interface PadEnvelope {
  attack: number; // seconds, 0..0.5
  hold: number; // seconds, 0..4
  decay: number; // seconds, 0.005..4
}

export interface DrumPad {
  soundId: string;
  gain: number; // 0..1 pad level
  /** Tuning in semitones, -24..24 (missing = 0). */
  pitch?: number;
  /** Missing = the sample plays as recorded. */
  env?: PadEnvelope;
  /** This sound's own EQ (missing = flat), e.g. more low end on just the kick. */
  eq?: EqSettings;
  /** Effects on just this sound, before the drum channel's own (missing = none). */
  effects?: Effect[];
  /** Taken out of the channel rack (its MPK pad still plays it). Missing = shown. */
  hidden?: boolean;
  /** Muted or soloed on its own in the channel rack (missing = no). See audible.ts. */
  mute?: boolean;
  solo?: boolean;
}

export const PAD_ENV_DEFAULT: PadEnvelope = { attack: 0, hold: 0.25, decay: 0.4 };

export interface DrumChannel extends ChannelBase {
  kind: 'drums';
  kitId: string;
  pads: DrumPad[]; // 16 pads, matching the MPK mini's two banks
}

export interface SynthChannel extends ChannelBase {
  kind: 'synth';
  synth: SynthParams;
  presetName?: string;
}

/** Shaping for a sampled instrument (piano, guitar...). */
export interface SampledParams {
  attack: number; // seconds
  release: number; // seconds
  tone: number; // low-pass Hz, 500..18000
  /** After the attack, fall to `sustain` (0..1) over `decay` seconds. Missing = no fall. */
  decay?: number;
  sustain?: number;
}

/** An instrument played from recorded (here: synthesised) notes, like a piano or guitar. */
export interface SampledChannel extends ChannelBase {
  kind: 'sampled';
  instrumentId: string;
  params: SampledParams;
  presetName?: string;
}

/** A channel played by Violet, the full synth (version 11). */
export interface VioletChannel extends ChannelBase {
  kind: 'violet';
  violet: VioletParams;
  presetName?: string;
}

export type InstrumentChannel = SynthChannel | SampledChannel | VioletChannel;

/**
 * An audio channel (version 10): the mixer strip for a timeline track's
 * samples and recordings (vocals, say), so they get EQ, compression, effects
 * and sends like any channel. It has no notes; a track points to it.
 */
export interface AudioChannel extends ChannelBase {
  kind: 'audio';
}

export const MAX_CHANNELS = 32;
export type Channel = DrumChannel | InstrumentChannel | AudioChannel;

export function isInstrument(c: Channel): c is InstrumentChannel {
  return c.kind === 'synth' || c.kind === 'sampled' || c.kind === 'violet';
}

/**
 * Which part of a pattern a piano roll edits: an instrument channel's id, or
 * `drums:<pad>` for a drum sound played at different pitches (melodic 808s).
 */
export type NoteKey = string;
export const padNoteKey = (pad: number): NoteKey => `drums:${pad}`;
export function padOfKey(key: NoteKey): number | null {
  const m = /^drums:(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}
/** Middle C: a drum sound plays at its own pitch on this note. */
export const SAMPLE_ROOT = 60;

export function defaultSampled(): SampledParams {
  return { attack: 0.002, release: 0.35, tone: 18000 };
}

export interface LoopSettings {
  enabled: boolean;
  start: number; // ticks
  end: number; // ticks
}

/** Step lengths offered for patterns (in 16th-note steps). */
export const PATTERN_LENGTHS = [16, 32, 48, 64];
export const STEP_TICKS = PPQ / 4;

/**
 * A drum pattern: one row of steps per drum pad. Each step holds a velocity
 * (0 = off, 1..127 = on). Swing is 50 (straight) to 75 (heavy shuffle), the
 * same scale as the MPK mini's swing setting.
 */
export interface Pattern {
  id: string;
  name: string;
  steps: number;
  swing: number;
  rows: number[][]; // [pad][step]
  /** Piano roll notes, per instrument channel id or `drums:<pad>`. */
  notes: Record<NoteKey, Note[]>;
}

export function notesOf(p: Pattern, key: NoteKey): Note[] {
  return p.notes[key] ?? [];
}

export function allNotes(p: Pattern): Note[] {
  return Object.values(p.notes).flat();
}

/**
 * A note in a pattern's piano roll, played by the synth. Times are in ticks
 * from the start of the pattern; notes are cut off at the end of the pattern.
 */
export interface Note {
  id: string;
  pitch: number; // MIDI note number (60 = C4)
  start: number; // ticks
  length: number; // ticks
  velocity: number; // 1..127
}

/** A pattern placed on the arrangement timeline. */
export interface Clip {
  id: string;
  patternId: string;
  lane: number;
  start: number; // ticks
  /** How long the clip plays (ticks). The pattern repeats to fill it. Missing = one pattern length. */
  length?: number;
}

export function clipLength(c: Clip, pat: Pattern): number {
  return c.length ?? patternTicks(pat);
}

/**
 * A sample placed straight on the timeline (version 7): it plays once, from
 * its start, at its own speed (tempo changes don't stretch it).
 */
export interface AudioClip {
  id: string;
  soundId: string;
  lane: number;
  start: number; // ticks
  /** The whole sample's length in seconds, kept so the clip can be drawn and timed without the audio. */
  seconds: number;
  /** Trimmed length in ticks. Missing = the whole sample. */
  length?: number;
  /** Clip level, 0..1. */
  gain: number;
  /** Seconds cut from the start of the sample (version 10). Missing = 0. */
  trim?: number;
  /** Fade in and fade out, in seconds (version 10). Missing = none (a 3 ms anti-click fade still applies). */
  fadeIn?: number;
  fadeOut?: number;
}

/** How long an audio clip lasts on the timeline, in ticks, at the project's tempo. */
export function audioClipTicks(c: AudioClip, tempo: number): number {
  const full = Math.max(1, Math.round((c.seconds - (c.trim ?? 0)) / secondsPerTick(tempo)));
  return c.length !== undefined ? Math.min(c.length, full) : full;
}

/** A timeline track (lane). Muted tracks' clips don't play; if any track is soloed, only soloed ones do. */
export interface TrackSettings {
  name: string;
  mute: boolean;
  solo: boolean;
  /** The audio channel this track's samples and recordings play through (version 10). Missing = straight to the master. */
  channel?: string;
}
export const TRACK_COUNT = 8;

/** The audio channel a track plays through, if it has one. */
export function trackChannel(p: Project, lane: number): AudioChannel | undefined {
  const id = trackOf(p, lane).channel;
  const c = id ? p.channels.find((x) => x.id === id) : undefined;
  return c?.kind === 'audio' ? c : undefined;
}

export function trackOf(p: Project, lane: number): TrackSettings {
  return p.tracks[lane] ?? { name: `Track ${lane + 1}`, mute: false, solo: false };
}

/** Whether clips on this lane play, given every track's mute and solo. */
export function laneAudible(p: Project, lane: number): boolean {
  const t = trackOf(p, lane);
  if (t.mute) return false;
  return !p.tracks.some((x) => x?.solo) || t.solo;
}

/** A named section of the song (version 9), shown on the timeline ruler: "Intro", "Chorus"... */
export interface SectionMarker {
  /** Where it starts, in ticks (on a bar line). */
  start: number;
  name: string;
}

/** The song's key. Only used to highlight (and optionally snap to) scale notes. */
export interface KeySettings {
  root: number; // 0 = C .. 11 = B
  scale: ScaleId;
  snapToScale: boolean;
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: number;
  name: string;
  tempo: number;
  timeSignature: TimeSignature;
  loop: LoopSettings;
  snap: Snap;
  master: { volume: number; limiter: boolean };
  fx: FxSettings;
  channels: Channel[];
  patterns: Pattern[];
  currentPatternId: string;
  clips: Clip[];
  /** Samples placed straight on the timeline (version 7). */
  audioClips: AudioClip[];
  tracks: TrackSettings[];
  /** Named sections on the timeline (version 9). */
  markers: SectionMarker[];
  key: KeySettings;
}

export const STARTER_KIT_ID = 'veyra-starter';
export const ESSENTIALS_KIT_ID = 'veyra-essentials';
/** Recordings of real drums and percussion; some of them take the place of older synthesised sounds. */
export const RECORDED_KIT_ID = 'veyra-recorded';
export const STARTER_PAD_ORDER = [
  'kick', 'snare', 'clap', 'hat-closed', '808', 'rim', 'hat-open', 'crash',
  'tom-low', 'tom-mid', 'tom-high', 'shaker', 'cowbell', 'snap', 'conga', 'zap',
];

export function defaultSynth(): SynthParams {
  return {
    wave: 'sawtooth', cutoff: 2400, resonance: 2, envAmount: 0.35,
    attack: 0.005, decay: 0.3, sustain: 0.6, release: 0.25, detune: 7, lfoRate: 0.5, lfoDepth: 0,
  };
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function createPattern(name: string, steps = 16, id = newId('pat')): Pattern {
  return { id, name, steps, swing: 50, rows: Array.from({ length: 16 }, () => new Array(steps).fill(0)), notes: {} };
}

export function patternTicks(p: Pattern): number {
  return p.steps * STEP_TICKS;
}

/** Where a step really starts, after swing pushes every second 16th late. */
export function stepTick(step: number, swing: number): number {
  const eighth = Math.floor(step / 2) * PPQ / 2;
  return step % 2 === 0 ? eighth : eighth + Math.round((Math.min(75, Math.max(50, swing)) / 100) * (PPQ / 2));
}

export function currentPattern(p: Project): Pattern {
  return p.patterns.find((x) => x.id === p.currentPatternId) ?? p.patterns[0];
}

export function createDefaultProject(): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Untitled',
    tempo: 120,
    timeSignature: { numerator: 4, denominator: 4 },
    loop: { enabled: true, start: 0, end: PPQ * 4 * 4 },
    snap: 'beat',
    master: { volume: 0.8, limiter: true },
    fx: defaultFx(),
    channels: [
      {
        id: 'drums', name: 'Drums', kind: 'drums', kitId: STARTER_KIT_ID,
        volume: 0.8, pan: 0, mute: false, solo: false,
        eq: defaultEq(), comp: defaultComp(), sends: { reverb: 0, delay: 0 }, effects: [],
        // The rack starts with the first 8 sounds; the other 8 can be added from "Add channel".
        pads: STARTER_PAD_ORDER.map((soundId, i) => (i < 8 ? { soundId, gain: 0.9 } : { soundId, gain: 0.9, hidden: true })),
      },
      {
        id: 'synth', name: 'Synth', kind: 'synth',
        volume: 0.7, pan: 0, mute: false, solo: false,
        eq: defaultEq(), comp: defaultComp(), sends: { reverb: 0.15, delay: 0 }, effects: [],
        synth: defaultSynth(),
      },
    ],
    patterns: [createPattern('Pattern 1', 16, 'pat-1')],
    currentPatternId: 'pat-1',
    clips: [],
    audioClips: [],
    tracks: Array.from({ length: TRACK_COUNT }, (_, i) => ({ name: `Track ${i + 1}`, mute: false, solo: false })),
    markers: [],
    key: { root: 0, scale: 'minor', snapToScale: false },
  };
}

/** True for a sound that the user imported (stored in their sample library). */
export function isUserSound(soundId: string): boolean {
  return soundId.startsWith('user:');
}

export function findChannel(p: Project, id: string): Channel | undefined {
  return p.channels.find((c) => c.id === id);
}

/** Fader position (0..1) to linear gain. 0.8 is unity; 1.0 is about +4 dB. */
export function faderToGain(pos: number): number {
  if (pos <= 0) return 0;
  return Math.pow(10, (40 * Math.log10(pos / 0.8)) / 20);
}

export function faderToDb(pos: number): number {
  return pos <= 0 ? -Infinity : 40 * Math.log10(pos / 0.8);
}

/** Whether a drum sound has steps or piano roll notes in any pattern. */
export function padUsed(p: Project, pad: number): boolean {
  const key = padNoteKey(pad);
  return p.patterns.some((pt) => pt.rows[pad]?.some((v) => v > 0) || !!pt.notes[key]?.length);
}
