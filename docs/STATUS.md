# Veyra status

Last updated: 2026-12-21 (AI assistant, phases A1 and A2)

## Working now

| Area | What works |
| --- | --- |
| Menu bar | File (new, open, save, save as, export, exit), Edit (undo/redo with what they undo, clip copy/paste/duplicate/delete/make unique, rename (F2)/duplicate/delete the selected channel, load/reset/clear the selected drum sound, add channel), View (piano roll, dock tabs, metronome, stop all sound), Help (keyboard shortcuts, check for updates, about). Undo and redo buttons beside it |
| Right-click and paste | Right-click deletes straight away, with no menu: a timeline clip, an instrument channel, a step. On a drum sound's name it clears that sound from the current pattern. Everything is undoable. Pasted and duplicated clips start at the next bar to the right of the selected clip, so repeated Ctrl+V lays copies end to end |
| Transport | Play/pause, stop (returns to where playback started; again goes to the start), loop on/off, position display: time in white on top, bar.beat.sixteenth below |
| Tempo and time signature | BPM 20 to 300: drag the number up/down (Shift for 0.1 steps), click to type, scroll, arrow keys. Any time signature from 1/2 to 16/16 |
| Metronome | Accented downbeat, volume, never included in the mix or exports |
| Snap | Bar, beat, 1/8, 1/16, off. Applies to the playhead and loop region |
| Undo/redo | Every project change, with knob drags merged into one step |
| Timeline | Ruler, bar/beat grid, playhead that follows playback, loop region (draw, resize, move, double-click to toggle), scroll and Ctrl+scroll zoom |
| Audio engine | Lookahead scheduler with sample-accurate timing, channel strips (volume, pan, mute, solo, peak meters), master volume and meter |
| Drums | 16-pad sampler with the Veyra Starter Kit (16 sounds synthesised by Veyra), velocity, open/closed hat choke |
| Instrument channels | As many instrument channels as you like (up to 32 channels), FL-style: add from the rack's "Add channel" menu or drag a preset/instrument from the browser. Click a channel to select it (your keyboard plays it, the piano roll edits it), double-click for the piano roll, right-click to rename, duplicate or delete. Mute light on each row. Each channel has its own mixer strip |
| Synth | 16-voice synth: 4 waveforms, 2 detuned oscillators, resonant low-pass filter with envelope, ADSR, filter LFO (rate and depth, for moving pads), pitch bend, mod |
| Built-in instruments | Grand piano, electric piano, clean, driven and lead electric guitar (a singing, sustained lead with vibrato that comes in after the note starts), bass guitar, 808 bass and distorted 808, synthesised by Veyra as multisamples (a sample every 4 semitones), with attack, release and tone knobs |
| Drum kits | Veyra Starter Kit (16 pads) plus Veyra Essentials (35 sounds: 6 kicks, 5 snares, 3 claps/snaps, 7 hats and a ride, 4 tuned 808s, 5 percussion, 5 FX) |
| MIDI | Device detection and hot-plug, Akai MPK mini MK3 profile, generic profile for any controller, MIDI Learn on every knob, mapping list, live monitor, sustain pedal |
| Projects | New, open, save, save as (`.veyra` files), unsaved-changes warning, damaged files repaired with warnings |
| Sound library | Starter kit and My samples, click to preview, drag onto pads |
| Desktop app | Electron shell, MIDI and mic permissions, Windows installer built on every push |
| Channel rack | Step sequencer for all 16 drum sounds: click/drag to paint steps, per-step velocity (scroll or right-click), 16/32/48/64 steps, swing 50-75%, per-sound level, preview |
| Patterns | Multiple patterns: new, duplicate, rename, delete, clear. Pattern mode loops the selected pattern |
| Record | Arm Record (R) and play: pad hits go to the nearest step; keys you play (MPK or on-screen, sustain pedal included) become piano roll notes, quantized to the grid, layered over each loop |
| Piano roll | A floating window (toolbar button or F7; drag the title to move, the corner to resize) for the selected channel, switchable from its title bar. Works for drum sounds too, played at any pitch (melodic 808s). Other channels' notes show faintly behind. Notes per pattern and channel: click to add, drag to move, drag the end to resize, right-click to delete, Alt+scroll for velocity, Ctrl+A, Delete, arrow keys to transpose (Shift = octave). Select several notes by Ctrl-dragging a box (or with the Select tool), then Ctrl+C / Ctrl+V (or the Copy and Paste buttons): the copy lands straight after the original and stays selected, so you can drag the whole group where you want it. Ctrl+X cuts, Ctrl+D duplicates. Copied notes can be pasted into another channel or pattern. Grid 1/4 to 1/32 or off, Quantize, Clear notes. Key and scale (9 scales) highlight in-key rows; Snap to scale keeps notes in key |
| Rack rows | The channel rack shows each instrument's notes under the drums; click a row to open the piano roll. Timeline clips show notes too |
| MIDI clock out | Sends tempo, start and stop (24 pulses per beat, timed by the audio clock) to a MIDI output, so the MPK arpeggiator follows Veyra |
| Your own samples | Import WAV/MP3/OGG/FLAC (button, drag files onto the browser, a pad or a rack row, or right-click a pad). They are kept in Veyra's sample library and listed under My samples; drag any sound onto a pad to swap it |
| Audio buffer | Asks Windows for its smallest buffer by default (status bar, click to switch to Standard if you hear crackles) |
| Timeline tracks | 8 tracks with a name (double-click to rename), Mute and Solo |
| Song mode | Place patterns on 8 timeline tracks (click a track, or drag a beat or starter set onto one), drag to move, drag the right edge to resize (the pattern repeats to fill, or is cut short), double-click to edit. Click selects a clip: Delete, Ctrl+C / Ctrl+V (pastes at the playhead), Ctrl+D duplicates. Right-click: duplicate, copy, make unique (own copy of the pattern), delete |
| Mixer | Mixer tab: per channel 3-band EQ (low shelf, mid bell with adjustable frequency, high shelf), compressor with threshold, ratio and a gain-reduction readout, reverb and delay sends, pan, fader, meter, mute/solo. Shared reverb (decay) and tempo-synced delay (1/4, 1/8, dotted, triplet; feedback, tone). Master fader, meter and limiter. Every control is MIDI-learnable and undoable |
| Effects | Each channel, and each drum sound on its own, has an effects chain (up to 8). Drop an effect on a drum sound's name (or click one in the browser with that sound selected) and only that sound gets it; the Sound shaper's Effects page switches between "This sound" and the whole drum channel. Drum rows with effects show an FX tag (click it to edit them). Effects: Echo/Delay (tempo-synced, ping-pong), Reverb, Chorus, Distortion, Filter (low/high/band-pass with a wobble LFO), Phaser, Tremolo and Lo-fi. Turn each on/off, reorder, remove; every knob is undoable and MIDI-learnable. The Effects pack has 30 ready-made chains, including 11 filters (warm low-pass, muffled, underwater, acid squelch, thin out, clean lows, radio, slow sweep, rising sweep, wobble bass, pulse filter) and slapback, dotted echo, ping-pong, dub delay, rooms and halls, warm drive, fuzz, dirty 808, lo-fi tape, telephone, chorus, phaser, tremolo, wobble bass and more): click one in the browser to put it on the selected channel, or drag it onto a channel in the rack or mixer. The mixer's FX button shows how many effects a channel has |
| Sound shaper | A floating window (F8, the toolbar button next to the piano roll, Shape on an instrument card, or right-click a channel or pad) for the selected channel or drum sound. Envelope: drag the points of the attack, decay, sustain and release (instruments) or attack, hold and decay drawn over the sound's waveform (drum sounds, with tuning of +/-24 semitones), and hear it when you let go. EQ: drag the low, mid and high points of a curve (frequency and boost/cut; scroll for the mid's width) over a live spectrum of the channel; each drum sound has its own EQ (more bass on just the kick). Effects: the channel's chain and the effects pack |
| Limiter | On the master by default: sound below -2.5 dB is untouched, peaks are rounded off below -0.3 dB, with no added delay |
| Export | Ctrl+E, File > Export, or the toolbar: the song (all clips) or the current pattern looped 1-16 times, as WAV (24-bit or dithered 16-bit) or MP3 (128-320 kbps), 44.1 or 48 kHz. Rendered faster than real time by the same engine, with the reverb/delay tail kept and silence trimmed. The metronome is never included |
| Autosave | Two kinds. A recovery copy every minute while there are unsaved changes; if Veyra closes unexpectedly, it offers to restore the work next time. And (desktop app, on by default, File menu to turn off) saving to your project file every 5 minutes once the project has been saved once; the status bar shows when it last did |
| Packs | 24 synth presets (bass, lead, pad, pluck, keys, and 8 atmospheric ones that start with reverb), 9 instrument presets (including Lead Guitar and Solo Lead with echo and hall), 19 effect chains, 15 beat sets (boom bap, trap, drill, house, dembow, afro swing, lo-fi, R&B, rock, jersey club, UK garage, phonk, drum and bass, dancehall, techno), and 6 starter sets (Midnight Trap, Lo-fi Sunday, Neon Drive, Afro Sunset, Ambient Drift, Garage Rock): drums, chords and bass on their own instruments, with tempo and key, added in one undo step |
| Browser | Nested groups with icons (starter sets, instruments, synth presets, drum sounds by type, beat sets, my samples), remembered between sessions, and search across everything. Pick anything up and drag it: a card follows the mouse and sways as you move. Sounds go on pads or rack rows; presets and instruments onto the rack (new channel) or onto a synth row; beats and sets onto the rack or a timeline track |
| AI assistant (F4) | One chat for the whole app, in the desktop app, with your own Anthropic API key. The focus chip follows the selected drum sound or channel, or covers the whole song. It changes sounds only through Veyra's own controls: EQ, envelope, drum sound tuning, effects and the effects pack, the mixer, instrument tone, tempo, the shared reverb and delay, master. It has no way to touch notes, steps, patterns or the arrangement. Each reply that changes something is one undo step ("AI: ..."), with a Keep / Undo bar. Model choice (Opus 5.5 default, Sonnet 5.5, Haiku 5.5) and an estimated cost for the chat. The key is encrypted with Windows' own protected storage, kept in the main process only, and never goes into project files, autosaves or exports |
| Updates | The installed app checks GitHub for new versions when it starts and every 3 hours while open, and says so when it finds one; you choose when to download and when to restart. Before restarting it saves your project (autosave on and the project has a file) or asks: Save and update, Update without saving (a recovery copy is offered back), or Cancel. Every merge to main publishes a new release |

