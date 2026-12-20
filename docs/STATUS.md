# Veyra status

Last updated: 2026-12-20 (Phase 3)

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
| Sound library | Starter kit and My samples, click to preview, drag onto pads |
| Desktop app | Electron shell, MIDI and mic permissions, Windows installer built on every push |
| Channel rack | Step sequencer for all 16 drum sounds: click/drag to paint steps, per-step velocity (scroll or right-click), 16/32/48/64 steps, swing 50-75%, per-sound level, preview |
| Patterns | Multiple patterns: new, duplicate, rename, delete, clear. Pattern mode loops the selected pattern |
| Record | Arm Record (R) and play: pad hits go to the nearest step; keys you play (MPK or on-screen, sustain pedal included) become piano roll notes, quantized to the grid, layered over each loop |
| Piano roll | Synth notes per pattern: click to add, drag to move, drag the end to resize, right-click to delete, Alt+scroll for velocity, Ctrl+A, Delete, arrow keys to transpose (Shift = octave). Grid 1/4 to 1/32 or off, Quantize, Clear notes. Key and scale (9 scales) highlight in-key rows; Snap to scale keeps notes in key |
| Synth row | The channel rack shows the synth's notes under the drums; click it to open the piano roll. Timeline clips show notes too |
| MIDI clock out | Sends tempo, start and stop (24 pulses per beat, timed by the audio clock) to a MIDI output, so the MPK arpeggiator follows Veyra |
| Your own samples | Import WAV/MP3/OGG/FLAC (button, drag files onto the browser, a pad or a rack row, or right-click a pad). They are kept in Veyra's sample library and listed under My samples; drag any sound onto a pad to swap it |
| Audio buffer | Asks Windows for its smallest buffer by default (status bar, click to switch to Standard if you hear crackles) |
| Song mode | Place patterns on 8 timeline tracks (click a track), drag to move, double-click to edit, right-click to delete; Song mode plays the arrangement |
| Packs | Veyra Starter Synths (16 presets: bass, lead, pad, pluck, keys) with preview and Load; Veyra Starter Beats (9 beat sets: boom bap, trap, drill, house, dembow, afro swing, lo-fi, R&B, rock) added as new patterns |
| Browser | Collapsible groups (drum kits, synth presets, beat sets) remembered between sessions, and search across everything |
| Updates | The installed app checks GitHub for new versions; you choose when to download and when to restart. Every merge to main publishes a new release |

## Tests

- 58 unit tests: timing maths, scheduler (jitter, loops, tempo changes, odd meters), patterns and swing, song clips, piano roll notes in pattern and song mode, record quantize, scales, MIDI clock pulses and output, MIDI parsing, MPK profile, MIDI Learn, undo, project files (including upgrading phase 1 and 2 files), built-in packs, control ranges.
- 26 end-to-end checks in Chromium, including offline renders proving metronome clicks, swung steps and synth notes land on the exact sample; simulated MPK mini pads/keys/knobs; piano roll editing and snap to scale; recording keys over the loop; MIDI clock timing (pulse gaps within 2 ms); importing a sample onto a pad; MIDI Learn, channel rack, browser, presets, song mode, save and reopen.

## Next (Phase 4: arrangement and mix, the MVP)

- Mixer view with effects (EQ, compressor, reverb, delay)
- WAV export
- Clip resize, copy/paste and more arrangement editing
- Autosave

## Not built yet (by plan)

- Audio and vocal recording with your USB mic (Phase 5)
- More than one synth channel, per-note automation, piano roll ghost notes from other patterns
- Count-in before recording

## Known issues and limits

- Meters are mono peak meters; stereo meters come with the mixer.
- Knob takeover: turning an MPK knob jumps the value to the knob's position (no "soft takeover" yet).
- Latency: Veyra uses Windows shared-mode audio (WASAPI) and now asks for the smallest buffer the driver allows. The rest of the number in the status bar (hover it for the split) comes from Windows and the sound device: Bluetooth headphones add a lot, wired headphones on the PC's jack or a USB audio interface are best. Going lower still needs ASIO, which means native code; that is planned with audio recording in phase 5. Recorded notes and pad hits are placed where you heard the beat, so latency doesn't push them late.
- The installer is not code-signed, so Windows shows a SmartScreen warning on first install.
- Projects store which sample is on each pad, not the audio itself. Your samples live in Veyra's library on this PC; a project opened on another PC shows those pads as "Missing" until you import the same files there.
- The MPK arpeggiator follows clock only when its clock is set to External (MPK mini MK3 Program Editor). Veyra can't change that setting for you.
- Beat sets were written for the tempo shown next to them; adding one doesn't change your project tempo.
- Clips always use their pattern's full length (no resizing yet).
- Updates need the installer from the Releases page once; the phase 1 installer can't update itself.
