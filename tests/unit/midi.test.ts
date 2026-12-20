import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MidiManager } from '../../src/midi/manager';
import { MappingStore } from '../../src/midi/mappings';
import { parseMidi } from '../../src/midi/messages';
import { genericProfile, mpkMiniMk3Profile, profileFor } from '../../src/midi/profiles';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('MIDI message parsing', () => {
  it('reads notes, treating velocity 0 as note off', () => {
    expect(parseMidi([0x90, 60, 100])).toEqual({ type: 'noteon', channel: 1, note: 60, velocity: 100 });
    expect(parseMidi([0x99, 36, 0])).toEqual({ type: 'noteoff', channel: 10, note: 36, velocity: 0 });
    expect(parseMidi([0x80, 60, 64])).toEqual({ type: 'noteoff', channel: 1, note: 60, velocity: 64 });
  });
  it('reads CC and pitch bend', () => {
    expect(parseMidi([0xb0, 70, 127])).toEqual({ type: 'cc', channel: 1, controller: 70, value: 127 });
    expect(parseMidi([0xe0, 0, 64])).toMatchObject({ type: 'pitchbend', value: 0 });
    expect((parseMidi([0xe0, 127, 127]) as { value: number }).value).toBeCloseTo(1, 5);
    expect((parseMidi([0xe0, 0, 0]) as { value: number }).value).toBe(-1);
  });
  it('reads realtime messages', () => {
    expect(parseMidi([0xf8]).type).toBe('clock');
    expect(parseMidi([0xfa]).type).toBe('start');
  });
});

describe('device profiles', () => {
  it('recognises the MPK mini MK3 by its port name', () => {
    expect(profileFor('MPK mini 3').id).toBe('akai-mpk-mini-mk3');
    expect(profileFor('Akai MPK mini 3 MIDI 1').id).toBe('akai-mpk-mini-mk3');
    expect(profileFor('MPK mini Plus').id).toBe('generic');
    expect(profileFor('Some Keyboard').id).toBe('generic');
  });
  it('maps MPK pads (bank A and B) to drum pads 1-16', () => {
    expect(mpkMiniMk3Profile.route(parseMidi([0x99, 36, 127]))).toMatchObject({ kind: 'pad', pad: 0, on: true });
    expect(mpkMiniMk3Profile.route(parseMidi([0x99, 43, 64]))).toMatchObject({ kind: 'pad', pad: 7 });
    expect(mpkMiniMk3Profile.route(parseMidi([0x99, 51, 64]))).toMatchObject({ kind: 'pad', pad: 15 });
  });
  it('sends MPK keys, joystick and knobs to the right place', () => {
    expect(mpkMiniMk3Profile.route(parseMidi([0x90, 60, 90]))).toMatchObject({ kind: 'note', note: 60, on: true });
    expect(mpkMiniMk3Profile.route(parseMidi([0xe0, 0, 96]))).toMatchObject({ kind: 'bend' });
    expect(mpkMiniMk3Profile.route(parseMidi([0xb0, 1, 127]))).toEqual({ kind: 'mod', value: 1 });
    expect(mpkMiniMk3Profile.route(parseMidi([0xb0, 70, 10]))).toEqual({ kind: 'cc', channel: 1, controller: 70, value: 10 });
    expect(mpkMiniMk3Profile.defaultMappings.map((m) => m.controller)).toEqual([70, 71, 72, 73, 74, 75, 76, 77]);
  });
  it('generic profile: channel 10 plays pads, anything else plays the synth', () => {
    expect(genericProfile.route(parseMidi([0x99, 38, 100]))).toMatchObject({ kind: 'pad', pad: 2 });
    expect(genericProfile.route(parseMidi([0x92, 38, 100]))).toMatchObject({ kind: 'note', note: 38 });
    expect(genericProfile.route(parseMidi([0xb0, 64, 127]))).toEqual({ kind: 'sustain', on: true });
  });
});

describe('MIDI manager', () => {
  let actions: unknown[];
  let controls: [string, number][];
  let mgr: MidiManager;

  beforeEach(() => {
    actions = [];
    controls = [];
    mgr = new MidiManager({ action: (a) => actions.push(a), control: (t, v) => controls.push([t, v]) }, new MappingStore(memoryStorage()));
    mgr.devices.set('in-1', { id: 'in-1', name: 'MPK mini 3', manufacturer: 'AKAI', connected: true, profile: mpkMiniMk3Profile, lastActivity: 0 });
    mgr.devices.set('in-2', { id: 'in-2', name: 'Other Keys', manufacturer: '', connected: true, profile: genericProfile, lastActivity: 0 });
  });

  it('plays pads and keys', () => {
    mgr.handle('in-1', [0x99, 37, 127]);
    mgr.handle('in-1', [0x90, 64, 64]);
    expect(actions).toEqual([
      { kind: 'pad', pad: 1, velocity: 1, on: true },
      { kind: 'note', note: 64, velocity: 64 / 127, on: true },
    ]);
  });

  it('uses the MPK knob defaults: K1 drums volume, K8 master volume', () => {
    mgr.handle('in-1', [0xb0, 70, 127]);
    mgr.handle('in-1', [0xb0, 77, 0]);
    expect(controls).toEqual([['channel:drums.volume', 1], ['master.volume', 0]]);
  });

  it('ignores unmapped knobs on unknown devices until learned', () => {
    mgr.handle('in-2', [0xb0, 20, 64]);
    expect(controls).toEqual([]);
  });

  it('MIDI Learn binds the next knob and overrides the profile default', () => {
    mgr.startLearn('synth:synth.cutoff');
    mgr.handle('in-1', [0xb0, 70, 64]); // K1, normally drums volume
    expect(mgr.learnTarget).toBeNull();
    expect(controls.at(-1)?.[0]).toBe('synth:synth.cutoff');
    controls.length = 0;
    mgr.handle('in-1', [0xb0, 70, 127]);
    expect(controls).toEqual([['synth:synth.cutoff', 1]]);
    // K3 was the profile default for cutoff; the learned knob now owns cutoff.
    mgr.handle('in-1', [0xb0, 72, 127]);
    expect(controls).toEqual([['synth:synth.cutoff', 1]]);
  });

  it('remembers learned mappings across restarts', () => {
    const storage = memoryStorage();
    const a = new MappingStore(storage);
    a.learn({ deviceName: 'X', channel: 1, controller: 21, target: 'master.volume' });
    const b = new MappingStore(storage);
    expect(b.all).toEqual([{ deviceName: 'X', channel: 1, controller: 21, target: 'master.volume' }]);
  });

  it('ignores messages from unknown ports and clock spam', () => {
    const spy = vi.fn();
    mgr.subscribe(spy);
    mgr.handle('nope', [0x90, 60, 100]);
    mgr.handle('in-1', [0xf8]);
    expect(actions).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