## Tests

- 105 unit tests (the AI assistant adds: every tool keeps values in range and touches only its target, mistakes change nothing, no note tools, the project summary, cost estimates, one undo step per reply). 4.7 adds: effects on one drum sound are saved and opened, the filter presets). New: the lead guitar is in tune, note copy and paste positions, the EQ curve maths (flat, shelf, bell), every effect's settings and ranges, repairing saved effect chains, effects pack presets, saving and opening shaped sounds (and version 5 files). Earlier ones include: several channels in the sequencer, project files with extra channels and tracks (and upgrading version 4), track mute/solo, plucked strings in tune to within 3 cents, every built-in instrument rendering cleanly, every starter set and beat set using sounds that exist, MP3 encoding. Plus the earlier ones: timing maths, scheduler (jitter, loops, tempo changes, odd meters), patterns and swing, song clips (including resized clips that repeat or cut off), piano roll notes, record quantize, scales, MIDI clock, MIDI parsing, MPK profile, MIDI Learn, undo, project files (upgrading every older version), mixer targets, delay times, limiter curve, WAV encoding (16/24-bit), export length, built-in packs, control ranges.
- 52 end-to-end checks in Chromium (the AI assistant adds: a scripted model reply changes the focused kick through the tools, both tool results go back together, and Undo takes it all back). 4.7 adds: an echo on one drum sound leaves the others dry, dragging a filter onto one drum sound, clip paste landing on the next bar, right-click deleting clips, steps and channels and F2 renaming). New in 4.6: an echo repeats a hit exactly a beat later and every effect renders clean sound; a drum sound's decay cuts it short, tuning shortens it and its own EQ adds bass (offline renders); piano roll box-select, copy and paste, then dragging the pasted group; the Sound shaper (dragging the envelope and EQ points, adding effects from the pack, shaping a drum sound). From 4.5: dragging the tempo, the time display, the menu bar, adding a piano channel and playing it from the MPK, the piano roll window on a drum sound (an octave up plays twice as fast), dragging a preset onto the rack (the card really tilts), a starter set where every part is heard, dragging a beat onto a timeline track, muting a track, the Essentials kit, MP3 export. Earlier ones: including offline renders proving clicks, swung steps and synth notes land on the exact sample; the EQ taking the kick out; reverb leaving a tail; the limiter keeping a clipping mix under 0 dB; exporting a WAV of the right length; resizing/duplicating/deleting clips; restoring an autosave after a reload; plus all the earlier MIDI, piano roll, recording, browser and sample checks.

