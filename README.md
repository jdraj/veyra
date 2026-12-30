# Veyra

**Music Production Studio. Flow of Sound.**

Veyra is a desktop music production app (a DAW) for beatmakers and producers,
built with web audio technology and packaged for Windows with Electron.

Current stage: **Phase 2, beats and packs.** See [docs/STATUS.md](docs/STATUS.md)
for what works today, what's next and known issues, and
[docs/DECISIONS.md](docs/DECISIONS.md) for the architecture choices and why.

## Install on Windows

1. Open the [latest release](https://github.com/jdraj/veyra/releases/latest)
   and download `Veyra-Setup-x.y.z.exe`.
2. Windows SmartScreen will warn that the app is from an unknown publisher,
   because the installer isn't code-signed. Choose **More info**, then
   **Run anyway**.

## Updating

Every change merged into `main` publishes a new release. In Veyra, the status
bar at the bottom shows your version. It checks for updates when it starts;
click **Download**, then **Restart to update** when you're ready. Nothing
installs without your click. You can also click **Check for updates** any time.

## Run from source

You need [Node.js 22 LTS](https://nodejs.org).

```
npm install
npm run dev        # opens Veyra in a desktop window with live reload
```

Other commands:

| Command | What it does |
| --- | --- |
| `npm run dev:web` | Run Veyra in Chrome or Edge at http://localhost:5173 (no desktop window) |
| `npm test` | Unit tests: timing, scheduler, MIDI, undo, project files |
| `npm run build:web && npm run test:e2e` | Full app tests in a real browser, including sample-accurate timing checks |
| `npm run dist:win` | Build the Windows installer into `release/` (run on Windows) |
| `npm run kit` | Regenerate the starter drum kit WAV files |

## Connecting the Akai MPK mini MK3

Plug it in with its USB cable, before or after opening Veyra. No driver is
needed. Veyra recognises it and applies its profile:

- **Pads** (Bank A and B) play the 16 drum sounds.
- **Keys** play the synth. The **joystick** bends pitch (left/right) and opens
  the filter (up).
- **K1 to K8**: drums volume, synth volume, cutoff, resonance, attack,
  release, filter envelope amount, master volume.
- **Any knob** in Veyra can be remapped: right-click it, choose **MIDI Learn**,
  then turn a knob on the MPK.

The **MIDI** tab shows connected devices, the current mappings and a live
monitor of incoming messages.

While a **Violet** channel is selected, K1 to K8 turn that synth instead: cutoff,
resonance, filter envelope, LFO to filter, attack, release, unison detune and FM.

**Arpeggiator in time with Veyra:** in the MIDI tab, set **MIDI clock out** to
your MPK mini. In the MPK mini MK3 Program Editor, set the arpeggiator's clock
to External. The arpeggiator then follows Veyra's tempo while Veyra plays.

## Melodies and recording

- **Piano Roll** tab: click to add a note, drag to move, drag its end to
  resize, right-click to delete, Alt + scroll to change velocity. Pick the
  song's key and scale to highlight the notes that fit; **Snap to scale** keeps
  new notes in key.
- **Record over a beat:** in Pattern mode, press R, then Space. Play pads or
  keys; pads go into the channel rack, keys into the piano roll, snapped to the
  piano roll's grid (choose Off for exact timing). Each loop adds to what's
  there.

## Mixing and exporting

- **Mixer** tab: EQ, compressor, reverb and delay sends, pan and fader for each
  channel, plus the master with its limiter (on by default, so nothing clips).
- **Export** (Ctrl+E, or the arrow button in the toolbar): the whole song or
  the current pattern looped, as a WAV file.
- **Arranging:** drag a clip's right edge to repeat its pattern. Click a clip
  to select it, then Ctrl+D to duplicate, Ctrl+C / Ctrl+V to copy it to the
  playhead, Delete to remove it.
- **Autosave:** every minute while you have unsaved changes. If Veyra closes
  unexpectedly, it offers to restore your work when you open it again.

## Your own samples

Click **Import samples...** in the browser, or drop audio files onto the
browser, a pad, or a channel rack row. Drag any sound from the browser onto a
pad to swap it. Right-click a pad to load a file or go back to the starter
sound.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| F10 | Violet, the synth with live knobs |
| R | Record on/off (pads into the channel rack, keys into the piano roll) |
| L | Loop on/off |
| M | Metronome on/off |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+S, Ctrl+Shift+S | Save, save as |
| Ctrl+O, Ctrl+N | Open, new project |
| Ctrl+E | Export audio |
| Ctrl+D, Ctrl+C, Ctrl+V, Delete | Duplicate, copy, paste (at the playhead), delete the selected clip |
| Esc | Cancel MIDI Learn and silence all notes |

## Licence

Copyright (c) 2026 Jai (jdraj). All rights reserved. See [LICENSE](LICENSE).
The recorded sounds and open-source packages Veyra uses keep their own
licences; sound credits are in [docs/CREDITS.md](docs/CREDITS.md).
