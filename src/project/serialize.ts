import { clampTempo, isValidTimeSignature, SNAP_OPTIONS } from '../engine/transport/timing';
import { createDefaultProject, defaultSynth, PROJECT_FORMAT, PROJECT_VERSION, type Channel, type Project } from './model';

/**
 * Saving and opening `.veyra` project files. Files carry a format version so
 * that future Veyra versions can upgrade older projects instead of rejecting
 * them. Anything missing or out of range is repaired with defaults rather
 * than crashing, and the caller is told what was repaired.
 */

export class ProjectFileError extends Error {}

export function serializeProject(p: Project): string {
  return JSON.stringify(p, null, 2);
}

export interface ParseResult {
  project: Project;
  warnings: string[];
}

export function parseProject(text: string): ParseResult {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectFileError('This file is not a Veyra project (it is not valid JSON).');
  }
  if (!raw || typeof raw !== 'object' || raw.format !== PROJECT_FORMAT) {
    throw new ProjectFileError('This file is not a Veyra project.');
  }
  if (typeof raw.version !== 'number' || raw.version > PROJECT_VERSION) {
    throw new ProjectFileError('This project was made with a newer version of Veyra. Please update Veyra to open it.');
  }

  const warnings: string[] = [];
  const base = createDefaultProject();
  const num = (v: unknown, fallback: number, min: number, max: number, what: string): number => {
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) return v;
    if (v !== undefined) warnings.push(`${what} was invalid and has been reset.`);
    return fallback;
  };
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

  const p: Project = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.slice(0, 120) : base.name,
    tempo: clampTempo(num(raw.tempo, base.tempo, 1, 1000, 'Tempo')),
    timeSignature: raw.timeSignature && isValidTimeSignature(raw.timeSignature)
      ? { numerator: raw.timeSignature.numerator, denominator: raw.timeSignature.denominator }
      : base.timeSignature,
    loop: {
      enabled: bool(raw.loop?.enabled, base.loop.enabled),
      start: num(raw.loop?.start, base.loop.start, 0, 1e9, 'Loop start'),
      end: num(raw.loop?.end, base.loop.end, 1, 1e9, 'Loop end'),
    },
    snap: SNAP_OPTIONS.includes(raw.snap) ? raw.snap : base.snap,
    master: { volume: num(raw.master?.volume, base.master.volume, 0, 1, 'Master volume') },
    channels: [],
  };
  if (p.loop.end <= p.loop.start) {
    p.loop = base.loop;
    warnings.push('The loop region was invalid and has been reset.');
  }

  const rawChannels: any[] = Array.isArray(raw.channels) ? raw.channels : [];
  for (const def of base.channels) {
    const c = rawChannels.find((rc) => rc && rc.id === def.id && rc.kind === def.kind);
    if (!c) {
      p.channels.push(def);
      continue;
    }
    const common = {
      id: def.id,
      name: typeof c.name === 'string' ? c.name.slice(0, 60) : def.name,
      volume: num(c.volume, def.volume, 0, 1, `${def.name} volume`),
      pan: num(c.pan, def.pan, -1, 1, `${def.name} pan`),
      mute: bool(c.mute, false),
      solo: bool(c.solo, false),
    };
    let ch: Channel;
    if (def.kind === 'drums') {
      const pads = def.pads.map((pd, i) => {
        const rp = Array.isArray(c.pads) ? c.pads[i] : undefined;
        return {
          soundId: typeof rp?.soundId === 'string' ? rp.soundId : pd.soundId,
          gain: num(rp?.gain, pd.gain, 0, 1, `Pad ${i + 1} level`),
        };
      });
      ch = { ...def, ...common, kitId: typeof c.kitId === 'string' ? c.kitId : def.kitId, pads };
    } else {
      const d = defaultSynth();
      const s = c.synth ?? {};
      ch = {
        ...def, ...common,
        synth: {
          wave: ['sawtooth', 'square', 'triangle', 'sine'].includes(s.wave) ? s.wave : d.wave,
          cutoff: num(s.cutoff, d.cutoff, 20, 20000, 'Synth cutoff'),
          resonance: num(s.resonance, d.resonance, 0.1, 30, 'Synth resonance'),
          envAmount: num(s.envAmount, d.envAmount, 0, 1, 'Synth envelope amount'),
          attack: num(s.attack, d.attack, 0.001, 10, 'Synth attack'),
          decay: num(s.decay, d.decay, 0.001, 10, 'Synth decay'),
          sustain: num(s.sustain, d.sustain, 0, 1, 'Synth sustain'),
          release: num(s.release, d.release, 0.001, 10, 'Synth release'),
          detune: num(s.detune, d.detune, 0, 100, 'Synth detune'),
        },
      };
    }
    p.channels.push(ch);
  }
  return { project: p, warnings };
}
