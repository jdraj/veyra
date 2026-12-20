/** Decoding raw MIDI bytes. Channels are reported 1-16, as printed on hardware. */

export type MidiMessage =
  | { type: 'noteon'; channel: number; note: number; velocity: number }
  | { type: 'noteoff'; channel: number; note: number; velocity: number }
  | { type: 'cc'; channel: number; controller: number; value: number }
  | { type: 'pitchbend'; channel: number; value: number } // -1..1
  | { type: 'program'; channel: number; program: number }
  | { type: 'aftertouch'; channel: number; value: number }
  | { type: 'polyaftertouch'; channel: number; note: number; value: number }
  | { type: 'clock' | 'start' | 'continue' | 'stop' | 'activesensing' | 'reset' }
  | { type: 'unknown'; status: number };

export function parseMidi(data: ArrayLike<number>): MidiMessage {
  const status = data[0] ?? 0;
  const d1 = data[1] ?? 0;
  const d2 = data[2] ?? 0;
  if (status >= 0xf0) {
    switch (status) {
      case 0xf8: return { type: 'clock' };
      case 0xfa: return { type: 'start' };
      case 0xfb: return { type: 'continue' };
      case 0xfc: return { type: 'stop' };
      case 0xfe: return { type: 'activesensing' };
      case 0xff: return { type: 'reset' };
      default: return { type: 'unknown', status };
    }
  }
  const kind = status & 0xf0;
  const channel = (status & 0x0f) + 1;
  switch (kind) {
    case 0x90:
      // Running a note-on at velocity 0 is the standard way to send note-off.
      return d2 === 0 ? { type: 'noteoff', channel, note: d1, velocity: 0 } : { type: 'noteon', channel, note: d1, velocity: d2 };
    case 0x80: return { type: 'noteoff', channel, note: d1, velocity: d2 };
    case 0xb0: return { type: 'cc', channel, controller: d1, value: d2 };
    case 0xe0: {
      const raw = (d2 << 7) | d1; // 0..16383, centre 8192
      return { type: 'pitchbend', channel, value: raw >= 8192 ? (raw - 8192) / 8191 : (raw - 8192) / 8192 };
    }
    case 0xc0: return { type: 'program', channel, program: d1 };
    case 0xd0: return { type: 'aftertouch', channel, value: d1 };
    case 0xa0: return { type: 'polyaftertouch', channel, note: d1, value: d2 };
    default: return { type: 'unknown', status };
  }
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(note: number): string {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

export function describeMessage(m: MidiMessage): string {
  switch (m.type) {
    case 'noteon': return `Note on ${noteName(m.note)} vel ${m.velocity} (ch ${m.channel})`;
    case 'noteoff': return `Note off ${noteName(m.note)} (ch ${m.channel})`;
    case 'cc': return `CC ${m.controller} = ${m.value} (ch ${m.channel})`;
    case 'pitchbend': return `Pitch bend ${m.value.toFixed(2)} (ch ${m.channel})`;
    case 'program': return `Program ${m.program + 1} (ch ${m.channel})`;
    case 'aftertouch': return `Aftertouch ${m.value} (ch ${m.channel})`;
    case 'polyaftertouch': return `Poly aftertouch ${noteName(m.note)} ${m.value}`;
    case 'unknown': return `Status 0x${m.status.toString(16)}`;
    default: return m.type;
  }
}
