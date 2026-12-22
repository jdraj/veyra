import type Anthropic from '@anthropic-ai/sdk';
import { secondsPerTick, ticksPerBar } from '../engine/transport/timing';
import { bandFrames, bandShares, clippedSamples, findClashes, loudness, mono, samplePeakDb, stereo, truePeakDb } from '../engine/analysis/meter';
import { exportRange, tailSeconds } from '../project/exportRange';
import { audibleParts, busiestWindow, isolatePart } from '../project/isolate';
import { padOfKey, type Project } from '../project/model';
import type { SoundName } from './describe';

/**
 * Roadmap stage 4, "hearing the mix": Veyra renders the song (or pattern) on
 * this PC, measures it, and hands the numbers to the AI, so mix advice is
 * based on what the mix actually sounds like. No audio leaves the computer;
 * only the numbers below go to the model.
 */

type Tool = Anthropic.Beta.BetaTool;

export const LISTEN_TOOL = 'analyze_mix';

export function listenTools(): Tool[] {
  return [{
    name: LISTEN_TOOL,
    description: 'Listen to the mix: Veyra renders the song or the current pattern on this PC and measures it. Returns loudness (LUFS), peaks, the low/mid/high balance, stereo width, each part\'s level and frequency spread, and pairs of parts that clash (fill the same frequencies at the same time). Changes nothing. Use it before giving mix advice, and again after your changes to check them.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        what: { type: 'string', enum: ['song', 'pattern'], description: 'The song timeline or the current pattern (default: what Veyra is playing now)' },
        parts: { type: 'boolean', description: 'Also measure each part on its own and look for clashes (default true; slower)' },
      },
    },
  }];
}

/** Renders a project to sample arrays (the real one uses the offline engine). */
export type Renderer = (p: Project, o: { seconds: number; musicSeconds: number; sampleRate: number; startTick: number; mode: 'song' | 'pattern' }) => Promise<Float32Array[]>;

const MASTER_RATE = 44100;
const PART_RATE = 22050;
const MAX_MASTER_SECONDS = 240;
const PART_BARS = 8;
const MAX_PARTS = 12;
const BALANCE_EDGES = [60, 250, 2000, 6000];
const BALANCE_NAMES = ['sub', 'bass', 'low_mids', 'high_mids', 'air'] as const;
const PART_EDGES = [120, 500, 3000];
const PART_BANDS = ['lows (under 120 Hz)', 'low mids (120-500 Hz)', 'mids (500 Hz-3 kHz)', 'highs (over 3 kHz)'];
const BAND_KEYS = ['lows', 'low_mids', 'mids', 'highs'] as const;

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const pct = (v: number) => Math.round(v * 1000) / 10;
const db = (v: number) => (v > 1e-12 ? 10 * Math.log10(v) : -120);

const FIXES = [
  'Both boom in the lows on the same beats. Usual fixes: shorten the decay of the 808/bass (or of the kick) so they take turns, cut the lows of the less important one (set_eq low_db -6 to -12, low_hz 100-150), or tune them apart.',
  'Both fill the low mids at once, which sounds muddy. Usual fix: dip one around 250-400 Hz (set_eq mid_db -3 to -6, mid_hz ~300), or lower its level.',
  'Both sit in the same mids, so they fight for attention. Usual fixes: dip one where the other is strongest (mid bell 800 Hz-2 kHz), pan them apart, or turn one down.',
  'Both fill the highs together. Usual fixes: pan them apart, lower the highs of one (set_eq high_db), or turn one down.',
];

export interface MixReportOptions { what: 'song' | 'pattern'; parts: boolean }