## Next (Phase 5: audio and vocals)

- Record your USB mic onto audio tracks, with a count-in
- Audio clips on the timeline
- Look at ASIO / exclusive-mode audio for lower latency

## Not built yet (by plan)

- AI assistant phase A3: writing help (drum patterns, melodies, chords), only when you ask
- AI assistant phase A4: "listening" with analyser numbers (frequency balance, loudness)


- Audio and vocal recording with your USB mic (Phase 5)
- Your own synth designs (FL-style custom synthesizers) beyond the built-in synth's knobs
- Per-note automation, slide/glide between 808 notes
- Count-in before recording

## Known issues and limits

- The AI assistant can't hear the audio yet; it works from the settings. Its cost shown in the window is an estimate from list prices; the Anthropic console has the exact amount. It needs an internet connection and only works in the desktop app.

- The built-in piano, guitars and bass are synthesised, not recordings of real instruments: good for writing, but a real sampled piano will sound more natural in a final mix.
- Starter sets put their drums on the starter kit's pads; they don't change your pad sounds.
- The first note of a built-in instrument can take up to about 0.1 s while its samples are made; Veyra prepares the notes a song uses when the channel is created.
- Meters are peak meters of the left+right mix, not separate stereo meters.
- Turning a channel's compressor on delays that channel by about 6 ms (Chromium's compressor looks ahead). Veyra doesn't compensate for that yet; it is only audible on very tight layered hits.
- A brand-new project that has never been saved only gets the recovery copy: autosaving it to a file would mean asking where, so save it once (Ctrl+S) to start autosaving.
- The Lo-fi effect lowers the bit depth but not the sample rate (that needs an audio worklet).
- The EQ graph's spectrum shows what the channel plays after its fader, so a muted or silent channel shows nothing.
- Knob takeover: turning an MPK knob jumps the value to the knob's position (no "soft takeover" yet).
- Latency: Veyra uses Windows shared-mode audio (WASAPI) and now asks for the smallest buffer the driver allows. The rest of the number in the status bar (hover it for the split) comes from Windows and the sound device: Bluetooth headphones add a lot, wired headphones on the PC's jack or a USB audio interface are best. Going lower still needs ASIO, which means native code; that is planned with audio recording in phase 5. Recorded notes and pad hits are placed where you heard the beat, so latency doesn't push them late.
- The installer is not code-signed, so Windows shows a SmartScreen warning on first install.
- Projects store which sample is on each pad, not the audio itself. Your samples live in Veyra's library on this PC; a project opened on another PC shows those pads as "Missing" until you import the same files there.
- The MPK arpeggiator follows clock only when its clock is set to External (MPK mini MK3 Program Editor). Veyra can't change that setting for you.
- Beat sets were written for the tempo shown next to them; adding one doesn't change your project tempo.
- Updates need the installer from the Releases page once; the phase 1 installer can't update itself.
