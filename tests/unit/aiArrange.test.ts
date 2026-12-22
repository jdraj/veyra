import { describe, expect, it } from 'vitest';
import { runTool } from '../../src/ai/tools';
import { describeProject } from '../../src/ai/describe';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { currentPattern, type Project } from '../../src/project/model';
import { PPQ } from '../../src/engine/transport/timing';
import { createDefaultProject } from './helpers';

const run = (p: Project, name: string, input: unknown) => runTool(p, name, input, () => undefined, (t) => t);
const BAR = PPQ * 4; // 4/4

function song(): Project {
  const p = createDefaultProject();
  run(p, 'set_drum_steps', { target: 'drums:0', steps: 'x---' });
  currentPattern(p).name = 'Beat';
  return p;
}

describe('AI arranging tools (song timeline)', () => {
  it('places patterns by bar, on the first free track, repeating to fill', () => {
    const p = song();
    expect(run(p, 'place_pattern', { pattern: 'Beat', start_bar: 1, bars: 8 }).isError).toBe(false);
    expect(run(p, 'place_pattern', { pattern: 'beat', start_bar: 5, bars: 4 }).isError).toBe(false);
    expect(p.clips).toHaveLength(2);
    expect(p.clips[0]).toMatchObject({ lane: 0, start: 0, length: 8 * BAR });
    expect(p.clips[1]).toMatchObject({ lane: 1, start: 4 * BAR, length: 4 * BAR }); // track 1 was busy
    expect(run(p, 'place_pattern', { pattern: 'Nope', start_bar: 1 }).isError).toBe(true);
  });

  it('trims a clip it lands on when a track is named', () => {
    const p = song();
    run(p, 'place_pattern', { pattern: 'Beat', start_bar: 1, bars: 8, track: 1 });
    run(p, 'place_pattern', { pattern: 'Beat', start_bar: 5, bars: 4, track: 1 });
    expect(p.clips.map((c) => [c.lane, c.start / BAR, (c.length ?? 0) / BAR])).toEqual([[0, 0, 4], [0, 4, 4]]);
  });

  it('makes a drop: a copy of the pattern without the drums', () => {
    const p = song();
    run(p, 'write_notes', { target: 'synth', notes: [{ pitch: 'C4', start: 0, length: 1 }] });
    const out = run(p, 'set_pattern', { duplicate: true, name: 'Drop', clear_parts: ['drums'] });
    expect(out.isError).toBe(false);
    expect(currentPattern(p).name).toBe('Drop');
    expect(currentPattern(p).rows.flat().some((v) => v > 0)).toBe(false);
    expect(currentPattern(p).notes.synth).toHaveLength(1);
    expect(p.patterns.find((x) => x.name === 'Beat')!.rows[0][0]).toBe(100);
  });

  it('names sections, clears a range, and sets tracks', () => {
    const p = song();
    run(p, 'set_section', { bar: 1, name: 'Intro' });
    run(p, 'set_section', { bar: 5, name: 'Chorus' });
    expect(p.markers).toEqual([{ start: 0, name: 'Intro' }, { start: 4 * BAR, name: 'Chorus' }]);
    run(p, 'set_section', { bar: 5, name: '' });
    expect(p.markers).toHaveLength(1);
    run(p, 'place_pattern', { pattern: 'Beat', start_bar: 1, bars: 4 });
    run(p, 'place_pattern', { pattern: 'Beat', start_bar: 9, bars: 4 });
    expect(JSON.parse(run(p, 'clear_timeline', { from_bar: 5 }).text).removed).toBe(1);
    expect(run(p, 'clear_timeline', { from_bar: 20 }).isError).toBe(true);
    run(p, 'set_track', { track: 2, name: 'Chords', mute: true });
    expect(p.tracks[1]).toMatchObject({ name: 'Chords', mute: true });
  });

  it('shows the AI the timeline in bars, and saves sections in the project file', () => {
    const p = song();
    run(p, 'place_pattern', { pattern: 'Beat', start_bar: 3, bars: 2 });
    run(p, 'set_section', { bar: 3, name: 'Verse' });
    const s = describeProject(p) as { song_timeline: { song_length_bars: number; sections: unknown[]; clips: unknown[] } };
    expect(s.song_timeline.clips).toEqual([{ track: 1, pattern: 'Beat', start_bar: 3, bars: 2 }]);
    expect(s.song_timeline.sections).toEqual([{ bar: 3, name: 'Verse' }]);
    expect(s.song_timeline.song_length_bars).toBe(4);
    const back = parseProject(serializeProject(p)).project;
    expect(back.markers).toEqual([{ start: 2 * BAR, name: 'Verse' }]);
  });
});
