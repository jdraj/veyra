import { describe, expect, it } from 'vitest';
import { allPlaying, channelAudible, muteAll, padAudible, playAll, toggleChannelSolo, togglePadMute, togglePadSolo } from '../../src/project/audible';
import { audibleParts } from '../../src/project/isolate';
import { isInstrument, type DrumChannel, type Project } from '../../src/project/model';
import { parseProject, serializeProject } from '../../src/project/serialize';
import { createDefaultProject } from './helpers';

const drums = (p: Project) => p.channels.find((c): c is DrumChannel => c.kind === 'drums')!;
const inst = (p: Project) => p.channels.find(isInstrument)!;
const heard = (p: Project) => [...drums(p).pads.flatMap((x, i) => (!x.hidden && padAudible(p, i) ? [i] : [])), ...p.channels.filter((c) => isInstrument(c) && channelAudible(p, c)).map((c) => c.id)];

describe('mute and solo in the channel rack', () => {
  it('soloing a drum sound silences the other sounds and the instruments', () => {
    const p = createDefaultProject();
    togglePadSolo(p, 2);
    expect(heard(p)).toEqual([2]);
    toggleChannelSolo(p, inst(p).id);
    expect(heard(p)).toEqual([2, inst(p).id]);
    togglePadSolo(p, 2);
    expect(heard(p)).toEqual([inst(p).id]);
  });

  it('mute all silences every row; play all clears mutes and solos', () => {
    const p = createDefaultProject();
    expect(allPlaying(p)).toBe(true);
    muteAll(p);
    expect(heard(p)).toEqual([]);
    expect(allPlaying(p)).toBe(false);
    togglePadMute(p, 0);
    expect(heard(p)).toEqual([0]);
    playAll(p);
    expect(allPlaying(p)).toBe(true);
    expect(p).toEqual(createDefaultProject());
  });

  it('soloing a muted row makes it heard', () => {
    const p = createDefaultProject();
    muteAll(p);
    togglePadSolo(p, 3);
    expect(heard(p)).toEqual([3]);
    toggleChannelSolo(p, inst(p).id);
    expect(heard(p)).toEqual([3, inst(p).id]);
  });

  it('with the drum channel muted in the mixer, turning on one sound brings back only that one', () => {
    const p = createDefaultProject();
    drums(p).mute = true;
    togglePadMute(p, 1);
    expect(heard(p)).toEqual([1, inst(p).id]);
  });

  it('is saved with the project, and the mix check only hears what plays', () => {
    const p = createDefaultProject();
    p.patterns[0].rows[0][0] = 100;
    p.patterns[0].rows[1][4] = 100;
    togglePadSolo(p, 1);
    togglePadMute(p, 5);
    const back = parseProject(serializeProject(p)).project;
    expect(drums(back).pads[1].solo).toBe(true);
    expect(drums(back).pads[5].mute).toBe(true);
    expect(audibleParts(back, 'pattern', () => undefined).map((x) => x.key)).toEqual(['drums:1']);
  });
});
