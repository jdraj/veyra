import { clampTempo, isValidTimeSignature, SNAP_OPTIONS } from '../engine/transport/timing';
import { createDefaultProject, createPattern, defaultSynth, defaultFx, DELAY_DIVISIONS, newId, PATTERN_LENGTHS, patternTicks, PROJECT_FORMAT, PROJECT_VERSION, type Channel, type Clip, type Note, type Pattern, type Project } from './model';
import { isScaleId } from './scales';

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
    master: { volume: num(raw.master?.volume, base.master.volume, 0, 1, 'Master volume'), limiter: bool(raw.master?.limiter, true) },
    fx: (() => {
      const d = defaultFx();
      const r = raw.fx ?? {};
      return {
        reverb: { decay: num(r.reverb?.decay, d.reverb.decay, 0.3, 6, 'Reverb decay') },
        delay: {
          division: DELAY_DIVISIONS.includes(r.delay?.division) ? r.delay.division : d.delay.division,
          feedback: num(r.delay?.feedback, d.delay.feedback, 0, 0.9, 'Delay feedback'),
          tone: num(r.delay?.tone, d.delay.tone, 500, 12000, 'Delay tone'),
        },
      };
    })(),
    channels: [],
    patterns: [],
    currentPatternId: '',
    clips: [],
    key: {
      root: Number.isInteger(raw.key?.root) && raw.key.root >= 0 && raw.key.root < 12 ? raw.key.root : base.key.root,
      scale: isScaleId(raw.key?.scale) ? raw.key.scale : base.key.scale,
      snapToScale: bool(raw.key?.snapToScale, base.key.snapToScale),
    },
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
      eq: {
        low: num(c.eq?.low, def.eq.low, -12, 12, `${def.name} EQ low`),
        mid: num(c.eq?.mid, def.eq.mid, -12, 12, `${def.name} EQ mid`),
        midFreq: num(c.eq?.midFreq, def.eq.midFreq, 200, 5000, `${def.name} EQ mid frequency`),
        high: num(c.eq?.high, def.eq.high, -12, 12, `${def.name} EQ high`),
      },
      comp: {
        on: bool(c.comp?.on, def.comp.on),
        threshold: num(c.comp?.threshold, def.comp.threshold, -40, 0, `${def.name} compressor threshold`),
        ratio: num(c.comp?.ratio, def.comp.ratio, 1, 20, `${def.name} compressor ratio`),
      },
      // Older files had no sends: keep them dry so they sound the same as before.
      sends: {
        reverb: num(c.sends?.reverb, c.sends ? def.sends.reverb : 0, 0, 1, `${def.name} reverb send`),
        delay: num(c.sends?.delay, def.sends.delay, 0, 1, `${def.name} delay send`),
      },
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

  // Patterns (added in version 2; version 1 projects get one empty pattern).
  const rawPatterns: any[] = Array.isArray(raw.patterns) ? raw.patterns : [];
  for (const rp of rawPatterns) {
    if (!rp || typeof rp.id !== 'string') continue;
    const steps = PATTERN_LENGTHS.includes(rp.steps) ? rp.steps : 16;
    const pat: Pattern = createPattern(typeof rp.name === 'string' ? rp.name.slice(0, 60) : 'Pattern', steps, rp.id);
    pat.swing = num(rp.swing, 50, 50, 75, 'Pattern swing');
    for (let r = 0; r < 16; r++) {
      const row = Array.isArray(rp.rows?.[r]) ? rp.rows[r] : [];
      for (let s2 = 0; s2 < steps; s2++) {
        const v = row[s2];
        pat.rows[r][s2] = typeof v === 'number' && v >= 0 && v <= 127 ? Math.round(v) : 0;
      }
    }
    // Piano roll notes (added in version 3). Bad notes are dropped, not repaired.
    const rawNotes: any[] = Array.isArray(rp.notes) ? rp.notes : [];
    let dropped = 0;
    for (const rn of rawNotes) {
      const ok = rn && Number.isInteger(rn.pitch) && rn.pitch >= 0 && rn.pitch <= 127
        && typeof rn.start === 'number' && rn.start >= 0 && rn.start < patternTicks(pat)
        && typeof rn.length === 'number' && rn.length > 0 && rn.length <= patternTicks(pat)
        && typeof rn.velocity === 'number' && rn.velocity >= 1 && rn.velocity <= 127;
      if (!ok) { dropped++; continue; }
      const note: Note = { id: typeof rn.id === 'string' ? rn.id : newId('note'), pitch: rn.pitch, start: Math.round(rn.start), length: Math.round(rn.length), velocity: Math.round(rn.velocity) };
      pat.notes.push(note);
    }
    if (dropped) warnings.push(`${dropped} invalid note${dropped > 1 ? 's were' : ' was'} removed from ${pat.name}.`);
    if (!p.patterns.some((x) => x.id === pat.id)) p.patterns.push(pat);
  }
  if (p.patterns.length === 0) p.patterns = base.patterns;
  p.currentPatternId = p.patterns.some((x) => x.id === raw.currentPatternId) ? raw.currentPatternId : p.patterns[0].id;
  const rawClips: any[] = Array.isArray(raw.clips) ? raw.clips : [];
  for (const rc of rawClips) {
    if (!rc || typeof rc.id !== 'string' || !p.patterns.some((x) => x.id === rc.patternId)) continue;
    const clip: Clip = { id: rc.id, patternId: rc.patternId, lane: num(rc.lane, 0, 0, 63, 'Clip lane'), start: num(rc.start, 0, 0, 1e9, 'Clip position') };
    if (rc.length !== undefined) clip.length = num(rc.length, 960, 60, 1e9, 'Clip length');
    p.clips.push(clip);
  }
  const synthRaw = rawChannels.find((rc) => rc?.kind === 'synth');
  const synthCh = p.channels.find((c) => c.kind === 'synth');
  if (synthCh && synthCh.kind === 'synth' && typeof synthRaw?.presetName === 'string') synthCh.presetName = synthRaw.presetName.slice(0, 60);
  return { project: p, warnings };
}
