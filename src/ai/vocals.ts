import type Anthropic from '@anthropic-ai/sdk';
import { bandFrames, clippedSamples, loudness, samplePeakDb } from '../engine/analysis/meter';
import { createEffect, DELAY_TIMES, type Effect } from '../project/effects';
import { audioClipTicks, type AudioChannel, type Project } from '../project/model';
import { secondsPerTick } from '../engine/transport/timing';

/**
 * Roadmap stage 6, help with recorded vocals: measure a recording on a
 * track's audio channel (level, noise, rumble, mud, harshness, sibilance,
 * dynamics) and build a vocal chain on that channel in one step: high-pass,
 * EQ, compressor, and the effects of a style. Measuring happens on this PC;
 * only the numbers go to the model.
 */

type Tool = Anthropic.Beta.BetaTool;

export const VOCAL_LISTEN_TOOL = 'analyze_vocal';
export const VOCAL_TOOL_NAMES = new Set(['vocal_chain']);
export const VOCAL_STYLES = ['clean', 'warm', 'bright_pop', 'rap', 'rnb_airy', 'lofi', 'telephone'] as const;
export type VocalStyle = (typeof VOCAL_STYLES)[number];

export class VocalError extends Error {}

export function vocalTools(): Tool[] {
  return [
    {
      name: VOCAL_LISTEN_TOOL,
      description: 'Listen to the recordings (vocals, or any recorded or dropped samples) on one audio channel: Veyra measures them on this PC and returns their level, peaks and clipping, background noise, how much rumble, boom, mud, harshness and sibilance (s sounds) they have, how even the level is, and suggested settings for vocal_chain. Changes nothing. Call it before building a vocal chain or giving advice on a recording.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: { target: { type: 'string', description: 'An audio channel target from the project summary' } },
      },
    },
    {
      name: 'vocal_chain',
      description: 'Build a whole vocal chain on an audio channel in one step: replaces its EQ, compressor and insert effects. Styles: clean (natural, a little air), warm (fuller, softer top), bright_pop (forward and shiny, echo and plate-like reverb), rap (upfront and dry with a short slap echo), rnb_airy (lots of air, long reverb and a ping-pong echo), lofi (filtered, crunchy), telephone (narrow and distorted). Use the numbers analyze_vocal suggests for high_pass_hz, compression threshold and de_ess.',
      input_schema: {
        type: 'object', additionalProperties: false, required: ['target', 'style'],
        properties: {
          target: { type: 'string', description: 'An audio channel target' },
          style: { type: 'string', enum: [...VOCAL_STYLES] },
          high_pass_hz: { type: 'number', minimum: 40, maximum: 400, description: 'Cut rumble below this (default from the style)' },
          comp_threshold_db: { type: 'number', minimum: -40, maximum: 0, description: 'Compressor threshold (from analyze_vocal; default from the style)' },
          compression: { type: 'string', enum: ['light', 'medium', 'heavy'], description: 'How much to even out the level (default from the style)' },
          de_ess: { type: 'boolean', description: 'Soften harsh s sounds (a gentle top cut instead of a boost)' },
          mud_cut_db: { type: 'number', minimum: -9, maximum: 0, description: 'Dip around 250-500 Hz (default from the style)' },
          reverb: { type: 'number', minimum: 0, maximum: 1, description: 'How much reverb, 0 = dry (default from the style)' },
        },
      },
    },
  ];
}

// ---------- measuring ----------

const EDGES = [80, 250, 500, 2000, 5000, 10000];
const BANDS = ['rumble', 'boom', 'mud', 'body', 'presence', 'sibilance', 'air'] as const;
const r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number) => Math.round(v * 1000) / 10;
const dbOf = (power: number) => (power > 1e-12 ? 10 * Math.log10(power) : -120);
const pctile = (sorted: number[], q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] : -120);

export interface VocalReport {
  seconds: number;
  loudness_lufs: number;
  peak_db: number;
  clipped_samples?: number;
  /** Level of the loud phrases (90th percentile of 50 ms frames, dBFS RMS). */
  phrase_level_db: number;
  noise_floor_db: number;
  /** Phrase level minus quiet parts: how evenly sung, dB. */
  level_spread_db: number;
  /** Shares of the singing's energy per band. */
  energy_share_pct: Record<(typeof BANDS)[number], number>;
  /** Share of sung frames dominated by s/sh sounds. */
  sibilant_frames_pct: number;
  findings: string[];
  suggested: { high_pass_hz: number; comp_threshold_db: number; compression: 'light' | 'medium' | 'heavy'; de_ess: boolean; mud_cut_db: number };
}

