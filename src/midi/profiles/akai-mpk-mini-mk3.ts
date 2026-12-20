import type { MidiMessage } from '../messages';
import { routeGeneric } from './generic';
import type { DeviceProfile, MidiAction } from './types';

/**
 * Akai MPK mini MK3, factory settings:
 * - 25 keys on channel 1
 * - 8 pads on channel 10: Bank A notes 36-43, Bank B notes 44-51
 * - K1-K8 send CC 70-77 (absolute 0-127)
 * - Joystick: left/right = pitch bend, up = CC 1 (modulation)
 * - Arpeggiator and Note Repeat generate notes on the keyboard itself
 *
 * If you change the MPK's program (with the MPK mini MK3 software or the
 * PROG SELECT button) the pads and knobs may send other messages. Veyra still
 * plays them through the generic rules, and MIDI Learn can remap anything.
 */
export const MPK_KNOB_CCS = [70, 71, 72, 73, 74, 75, 76, 77];

export const mpkMiniMk3Profile: DeviceProfile = {
  id: 'akai-mpk-mini-mk3',
  name: 'Akai MPK mini MK3',
  // Windows lists it as "MPK mini 3"; other systems may add the maker's name.
  matches: (portName) => /mpk\s*mini/i.test(portName) && !/plus|play/i.test(portName),
  route(msg: MidiMessage): MidiAction | null {
    if ((msg.type === 'noteon' || msg.type === 'noteoff') && msg.channel === 10 && msg.note >= 36 && msg.note <= 51) {
      return { kind: 'pad', pad: msg.note - 36, velocity: msg.velocity / 127, on: msg.type === 'noteon' };
    }
    return routeGeneric(msg);
  },
  defaultMappings: [
    { controller: 70, target: 'channel:drums.volume', label: 'K1' },
    { controller: 71, target: 'channel:synth.volume', label: 'K2' },
    { controller: 72, target: 'synth:synth.cutoff', label: 'K3' },
    { controller: 73, target: 'synth:synth.resonance', label: 'K4' },
    { controller: 74, target: 'synth:synth.attack', label: 'K5' },
    { controller: 75, target: 'synth:synth.release', label: 'K6' },
    { controller: 76, target: 'synth:synth.envAmount', label: 'K7' },
    { controller: 77, target: 'master.volume', label: 'K8' },
  ],
};