/** Listen to the project and describe the mix in numbers (and plain notes). */
export async function analyzeMix(project: Project, render: Renderer, soundName: SoundName, opts: MixReportOptions, onStatus?: (s: string) => void): Promise<Record<string, unknown>> {
  const p = structuredClone(project);
  p.loop.enabled = false;
  const what = opts.what === 'song' && (p.clips.length || p.audioClips.length) ? 'song' : 'pattern';
  // A pattern repeats until it fills at least about 8 seconds.
  const patternLen = exportRange(p, 'pattern', 1)!;
  const loops = Math.max(1, Math.ceil(8 / ((patternLen.end - patternLen.start) * secondsPerTick(p.tempo))));
  const range = exportRange(p, what, loops);
  if (!range) throw new Error('There is nothing to listen to yet.');
  const spt = secondsPerTick(p.tempo);
  const fullSeconds = (range.end - range.start) * spt;
  const music = Math.min(fullSeconds, MAX_MASTER_SECONDS);

  onStatus?.('Listening to the mix…');
  const chans = await render(p, { seconds: music + Math.min(2, tailSeconds(p)), musicSeconds: music, sampleRate: MASTER_RATE, startTick: range.start, mode: what });
  const body = chans.map((c) => c.subarray(0, Math.round(music * MASTER_RATE)));
  const loud = loudness(body, MASTER_RATE);
  const tp = truePeakDb(body);
  const sp = samplePeakDb(body);
  const st = stereo(body, MASTER_RATE);
  const shares = bandShares(bandFrames(mono(body), MASTER_RATE, BALANCE_EDGES, 0.1));
  const balance: Record<string, number> = {};
  BALANCE_NAMES.forEach((n, i) => { balance[n] = pct(shares[i]); });
  const clipped = clippedSamples(body);

  const notes: string[] = [];
  if (loud.integrated < -60) notes.push('The mix is silent or nearly silent.');
  else {
    if (loud.integrated < -20) notes.push(`Quiet: ${r1(loud.integrated)} LUFS, well under the usual streaming level of about -14 LUFS. Raise the channel faders or the master.`);
    else if (loud.integrated > -8) notes.push(`Very loud (${r1(loud.integrated)} LUFS): streaming services turn it down, and the limiter is likely squashing it.`);
    if (tp > -1) notes.push(`Peaks reach ${r1(tp)} dB (true peak), above the -1 dB usually advised; MP3 or streaming conversion may distort them.`);
    if (tp - loud.integrated < 7) notes.push(`Little punch left: peaks are only ${r1(tp - loud.integrated)} dB above the average loudness (heavily compressed or limited).`);
    if (st.correlation < 0) notes.push('Left and right are out of phase: parts may vanish when played in mono (phone speakers).');
    else if (st.lowCorrelation < 0.7) notes.push('The low end is spread wide; bass and kick usually sound best centred (pan near 0, no stereo widening on them).');
    if (shares[0] + shares[1] > 0.85) notes.push('Very bass-heavy: almost all the energy is under 250 Hz.');
    if (shares[3] + shares[4] < 0.02) notes.push('Dark or dull: very little energy above 2 kHz.');
    if (shares[2] > 0.6) notes.push('The low mids (250 Hz-2 kHz) dominate, which can sound boxy or muddy.');
  }
  if (clipped > 0) notes.push(`${clipped} samples hit full scale and distort. Turn on the master limiter or lower the master.`);

  const report: Record<string, unknown> = {
    analysed: what === 'song' ? 'the song timeline' : 'the current pattern',
    seconds: r1(music),
    ...(fullSeconds > music ? { note: `Only the first ${MAX_MASTER_SECONDS / 60} minutes were measured.` } : {}),
    master: {
      loudness_lufs: r1(loud.integrated), loudest_3s_lufs: r1(loud.shortTermMax),
      true_peak_db: r1(tp), sample_peak_db: r1(sp), peak_to_loudness_db: r1(tp - loud.integrated),
      ...(clipped ? { clipped_samples: clipped } : {}),
      stereo: { correlation: r2(st.correlation), width_db: r1(st.widthDb), low_end_correlation: r2(st.lowCorrelation) },
      energy_share_pct: balance,
    },
    findings: notes,
    guide: 'Energy share is per band of the whole mix: sub < 60 Hz, bass 60-250, low_mids 250-2k, high_mids 2k-6k, air > 6k. Low frequencies always carry most of the energy, so judge balance by ear-like comparison, not equal shares.',
  };

  if (opts.parts) {
    const all = audibleParts(p, what, soundName);
    const parts = all.slice(0, MAX_PARTS);
    if (all.length > MAX_PARTS) report.parts_skipped = all.slice(MAX_PARTS).map((x) => x.name);
    if (parts.length) {
      const win = what === 'song' ? busiestWindow(p, range, PART_BARS) : range;
      const secs = (win.end - win.start) * spt;
      const bar = ticksPerBar(p.timeSignature);
      const frames: Float32Array[][] = [];
      const levels: Record<string, unknown>[] = [];
      for (let i = 0; i < parts.length; i++) {
        onStatus?.(`Listening to each part… ${i + 1} of ${parts.length}`);
        const one = await render(isolatePart(p, parts[i].key), { seconds: secs + 0.3, musicSeconds: secs, sampleRate: PART_RATE, startTick: win.start, mode: what });
        const cut = one.map((c) => c.subarray(0, Math.round(secs * PART_RATE)));
        const f = bandFrames(mono(cut), PART_RATE, PART_EDGES);
        frames.push(f);
        const s = bandShares(f);
        const l = loudness(cut, PART_RATE);
        const spread: Record<string, number> = {};
        BAND_KEYS.forEach((k, b) => { spread[k] = pct(s[b]); });
        levels.push({
          part: parts[i].name, ...(parts[i].key !== 'samples' ? { target: parts[i].key } : {}),
          loudness_lufs: r1(l.integrated), peak_db: r1(samplePeakDb(cut)),
          strongest: PART_BANDS[s.indexOf(Math.max(...s))], energy_share_pct: spread,
        });
      }
      const clashes = findClashes(frames).slice(0, 6).map((c) => {
        const ea = frames[c.a][c.band].reduce((x, y) => x + y, 0), eb = frames[c.b][c.band].reduce((x, y) => x + y, 0);
        return {
          parts: [parts[c.a].name, parts[c.b].name], targets: [parts[c.a].key, parts[c.b].key].filter((k) => k !== 'samples'),
          band: PART_BANDS[c.band], overlap_pct: pct(c.overlap), louder: Math.abs(db(ea / eb)) < 1 ? 'about equal' : ea > eb ? parts[c.a].name : parts[c.b].name,
          level_gap_db: r1(Math.abs(c.gapDb)),
          usual_fixes: FIXES[c.band] + (padOfKey(parts[c.a].key) !== null && padOfKey(parts[c.b].key) !== null ? ' Both are drum sounds on the one drum channel, so they share its pan: use each sound\'s own EQ, level or envelope instead.' : ''),
        };
      });
      report.parts_window = what === 'song' ? `bars ${Math.round(win.start / bar) + 1}-${Math.round(win.end / bar)} (the busiest stretch)` : 'the current pattern';
      report.parts = levels;
      report.clashes = clashes;
      if (!clashes.length) report.clashes_note = 'No strong clashes found between parts.';
    }
  }
  onStatus?.('');
  return report;
}