/** Measure a mono recording. */
export function measureVocal(x: Float32Array, sr: number): VocalReport {
  const frames = bandFrames(x, sr, EDGES);
  const n = frames[0].length;
  // Level and voicing ignore the band under 80 Hz, so a constant rumble doesn't hide the singing; rumble is judged on its own.
  const total = Array.from({ length: n }, (_, i) => frames.reduce((s, f, b) => (b === 0 ? s : s + f[i]), 0));
  const rumbleAll = frames[0].reduce((a, b) => a + b, 0) / (frames.reduce((s, f) => s + f.reduce((a, b) => a + b, 0), 0) || 1);
  const levels = total.map(dbOf);
  const sorted = [...levels].sort((a, b) => a - b);
  const phrase = pctile(sorted, 0.9);
  const noise = pctile(sorted, 0.1);
  // Frames that are singing, not silence between phrases.
  const voicedCut = Math.max(noise + 10, phrase - 25);
  const voiced = levels.flatMap((l, i) => (l >= voicedCut ? [i] : []));
  const sums = frames.map((f) => voiced.reduce((s, i) => s + f[i], 0));
  const all = sums.reduce((a, b) => a + b, 0) || 1;
  const share = Object.fromEntries(BANDS.map((b, k) => [b, pct(sums[k] / all)])) as VocalReport['energy_share_pct'];
  const sibilant = voiced.filter((i) => (frames[5][i] + frames[6][i]) / (total[i] || 1) > 0.5).length;
  const voicedLevels = voiced.map((i) => levels[i]).sort((a, b) => a - b);
  const spread = pctile(voicedLevels, 0.95) - pctile(voicedLevels, 0.3);
  const loud = loudness([x], sr);
  const peak = samplePeakDb([x]);
  const clipped = clippedSamples([x]);
  const sibPct = voiced.length ? (sibilant / voiced.length) * 100 : 0;

  const findings: string[] = [];
  if (phrase < -60) findings.push('Almost silent: check the microphone and its input level in Windows.');
  else {
    if (clipped > 0) findings.push(`${clipped} samples hit full scale: the take is distorted. Re-record with the mic further away or its level lower; this can't be fixed afterwards.`);
    else if (peak > -1) findings.push('Peaks are right at the top: no distortion, but leave a little more room next time.');
    if (phrase < -30) findings.push(`Quiet recording (phrases around ${r1(phrase)} dB): raise the channel fader, or sing closer or raise the mic level next time.`);
    if (phrase - noise < 30) findings.push(`Background noise is high (only ${r1(phrase - noise)} dB below the singing): fans, room noise or hum. A high-pass helps with low hum; quieter surroundings help the rest.`);
    if (rumbleAll > 0.05) findings.push('Rumble under 80 Hz (desk bumps, traffic, handling): a high-pass around 90-120 Hz removes it.');
    if (sums[2] / all > 0.22) findings.push('Muddy or boxy around 250-500 Hz: a dip of 3-5 dB there clears it.');
    if ((sums[4] + sums[5]) / all < 0.04) findings.push('Dull: little presence above 2 kHz. A high shelf boost adds clarity and air.');
    if (sibPct > 12 || sums[5] / all > 0.12) findings.push('Strong s sounds (sibilance): avoid boosting the top; soften it with de_ess.');
    if (spread > 18) findings.push(`Uneven level (${r1(spread)} dB between soft and loud phrases): a compressor evens it out.`);
  }
  const compression = spread > 18 ? 'heavy' : spread > 12 ? 'medium' : 'light';
  return {
    seconds: r1(x.length / sr), loudness_lufs: r1(loud.integrated), peak_db: r1(peak), ...(clipped ? { clipped_samples: clipped } : {}),
    phrase_level_db: r1(phrase), noise_floor_db: r1(noise), level_spread_db: r1(spread),
    energy_share_pct: share, sibilant_frames_pct: r1(sibPct), findings,
    suggested: {
      high_pass_hz: rumbleAll > 0.05 ? 110 : 90,
      comp_threshold_db: Math.round(Math.max(-40, Math.min(0, phrase - COMP[compression].under))),
      compression,
      de_ess: sibPct > 12 || sums[5] / all > 0.12,
      mud_cut_db: sums[2] / all > 0.22 ? -4 : -2,
    },
  };
}

