import { describe, expect, it } from 'vitest';
import { audioClipTicks, createDefaultProject, trackChannel } from '../../src/project/model';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { ensureTrackChannel, placeTake, takeName } from '../../src/project/takes';
import { panGains } from '../../src/engine/mixer/channel';
import { secondsPerTick } from '../../src/engine/transport/timing';

describe('placing a recorded take', () => {
  const spt = secondsPerTick(120);
  it('moves the take earlier by the total latency', () => {
    // Playback started at tick 0 at 10 s; first sample captured at 10.1 s; 100 ms of latency = exactly on tick 0.
    const r = placeTake({ firstTime: 10.1, anchorTick: 0, anchorTime: 10, secondsPerTick: spt, latency: 0.1, recordTick: 0, seconds: 4 });
    expect(r).toEqual({ start: 0, trim: 0 });
  });
  it('trims the count-in off the front', () => {
    // Capture began 2 s (one bar at 120) before the record point.
    const r = placeTake({ firstTime: 8, anchorTick: 0, anchorTime: 10, secondsPerTick: spt, latency: 0, recordTick: 0, seconds: 6 })!;
    expect(r.start).toBe(0);
    expect(r.trim).toBeCloseTo(2, 6);
  });
  it('places later takes from the anchor', () => {
    const r = placeTake({ firstTime: 12, anchorTick: 3840, anchorTime: 11, secondsPerTick: spt, latency: 0, recordTick: 3840, seconds: 3 })!;
    expect(r.start).toBe(3840 + Math.round(1 / spt));
  });
  it('drops a take that is all count-in', () => {
    expect(placeTake({ firstTime: 8, anchorTick: 0, anchorTime: 10, secondsPerTick: spt, latency: 0, recordTick: 0, seconds: 1.5 })).toBeNull();
  });
});

describe('track audio channels', () => {
  it('creates one channel per track, named after it, and reuses it', () => {
    const p = createDefaultProject();
    p.tracks[2].name = 'Vocals';
    const a = ensureTrackChannel(p, 2);
    expect(a.kind).toBe('audio');
    expect(a.name).toBe('Vocals');
    expect(p.tracks[2].channel).toBe(a.id);
    expect(ensureTrackChannel(p, 2)).toBe(a);
    expect(trackChannel(p, 2)?.id).toBe(a.id);
    expect(p.channels.filter((c) => c.kind === 'audio')).toHaveLength(1);
  });

  it('survives saving and opening, with take trim and fades', () => {
    const p = createDefaultProject();
    const a = ensureTrackChannel(p, 0);
    p.audioClips.push({ id: 'clip-1', soundId: 'user:abc', lane: 0, start: 960, seconds: 5, gain: 1, trim: 1.5, fadeIn: 0.2, fadeOut: 0.5 });
    const { project } = parseProject(serializeProject(p));
    expect(project.channels.find((c) => c.id === a.id)?.kind).toBe('audio');
    expect(project.tracks[0].channel).toBe(a.id);
    expect(project.audioClips[0]).toMatchObject({ trim: 1.5, fadeIn: 0.2, fadeOut: 0.5 });
  });

  it('drops a track link to a channel that is gone', () => {
    const p = createDefaultProject();
    p.tracks[1].channel = 'nope';
    expect(parseProject(serializeProject(p)).project.tracks[1].channel).toBeUndefined();
  });

  it('counts trim in the clip length', () => {
    expect(audioClipTicks({ id: 'x', soundId: 's', lane: 0, start: 0, seconds: 4, gain: 1, trim: 2 }, 120)).toBe(Math.round(2 / secondsPerTick(120)));
  });
});

describe('take names', () => {
  it('numbers takes per track', () => {
    expect(takeName([], 'Vocals')).toBe('Take 1 - Vocals');
    expect(takeName(['Take 1 - Vocals', 'Take 2 - Vocals', 'Take 7 - Guitar'], 'Vocals')).toBe('Take 3 - Vocals');
  });
});

describe('pan law', () => {
  it('keeps a channel at the same level whether its sound is mono or stereo', () => {
    // Centre: each side at -3 dB of a mono source, so a stereo source is not 3 dB louder.
    const [l, r] = panGains(0, Math.SQRT1_2);
    expect(l).toBeCloseTo(Math.SQRT1_2, 6);
    expect(r).toBeCloseTo(Math.SQRT1_2, 6);
  });
  it('master (no trim) is unity at centre and constant power when panned', () => {
    expect(panGains(0)[0]).toBeCloseTo(1, 6);
    const [l, r] = panGains(-1);
    expect(l).toBeCloseTo(Math.SQRT2, 6);
    expect(r).toBeCloseTo(0, 6);
  });
});
