# Veyra status

Last updated: 2026-12-20 (Phase 1)

## Working now

| Area | What works |
| --- | --- |
| Transport | Play/pause, stop (returns to where playback started; again goes to the start), loop on/off, position display in bars and time |
| Tempo and time signature | BPM 20 to 300 (type, drag, scroll, arrow keys), any time signature from 1/2 to 16/16 |
| Metronome | Accented downbeat, volume, never included in the mix or exports |
| Snap | Bar, beat, 1/8, 1/16, off. Applies to the playhead and loop region |
| Undo/redo | Every project change, with knob drags merged into one step |
| Timeline | Ruler, bar/beat grid, playhead that follows playback, loop region (draw, resize, move, double-click to toggle), scroll and Ctrl+scroll zoom |
| Audio engine | Lookahead scheduler with sample-accurate timing, channel strips (volume, pan, mute, solo, peak meters), master volume and meter |
| Drums | 16-pad sampler with the Veyra Starter Kit (16 sounds synthesised by Veyra), velocity, open/closed hat choke |
| Synth | 16-voice synth: 4 waveforms, 2 detuned oscillators, resonant low-pass filter with envelope, ADSR, pitch bend, mod |
| MIDI | Device detection and hot-plug, Akai MPK mini MK3 profile, generic profile for any controller, MIDI Learn on every knob, mapping list, live monitor, sustain pedal |
| Projects | New, open, save, save as (`.veyra` files), unsaved-changes warning, damaged files repaired with warnings |
| Sound library | Starter kit listing with click-to-preview |
| Desktop app | Electron shell, MIDI and mic permissions, Windows installer built on every push |

## Tests

- 35 unit tests: timing maths, scheduler (jitter, loops, tempo changes, odd meters), MIDI parsing, MPK profile, MIDI Learn, undo, project files, control ranges.
- 12 end-to-end checks in Chromium, including offline renders proving metronome clicks land within 8 samples of the exact beat position (120 BPM 4/4 and 97 BPM 7/8 looped), simulated MPK mini pads/keys/knobs, MIDI Learn, save and reopen.

## Next (Phase 2: beat creation)

- Step sequencer: 16 to 64 steps, velocity, swing, multiple patterns, preview
- Recording pads into the sequencer (this is when the Record button arrives)
- Loading your own samples onto pads (drag and drop WAV/MP3)
- Pattern clips on the timeline

## Not built yet (by plan)

- Record button: arrives with the step sequencer, when there is something to record into. It is left off the toolbar until then so there are no buttons that do nothing.
- Piano roll, scales, MIDI clock out to sync the MPK arpeggiator (Phase 3)
- Arrangement clips, mixer view, effects, WAV export, autosave (Phase 4)
- Audio and vocal recording with your USB mic (Phase 5)

## Known issues and limits

- Meters are mono peak meters; stereo meters come with the mixer.
- Knob takeover: turning an MPK knob jumps the value to the knob's position (no "soft takeover" yet).
- Latency is Windows shared-mode audio (WASAPI). The status bar shows the actual output latency on your PC; tell me if playing feels late.
- The installer is not code-signed, so Windows shows a SmartScreen warning on first install.
- Projects reference the built-in starter kit by name; your own samples will be stored with the project from Phase 2.