const COMP = { light: { under: 3, ratio: 2 }, medium: { under: 7, ratio: 3.5 }, heavy: { under: 11, ratio: 6 } } as const;

/** The recordings heard through an audio channel, as one mono signal (what is used of each clip, in timeline order). */
export function channelAudio(p: Project, channelId: string, buffer: (soundId: string) => AudioBuffer | undefined, maxSeconds = 120): { data: Float32Array; sampleRate: number; clips: number } | null {
  const lanes = new Set(p.tracks.flatMap((t, i) => (t.channel === channelId ? [i] : [])));
  const clips = p.audioClips.filter((a) => lanes.has(a.lane)).sort((a, b) => a.start - b.start);
  const parts: Float32Array[] = [];
  let sr = 0, total = 0;
  for (const c of clips) {
    const b = buffer(c.soundId);
    if (!b) continue;
    if (sr && b.sampleRate !== sr) continue;
    sr = b.sampleRate;
    const from = Math.floor((c.trim ?? 0) * sr);
    const len = Math.min(b.length - from, Math.floor(audioClipTicks(c, p.tempo) * secondsPerTick(p.tempo) * sr), Math.floor(maxSeconds * sr) - total);
    if (len <= 0) continue;
    const m = new Float32Array(len);
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) m[i] += (d[from + i] * c.gain) / b.numberOfChannels;
    }
    parts.push(m);
    total += len;
    if (total >= maxSeconds * sr) break;
  }
  if (!total) return null;
  const data = new Float32Array(total);
  let at = 0;
  for (const m of parts) { data.set(m, at); at += m.length; }
  return { data, sampleRate: sr, clips: parts.length };
}

// ---------- the chain ----------

interface StyleSpec {
  hp: number; mid: [number, number]; low: [number, number]; high: [number, number];
  compression: 'light' | 'medium' | 'heavy'; reverb: number; delay: number;
  fx: (reverb: number) => Effect[];
}

const delayTime = (t: (typeof DELAY_TIMES)[number]) => DELAY_TIMES.indexOf(t);

const STYLES: Record<VocalStyle, StyleSpec> = {
  clean: { hp: 90, mid: [-2, 350], low: [0, 150], high: [2, 10000], compression: 'medium', reverb: 0.15, delay: 0, fx: (r) => [createEffect('reverb', { size: 1.4, lowcut: 300, mix: 0.6 * r })] },
  warm: { hp: 80, mid: [-1.5, 450], low: [2, 180], high: [-1, 9000], compression: 'medium', reverb: 0.18, delay: 0, fx: (r) => [createEffect('distortion', { drive: 0.08, tone: 7000, mix: 0.3 }), createEffect('reverb', { size: 1.8, lowcut: 250, mix: 0.6 * r })] },
  bright_pop: { hp: 100, mid: [-3, 300], low: [0, 150], high: [4, 9000], compression: 'heavy', reverb: 0.2, delay: 0.18, fx: (r) => [createEffect('delay', { time: delayTime('1/8d'), feedback: 0.25, tone: 4000, mix: 0.18 }), createEffect('reverb', { size: 2.2, lowcut: 350, mix: 0.7 * r })] },
  rap: { hp: 110, mid: [-3, 350], low: [0, 150], high: [3, 7000], compression: 'heavy', reverb: 0.08, delay: 0.12, fx: (r) => [createEffect('delay', { time: delayTime('1/16'), feedback: 0.1, tone: 3500, mix: 0.12 }), createEffect('reverb', { size: 0.8, lowcut: 400, mix: 0.6 * r })] },
  rnb_airy: { hp: 90, mid: [-2, 400], low: [0, 150], high: [5, 12000], compression: 'medium', reverb: 0.32, delay: 0.22, fx: (r) => [createEffect('chorus', { rate: 0.4, depth: 0.2, mix: 0.2 }), createEffect('delay', { time: delayTime('1/4'), feedback: 0.3, tone: 4500, pingpong: 1, mix: 0.2 }), createEffect('reverb', { size: 3.5, lowcut: 300, mix: 0.7 * r })] },
  lofi: { hp: 200, mid: [-2, 500], low: [0, 150], high: [-3, 8000], compression: 'medium', reverb: 0.15, delay: 0, fx: (r) => [createEffect('filter', { mode: 0, cutoff: 4000, resonance: 0.8, lfoDepth: 0 }), createEffect('lofi', { bits: 10, tone: 5000, mix: 0.5 }), createEffect('reverb', { size: 1.2, lowcut: 300, mix: 0.6 * r })] },
  telephone: { hp: 300, mid: [3, 1500], low: [-6, 300], high: [-8, 4000], compression: 'heavy', reverb: 0, delay: 0, fx: () => [createEffect('filter', { mode: 2, cutoff: 1500, resonance: 1.5, lfoDepth: 0 }), createEffect('distortion', { drive: 0.3, tone: 3500, mix: 0.8 })] },
};

