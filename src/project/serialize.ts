import { clampTempo, isValidTimeSignature, SNAP_OPTIONS } from '../engine/transport/timing';
import { padOfKey, padUsed, PAD_ENV_DEFAULT, defaultEq, type DrumPad, type EqSettings, createDefaultProject, createPattern, defaultSampled, defaultSynth, defaultFx, DELAY_DIVISIONS, MAX_CHANNELS, newId, PATTERN_LENGTHS, patternTicks, PROJECT_FORMAT, PROJECT_VERSION, type Channel, type AudioClip, type Clip, type DrumChannel, type Note, type Pattern, type Project, type SampledChannel, type SynthChannel, type VioletChannel } from './model';
import { cleanViolet } from './violet';
import { isScaleId } from './scales';
import { parseEffects } from './effects';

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
    audioClips: [],
    tracks: [],
    markers: [],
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
  const common = (c: any, def: Channel) => ({
    id: def.id,
    name: typeof c.name === 'string' && c.name.trim() ? c.name.slice(0, 60) : def.name,
    volume: num(c.volume, def.volume, 0, 1, `${def.name} volume`),
    pan: num(c.pan, def.pan, -1, 1, `${def.name} pan`),
    mute: bool(c.mute, false),
    solo: bool(c.solo, false),
    eq: {
      low: num(c.eq?.low, def.eq.low, -12, 12, `${def.name} EQ low`),
      mid: num(c.eq?.mid, def.eq.mid, -12, 12, `${def.name} EQ mid`),
      midFreq: num(c.eq?.midFreq, def.eq.midFreq, 200, 5000, `${def.name} EQ mid frequency`),
      high: num(c.eq?.high, def.eq.high, -12, 12, `${def.name} EQ high`),
      lowFreq: num(c.eq?.lowFreq, 120, 30, 500, `${def.name} EQ low frequency`),
      midQ: num(c.eq?.midQ, 0.9, 0.3, 8, `${def.name} EQ mid width`),
      highFreq: num(c.eq?.highFreq, 8000, 2000, 16000, `${def.name} EQ high frequency`),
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
    effects: parseEffects(c.effects),
  });
  const parseEq = (e: any, what: string): EqSettings => {
    const d = defaultEq();
    return {
      low: num(e?.low, d.low, -12, 12, `${what} EQ low`),
      lowFreq: num(e?.lowFreq, d.lowFreq, 30, 500, `${what} EQ low frequency`),
      mid: num(e?.mid, d.mid, -12, 12, `${what} EQ mid`),
      midFreq: num(e?.midFreq, d.midFreq, 200, 5000, `${what} EQ mid frequency`),
      midQ: num(e?.midQ, d.midQ, 0.3, 8, `${what} EQ mid width`),
      high: num(e?.high, d.high, -12, 12, `${what} EQ high`),
      highFreq: num(e?.highFreq, d.highFreq, 2000, 16000, `${what} EQ high frequency`),
    };
  };

  // The drum channel: always exactly one.
  const drumsDef = base.channels.find((c): c is DrumChannel => c.kind === 'drums')!;
  const rd = rawChannels.find((rc) => rc && rc.kind === 'drums');
  if (!rd) p.channels.push(drumsDef);
  else {
    const pads = drumsDef.pads.map((pd, i) => {
      const rp = Array.isArray(rd.pads) ? rd.pads[i] : undefined;
      const pad: DrumPad = {
        soundId: typeof rp?.soundId === 'string' ? rp.soundId : pd.soundId,
        gain: num(rp?.gain, pd.gain, 0, 1, `Pad ${i + 1} level`),
      };
      if (rp?.pitch !== undefined) pad.pitch = num(rp.pitch, 0, -24, 24, `Pad ${i + 1} tuning`);
      if (rp?.env && typeof rp.env === 'object') {
        pad.env = {
          attack: num(rp.env.attack, PAD_ENV_DEFAULT.attack, 0, 0.5, `Pad ${i + 1} attack`),
          hold: num(rp.env.hold, PAD_ENV_DEFAULT.hold, 0, 4, `Pad ${i + 1} hold`),
          decay: num(rp.env.decay, PAD_ENV_DEFAULT.decay, 0.005, 4, `Pad ${i + 1} decay`),
        };
      }
      if (rp?.eq && typeof rp.eq === 'object') pad.eq = parseEq(rp.eq, `Pad ${i + 1}`);
      const fx = parseEffects(rp?.effects);
      if (fx.length) pad.effects = fx;
      if (rp?.hidden === true) pad.hidden = true;
      if (rp?.mute === true) pad.mute = true;
      if (rp?.solo === true) pad.solo = true;
      return pad;
    });
    p.channels.push({ ...drumsDef, ...common(rd, drumsDef), kitId: typeof rd.kitId === 'string' ? rd.kitId : drumsDef.kitId, pads });
  }

  // Instrument channels (version 5 can have many; older files have one synth).
  const synthDef = base.channels.find((c): c is SynthChannel => c.kind === 'synth')!;
  const seen = new Set<string>(['drums']);
  for (const c of rawChannels) {
    if (!c || (c.kind !== 'synth' && c.kind !== 'sampled' && c.kind !== 'violet' && c.kind !== 'audio') || typeof c.id !== 'string' || seen.has(c.id)) continue;
    if (seen.size > MAX_CHANNELS) { warnings.push('Some channels were left out: a project can have up to 32.'); break; }
    seen.add(c.id);
    if (c.kind === 'audio') {
      // Audio channels (version 10): a mixer strip for a track's recordings.
      const { synth: _s, presetName: _n, kind: _k, ...strip } = { ...synthDef, ...common(c, { ...synthDef, id: c.id, name: 'Audio' }) };
      p.channels.push({ ...strip, kind: 'audio' });
      continue;
    }
    const def: Channel = { ...synthDef, id: c.id, name: c.kind === 'sampled' ? 'Instrument' : c.kind === 'violet' ? 'Violet' : 'Synth' };
    const presetName = typeof c.presetName === 'string' ? c.presetName.slice(0, 60) : undefined;
    if (c.kind === 'violet') {
      const ch: VioletChannel = { ...common(c, def), kind: 'violet', violet: cleanViolet(c.violet) };
      if (presetName) ch.presetName = presetName;
      p.channels.push(ch);
    } else if (c.kind === 'synth') {
      const d = defaultSynth();
      const s = c.synth ?? {};
      const ch: SynthChannel = {
        ...synthDef, ...common(c, def), kind: 'synth',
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
          lfoRate: num(s.lfoRate, d.lfoRate, 0.02, 12, 'Synth LFO rate'),
          lfoDepth: num(s.lfoDepth, d.lfoDepth, 0, 1, 'Synth LFO depth'),
        },
      };
      if (presetName) ch.presetName = presetName;
      else delete ch.presetName;
      p.channels.push(ch);
    } else {
      const d = defaultSampled();
      const ch: SampledChannel = {
        ...common(c, def), kind: 'sampled',
        instrumentId: typeof c.instrumentId === 'string' ? c.instrumentId.slice(0, 60) : 'piano',
        params: {
          attack: num(c.params?.attack, d.attack, 0.001, 5, 'Instrument attack'),
          release: num(c.params?.release, d.release, 0.01, 8, 'Instrument release'),
          tone: num(c.params?.tone, d.tone, 300, 20000, 'Instrument tone'),
        },
      };
      if (c.params?.decay !== undefined) ch.params.decay = num(c.params.decay, 1, 0.01, 10, 'Instrument decay');
      if (c.params?.sustain !== undefined) ch.params.sustain = num(c.params.sustain, 1, 0, 1, 'Instrument sustain');
      if (presetName) ch.presetName = presetName;
      p.channels.push(ch);
    }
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
    // Piano roll notes. Version 3 and 4 had one list (the synth's); version 5
    // keeps a list per channel. Bad notes are dropped, not repaired.
    const rawLists: Record<string, any[]> = Array.isArray(rp.notes) ? { synth: rp.notes } : (rp.notes && typeof rp.notes === 'object' ? rp.notes : {});
    let dropped = 0;
    for (const [key, list] of Object.entries(rawLists)) {
      if (!Array.isArray(list) || typeof key !== 'string') continue;
      const out: Note[] = [];
      for (const rn of list) {
        const ok = rn && Number.isInteger(rn.pitch) && rn.pitch >= 0 && rn.pitch <= 127
          && typeof rn.start === 'number' && rn.start >= 0 && rn.start < patternTicks(pat)
          && typeof rn.length === 'number' && rn.length > 0 && rn.length <= patternTicks(pat)
          && typeof rn.velocity === 'number' && rn.velocity >= 1 && rn.velocity <= 127;
        if (!ok) { dropped++; continue; }
        out.push({ id: typeof rn.id === 'string' ? rn.id : newId('note'), pitch: rn.pitch, start: Math.round(rn.start), length: Math.round(rn.length), velocity: Math.round(rn.velocity) });
      }
      if (out.length) pat.notes[key] = out;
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
  // Samples on the timeline (version 7). Older files have none.
  const rawAudio: any[] = Array.isArray(raw.audioClips) ? raw.audioClips : [];
  for (const ra of rawAudio) {
    if (!ra || typeof ra.id !== 'string' || typeof ra.soundId !== 'string' || !(typeof ra.seconds === 'number' && ra.seconds > 0)) continue;
    const a: AudioClip = {
      id: ra.id, soundId: ra.soundId,
      lane: num(ra.lane, 0, 0, 63, 'Audio clip lane'), start: num(ra.start, 0, 0, 1e9, 'Audio clip position'),
      seconds: Math.min(3600, ra.seconds), gain: num(ra.gain, 1, 0, 1, 'Audio clip level'),
    };
    if (ra.length !== undefined) a.length = num(ra.length, 960, 30, 1e9, 'Audio clip length');
    if (ra.trim !== undefined) { const t = num(ra.trim, 0, 0, 3600, 'Audio clip trim'); if (t > 0 && t < a.seconds - 0.01) a.trim = t; }
    if (ra.fadeIn !== undefined) { const t = num(ra.fadeIn, 0, 0, 60, 'Audio clip fade in'); if (t > 0) a.fadeIn = t; }
    if (ra.fadeOut !== undefined) { const t = num(ra.fadeOut, 0, 0, 60, 'Audio clip fade out'); if (t > 0) a.fadeOut = t; }
    p.audioClips.push(a);
  }
  // Timeline tracks (version 5). Older files: every track on.
  const rawTracks: any[] = Array.isArray(raw.tracks) ? raw.tracks : [];
  p.tracks = base.tracks.map((d, i) => {
    const t = rawTracks[i];
    return {
      name: typeof t?.name === 'string' && t.name.trim() ? t.name.slice(0, 40) : d.name,
      mute: bool(t?.mute, false),
      solo: bool(t?.solo, false),
      ...(typeof t?.channel === 'string' ? { channel: t.channel } : {}),
    };
  });
  // Named sections (version 9). Older files have none.
  const rawMarkers: any[] = Array.isArray(raw.markers) ? raw.markers : [];
  for (const m of rawMarkers.slice(0, 64)) {
    if (!m || typeof m.name !== 'string' || !m.name.trim() || !(typeof m.start === 'number' && Number.isFinite(m.start) && m.start >= 0 && m.start <= 1e9)) continue;
    p.markers.push({ start: m.start, name: m.name.trim().slice(0, 30) });
  }
  p.markers.sort((a, b) => a.start - b.start);
  // A track can only point to an audio channel that exists.
  for (const t of p.tracks) if (t.channel && !p.channels.some((c) => c.id === t.channel && c.kind === 'audio')) delete t.channel;
  // Notes for a channel that is not in the file (or an audio channel) can't play: drop them.
  const keys = new Set(p.channels.filter((c) => c.kind !== 'audio').map((c) => c.id));
  for (const pat of p.patterns) {
    for (const k of Object.keys(pat.notes)) {
      if (keys.has(k) && k !== 'drums') continue;
      const pad = padOfKey(k);
      if (pad !== null && pad < 16) continue;
      delete pat.notes[k];
    }
  }
  // Version 8 lets drum sounds leave the rack. Older files showed the first 8
  // and any other sound in use, so they open looking the same.
  if (raw.version < 8) {
    const d = p.channels.find((c): c is DrumChannel => c.kind === 'drums');
    d?.pads.forEach((pad, i) => { if (i >= 8 && !padUsed(p, i)) pad.hidden = true; });
  }
  return { project: p, warnings };
}
