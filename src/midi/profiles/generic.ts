import type { MidiMessage } from '../messages';
import type { DeviceProfile, MidiAction } from './types';

/** General MIDI drum channel. */
export const DRUM_CHANNEL = 10;
export const FIRST_PAD_NOTE = 36; // C1: the usual first pad on most controllers

/**
 * Sensible behaviour for any controller: notes on channel 10 play drum pads,
 * all other notes play the synth, the mod wheel and pitch bend work, and every
 * other knob is available to MIDI Learn.
 */
export function routeGeneric(msg: MidiMessage): MidiAction | null {
  switch (msg.type) {
    case 'noteon':
    case 'noteoff': {
      const on = msg.type === 'noteon';
      if (msg.channel === DRUM_CHANNEL) {
        const pad = (((msg.note - FIRST_PAD_NOTE) % 16) + 16) % 16;
        return { kind: 'pad', pad, velocity: msg.velocity / 127, on };
      }
      return { kind: 'note', note: msg.note, velocity: msg.velocity / 127, on };
    }
    case 'pitchbend':
      return { kind: 'bend', value: msg.value };
    case 'cc':
      if (msg.controller === 1) return { kind: 'mod', value: msg.value / 127 };
      if (msg.controller === 64) return { kind: 'sustain', on: msg.value >= 64 };
      return { kind: 'cc', channel: msg.channel, controller: msg.controller, value: msg.value };
    default:
      return null;
  }
}

export const genericProfile: DeviceProfile = {
  id: 'generic',
  name: 'Generic MIDI controller',
  matches: () => true,
  route: routeGeneric,
  defaultMappings: [],
};