export function runVocalTool(p: Project, name: string, input: Record<string, unknown>, nameOf: (t: string) => string): { text: string; change: string } {
  if (name !== 'vocal_chain') throw new VocalError(`Unknown tool ${name}.`);
  const target = String(input.target ?? '');
  const ch = p.channels.find((c): c is AudioChannel => c.id === target && c.kind === 'audio');
  if (!ch) throw new VocalError(`"${target}" is not an audio channel. Use the target of a track's audio channel from the project summary (arm a track to give it one).`);
  const style = (VOCAL_STYLES as readonly string[]).includes(String(input.style)) ? (input.style as VocalStyle) : null;
  if (!style) throw new VocalError(`Unknown style. Use one of ${VOCAL_STYLES.join(', ')}.`);
  const s = STYLES[style];
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  const hp = num(input.high_pass_hz, 40, 400, s.hp);
  const compression = input.compression === 'light' || input.compression === 'medium' || input.compression === 'heavy' ? input.compression : s.compression;
  const reverb = num(input.reverb, 0, 1, s.reverb);
  const deEss = input.de_ess === true;
  const mud = style === 'telephone' ? s.mid[0] : num(input.mud_cut_db, -9, 0, s.mid[0]);

  ch.eq = {
    low: s.low[0], lowFreq: s.low[1],
    mid: mud, midFreq: s.mid[1], midQ: style === 'telephone' ? 1.2 : 1.4,
    // De-essing with the tools Veyra has: no top boost, and a gentle cut where s sounds live.
    high: deEss ? Math.min(-2.5, s.high[0] - 4) : s.high[0], highFreq: deEss ? 6500 : s.high[1],
  };
  ch.comp = { on: true, threshold: Math.round(num(input.comp_threshold_db, -40, 0, -10 - COMP[compression].under)), ratio: COMP[compression].ratio };
  ch.effects = [
    ...(style === 'telephone' ? [] : [createEffect('filter', { mode: 1, cutoff: hp, resonance: 0.7, lfoDepth: 0 })]),
    ...s.fx(reverb),
  ];
  ch.sends = { reverb: 0, delay: 0 };
  const label = style.replace('_', ' ');
  return {
    text: JSON.stringify({ ok: true, channel: ch.name, style, high_pass_hz: style === 'telephone' ? null : hp, eq: ch.eq, compressor: ch.comp, effects: ch.effects.map((e) => e.type), note: deEss ? 'De-essing here is a gentle cut above 6.5 kHz, not a dynamic de-esser; it softens the top all the time.' : undefined }),
    change: `${label} vocal chain on ${nameOf(ch.id)}`,
  };
}

/** The audio channel the vocal helpers should work on: the armed track's, else the selected sample's track's, else the first one with recordings. */
export function vocalFocus(p: Project, armedTrack: number | null, selectedClip: string | null): AudioChannel | null {
  const byLane = (lane: number | null | undefined) => {
    if (lane === null || lane === undefined) return null;
    const id = p.tracks[lane]?.channel;
    const c = p.channels.find((x) => x.id === id);
    return c?.kind === 'audio' ? c : null;
  };
  const used = (c: AudioChannel | null) => (c && p.audioClips.some((a) => p.tracks[a.lane]?.channel === c.id) ? c : null);
  return used(byLane(armedTrack)) ?? used(byLane(p.audioClips.find((a) => a.id === selectedClip)?.lane))
    ?? p.channels.find((c): c is AudioChannel => c.kind === 'audio' && !!used(c)) ?? null;
}

/** What the Vocal chain button asks. */
export const vocalPrompt = (c: AudioChannel) => `Build a vocal chain for my recording on "${c.name}" (target "${c.id}"): measure it first, then pick the style that fits the song.`;
