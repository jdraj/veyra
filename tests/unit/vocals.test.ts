import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../../src/project/model';
import { ensureTrackChannel } from '../../src/project/takes';
import { channelAudio, measureVocal, runVocalTool, VocalError, vocalFocus } from '../../src/ai/vocals';
import { aiTools, runTool } from '../../src/ai/tools';

const SR = 22050;

/** A fake "voice": phrases of a 220 Hz tone with harmonics, gaps of quiet noise, optional rumble and s bursts. */
function voice(opts: { rumble?: boolean; sibilance?: boolean; noise?: number; uneven?: boolean } = {}): Float32Array {
  const x = new Float32Array(SR * 6);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const phrase = Math.floor(t / 0.75);
    const singing = t % 0.75 < 0.55;
    const amp = opts.uneven ? (phrase % 2 ? 0.5 : 0.04) : 0.3;
    let v = (opts.noise ?? 0.0005) * rnd();
    if (singing) v += amp * (Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 660 * t) + 0.2 * Math.sin(2 * Math.PI * 2400 * t));
    if (opts.rumble) v += 0.25 * Math.sin(2 * Math.PI * 40 * t);
    if (opts.sibilance && singing && t % 0.75 > 0.4) v += 0.8 * rnd();
    x[i] = v;
  }
  return x;
}

describe('measuring a vocal', () => {
  it('finds a clean, even take mostly clean', () => {
    const r = measureVocal(voice(), SR);
    expect(r.phrase_level_db).toBeGreaterThan(-20);
    expect(r.noise_floor_db).toBeLessThan(-60);
    expect(r.findings.join(' ')).not.toMatch(/rumble|noise is high|s sounds/i);
    expect(r.suggested.de_ess).toBe(false);
  });
  it('hears rumble and suggests a higher high-pass', () => {
    const r = measureVocal(voice({ rumble: true }), SR);
    expect(r.findings.join(' ')).toMatch(/rumble/i);
    expect(r.suggested.high_pass_hz).toBe(110);
  });
  it('hears sibilance and suggests de-essing', () => {
    const r = measureVocal(voice({ sibilance: true }), SR);
    expect(r.suggested.de_ess).toBe(true);
  });
  it('hears background noise', () => {
    expect(measureVocal(voice({ noise: 0.05 }), SR).findings.join(' ')).toMatch(/noise is high/i);
  });
  it('hears an uneven take and asks for more compression', () => {
    const r = measureVocal(voice({ uneven: true }), SR);
    expect(r.level_spread_db).toBeGreaterThan(12);
    expect(r.suggested.compression).not.toBe('light');
  });
});

describe('vocal chain', () => {
  it('builds EQ, compressor and effects on an audio channel as one change', () => {
    const p = createDefaultProject();
    const ch = ensureTrackChannel(p, 1);
    const out = runTool(p, 'vocal_chain', { target: ch.id, style: 'rap', high_pass_hz: 120, comp_threshold_db: -22, de_ess: true }, () => undefined, (t) => t);
    expect(out.isError).toBe(false);
    const c = p.channels.find((x) => x.id === ch.id)!;
    expect(c.comp).toEqual({ on: true, threshold: -22, ratio: 6 });
    expect(c.effects[0]).toMatchObject({ type: 'filter', params: { mode: 1, cutoff: 120 } });
    expect(c.effects.map((e) => e.type)).toContain('delay');
    expect(c.eq.high).toBeLessThan(0); // de-essed: no top boost
  });
  it('refuses a channel that is not an audio channel', () => {
    const p = createDefaultProject();
    expect(() => runVocalTool(p, 'vocal_chain', { target: p.channels[0].id, style: 'clean' }, (t) => t)).toThrow(VocalError);
  });
  it('is offered to the AI', () => {
    const names = aiTools().map((t) => t.name);
    expect(names).toContain('vocal_chain');
    expect(names).toContain('analyze_vocal');
  });
});

describe('which recording', () => {
  it('collects the used part of each clip on a channel and picks the focus', () => {
    const p = createDefaultProject();
    const ch = ensureTrackChannel(p, 2);
    const data = new Float32Array(SR * 2).fill(0.5);
    const buffer = { sampleRate: SR, length: data.length, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer;
    p.audioClips.push({ id: 'c1', soundId: 's', lane: 2, start: 0, seconds: 2, gain: 1, trim: 0.5 });
    const a = channelAudio(p, ch.id, () => buffer)!;
    expect(a.data.length).toBe(Math.round(SR * 1.5));
    expect(vocalFocus(p, null, null)?.id).toBe(ch.id);
    expect(vocalFocus(createDefaultProject(), null, null)).toBeNull();
  });
});
