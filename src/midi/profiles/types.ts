import type { MidiMessage } from '../messages';

/** What a MIDI message means to Veyra once a device profile has read it. */
export type MidiAction =
  | { kind: 'pad'; pad: number; velocity: number; on: boolean }
  | { kind: 'note'; note: number; velocity: number; on: boolean }
  | { kind: 'bend'; value: number }
  | { kind: 'mod'; value: number }
  | { kind: 'cc'; channel: number; controller: number; value: number }
  | { kind: 'sustain'; on: boolean };

export interface DefaultMapping {
  controller: number;
  target: string;
  label: string; // e.g. "K1"
}

/**
 * A device profile explains one controller to Veyra: which notes are pads,
 * which knobs do what by default. Adding a new controller means adding a
 * profile file; nothing else changes.
 */
export interface DeviceProfile {
  id: string;
  name: string;
  matches(portName: string): boolean;
  route(msg: MidiMessage): MidiAction | null;
  defaultMappings: DefaultMapping[];
}
