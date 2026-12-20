# Veyra

**Music Production Studio. Flow of Sound.**

Veyra is a desktop music production app (a DAW) for beatmakers and producers,
built with web audio technology and packaged for Windows with Electron.

Current stage: **Phase 1, core foundation.** See [docs/STATUS.md](docs/STATUS.md)
for what works today, what's next and known issues, and
[docs/DECISIONS.md](docs/DECISIONS.md) for the architecture choices and why.

## Install on Windows (easiest)

Every push builds a Windows installer automatically.

1. Open the repository's **Actions** tab on GitHub and pick the latest green
   "Build and test" run.
2. Download **Veyra-Windows-installer** at the bottom of the run, unzip it and
   run `Veyra Setup x.y.z.exe`.
3. Windows SmartScreen will warn that the app is from an unknown publisher,
   because the installer isn't code-signed yet. Choose **More info**, then
   **Run anyway**.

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

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| L | Loop on/off |
| M | Metronome on/off |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+S, Ctrl+Shift+S | Save, save as |
| Ctrl+O, Ctrl+N | Open, new project |
| Esc | Cancel MIDI Learn and silence all notes |
