import { describe, expect, it } from 'vitest';
import { audioClipTicks, PROJECT_VERSION } from '../../src/project/model';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { exportRange } from '../../src/project/exportRange';
import { createDefaultProject } from './helpers';

describe('samples on the timeline', () => {
  it('last as long as the sample at the project tempo, or as trimmed', () => {
    const c = { id: 'a', soundId: 'user:x', lane: 0, start: 0, seconds: 1, gain: 1 };
    expect(audioClipTicks(c, 120)).toBe(1920); // 1 s = 2 beats at 120 BPM
    expect(audioClipTicks({ ...c, length: 480 }, 120)).toBe(480);
    expect(audioClipTicks({ ...c, length: 99999 }, 120)).toBe(1920);
  });

  it('are saved and opened (version 7), and older files have none', () => {
    const p = createDefaultProject();
    p.audioClips.push({ id: 'a1', soundId: 'user:abc', lane: 3, start: 3840, seconds: 2.5, length: 960, gain: 0.8 });
    const { project } = parseProject(serializeProject(p));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.audioClips).toEqual(p.audioClips);
    const old = JSON.parse(serializeProject(createDefaultProject()));
    old.version = 6;
    delete old.audioClips;
    expect(parseProject(JSON.stringify(old)).project.audioClips).toEqual([]);
  });

  it('drop broken entries', () => {
    const raw = JSON.parse(serializeProject(createDefaultProject()));
    raw.audioClips = [{ id: 'x' }, { id: 'y', soundId: 'user:a', seconds: -1 }, null];
    expect(parseProject(JSON.stringify(raw)).project.audioClips).toEqual([]);
  });

  it('count towards the song length for export', () => {
    const p = createDefaultProject();
    p.audioClips.push({ id: 'a1', soundId: 'user:abc', lane: 0, start: 3840, seconds: 1, gain: 1 });
    expect(exportRange(p, 'song')).toEqual({ start: 0, end: 3840 + 1920 });
  });
});
