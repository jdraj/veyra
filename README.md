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

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| R | Record on/off (pad hits go into the current pattern) |
| L | Loop on/off |
| M | Metronome on/off |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+S, Ctrl+Shift+S | Save, save as |
| Ctrl+O, Ctrl+N | Open, new project |
| Esc | Cancel MIDI Learn and silence all notes |
