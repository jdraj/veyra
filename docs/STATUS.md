# Veyra status

Last updated: 2026-12-20 (Phase 2)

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
| Channel rack | Step sequencer for all 16 drum sounds: click/drag to paint steps, per-step velocity (scroll or right-click), 16/32/48/64 steps, swing 50-75%, per-sound level, preview |
| Patterns | Multiple patterns: new, duplicate, rename, delete, clear. Pattern mode loops the selected pattern |
| Record | Arm Record (R) and play: pad hits (MPK or on-screen) are written to the nearest step of the current pattern |
| Song mode | Place patterns on 8 timeline tracks (click a track), drag to move, double-click to edit, right-click to delete; Song mode plays the arrangement |
| Packs | Veyra Starter Synths (16 presets: bass, lead, pad, pluck, keys) with preview and Load; Veyra Starter Beats (9 beat sets: boom bap, trap, drill, house, dembow, afro swing, lo-fi, R&B, rock) added as new patterns |
| Browser | Collapsible groups (drum kits, synth presets, beat sets) remembered between sessions, and search across everything |
| Updates | The installed app checks GitHub for new versions; you choose when to download and when to restart. Every merge to main publishes a new release |

## Tests

- 43 unit tests: timing maths, scheduler (jitter, loops, tempo changes, odd meters), patterns and swing, song clips, MIDI parsing, MPK profile, MIDI Learn, undo, project files (including upgrading phase 1 files), built-in packs, control ranges.
- 19 end-to-end checks in Chromium, including offline renders proving metronome clicks and swung pattern steps land on the exact sample, simulated MPK mini pads/keys/knobs, MIDI Learn, channel rack, recording, browser search and groups, presets, song mode, save and reopen.

## Next (Phase 3: melody)

- Piano roll for the synth, with scales
- Recording the keys over a looping beat (into the piano roll)
- MIDI clock out so the MPK arpeggiator locks to Veyra's tempo
- Loading your own samples onto pads (drag and drop WAV/MP3), moved from phase 2

## Not built yet (by plan)

- Recording keys: Record currently captures pad hits. Recording the keys needs the piano roll to show and edit what you played, so it comes with phase 3.
- Piano roll, scales, MIDI clock out to sync the MPK arpeggiator (Phase 3)
- Clip resize, copy/paste and more arrangement editing, mixer view, effects, WAV export, autosave (Phase 4)
- Audio and vocal recording with your USB mic (Phase 5)

## Known issues and limits

- Meters are mono peak meters; stereo meters come with the mixer.
- Knob takeover: turning an MPK knob jumps the value to the knob's position (no "soft takeover" yet).
- Latency is Windows shared-mode audio (WASAPI). The status bar shows the actual output latency on your PC; tell me if playing feels late.
- The installer is not code-signed, so Windows shows a SmartScreen warning on first install.
- Projects reference the built-in starter kit by name; your own samples will be stored with the project once sample loading arrives.
- Beat sets were written for the tempo shown next to them; adding one doesn't change your project tempo.
- Clips always use their pattern's full length (no resizing yet).
- Updates need the installer from the Releases page once; the phase 1 installer can't update itself.
