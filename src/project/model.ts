import { PPQ, type Snap, type TimeSignature } from '../engine/transport/timing';

/**
 * The project model: one plain, serialisable description of the whole song.
 * The UI draws it, the engine plays it, and saving writes it to disk.
 * Nothing here holds audio objects, so it can be cloned, diffed and undone.
 */

export const PROJECT_FORMAT = 'veyra-project';
export const PROJECT_VERSION = 1;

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
}

export interface ChannelBase {
  id: string;
  name: string;
  volume: number; // fader position 0..1 (0.8 = 0 dB)
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
}

export interface DrumPad {
  soundId: string;
  gain: number; // 0..1 pad level
}

export interface DrumChannel extends ChannelBase {
  kind: 'drums';
  kitId: string;
  pads: DrumPad[]; // 16 pads, matching the MPK mini's two banks
}

export interface SynthChannel extends ChannelBase {
  kind: 'synth';
  synth: SynthParams;
}

export type Channel = DrumChannel | SynthChannel;

export interface LoopSettings {
  enabled: boolean;
  start: number; // ticks
  end: number; // ticks
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: number;
  name: string;
  tempo: number;
  timeSignature: TimeSignature;
  loop: LoopSettings;
  snap: Snap;
  master: { volume: number };
  channels: Channel[];
}

export const STARTER_KIT_ID = 'veyra-starter';
export const STARTER_PAD_ORDER = [
  'kick', 'snare', 'clap', 'hat-closed', '808', 'rim', 'hat-open', 'crash',
  'tom-low', 'tom-mid', 'tom-high', 'shaker', 'cowbell', 'snap', 'conga', 'zap',
];

export function defaultSynth(): SynthParams {
  return {
    wave: 'sawtooth', cutoff: 2400, resonance: 2, envAmount: 0.35,
    attack: 0.005, decay: 0.3, sustain: 0.6, release: 0.25, detune: 7,
  };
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
    master: { volume: 0.8 },
    channels: [
      {
        id: 'drums', name: 'Drums', kind: 'drums', kitId: STARTER_KIT_ID,
        volume: 0.8, pan: 0, mute: false, solo: false,
        pads: STARTER_PAD_ORDER.map((soundId) => ({ soundId, gain: 0.9 })),
      },
      {
        id: 'synth', name: 'Synth', kind: 'synth',
        volume: 0.7, pan: 0, mute: false, solo: false,
        synth: defaultSynth(),
      },
    ],
  };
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
