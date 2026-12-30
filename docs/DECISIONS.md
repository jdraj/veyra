# Architecture decisions

Short records of the important technical choices, in plain language.

## 1. Web audio technology in an Electron desktop app (2026-12-20)

Veyra is built with React and TypeScript, plays sound with the Web Audio API,
reads controllers with Web MIDI, and ships as a Windows app with Electron.

- Why: fastest path to a working, testable DAW; Chromium's audio and MIDI
  support is mature; one codebase can also run in a browser.
- Cost: no VST plugins and no direct ASIO in this setup. Both would need a
  native add-on. Revisit in phase 5/6 with real numbers.

## 2. The engine is separate from the UI

`src/engine` has no React in it. The UI calls the engine's public methods and
receives events (playhead, meters, pad hits). The project model
(`src/project`) is plain data shared by both.

- Why: playback must not depend on how busy the screen is, and the engine
  can be tested on its own or replaced by a native engine later.

## 3. Our own scheduler instead of Tone.js

A lookahead scheduler (`src/engine/scheduler`) places every event at an exact
audio-clock time about 120 ms ahead. A Web Worker supplies the steady tick
that drives it, so the page being busy or in the background doesn't stall it.
The scheduling work itself runs on the main thread when that tick arrives; the
120 ms window absorbs normal UI pauses. If heavy screens later cause late
notes, the next step is moving sequencing into an AudioWorklet.

Event times are always computed from the start of the current segment (since
the last tempo change or loop wrap), never by summing small steps, so no
rounding drift builds up.

- Why not Tone.js: it would own timing, mixing and effects, which are the
  core of a DAW. We keep that code ours and dependency-free.

## 4. Same engine for live play and offline rendering

The engine accepts any `BaseAudioContext`. Live playback uses an
`AudioContext`; tests and (from phase 4) WAV export use an
`OfflineAudioContext` with the same code, so the export sounds exactly like
playback.

## 5. Undo by snapshots

Every change to the project goes through `History.apply`, which stores the
project before and after. Changes with the same merge key within a second
(dragging a knob, turning K1) collapse into one undo step. Projects are small,
so snapshots are simple and safe. If projects grow large (long audio editing
histories), switch to storing patches.

## 6. Device profiles for MIDI controllers

Each controller is described by a small profile file (`src/midi/profiles`):
how to recognise it, which notes are pads, default knob mappings. Anything
without a profile still works through the generic rules (channel 10 = drums)
and MIDI Learn. Learned mappings are personal settings stored on this
computer, so they follow you across projects.

## 7. Project files

`.veyra` files are JSON with a format name and version. Opening a damaged
file repairs bad values with defaults and lists what was fixed. Files from a
newer Veyra are refused with a clear message instead of being misread.

## 8. Starter kit synthesised in code

`scripts/build-starter-kit.mjs` generates the 16 starter drum sounds. This
means the kit has no licensing questions and is fully ours to reuse in packs.

## 9. Patterns, swing and song mode (phase 2)

Drum patterns store one velocity per 16th step per pad (0 = off), which keeps
files small and edits simple. Swing uses the MPK mini's scale (50% straight to
75%) and only moves every second 16th, so steps stay on the grid you see.
Pattern mode loops the selected pattern; song mode plays pattern clips placed
on the timeline. Both go through the same scheduler and sampler as everything
else, so they are exactly as tight as the metronome tests show.

## 10. Packs

Built-in packs (`src/packs`) are plain data: drum kits, synth presets and beat
sets (rows written as `x---x---` strings keyed by sound, so a beat set works
with any kit that has those sounds). Packs you build later will use the same
shapes, so the browser groups and searches them the same way.

## 11. Updates through GitHub Releases

Every push to `main` builds a Windows installer with a new version number
(major.minor from package.json, patch = build number) and publishes it as a
GitHub Release. The app uses electron-updater to look for a newer release. It
never downloads or installs without a click, because a DAW restarting in the
middle of a session would lose work.

## 12. Piano roll notes live in patterns (phase 3)

Each pattern holds its drum steps and the synth's notes, like FL Studio. One
pattern clip on the timeline then carries the whole groove (beat and melody),
and recording over a looping pattern simply adds notes to it. Notes are stored
in ticks (960 per beat) with a length and velocity, so they don't depend on a
grid. Notes past the pattern end are cut off rather than spilling into the
next loop. Project files went to version 3; older projects open with no notes
and the key set to C minor.

The key and scale only highlight rows (and, if you turn on Snap to scale, move
new or dragged notes into key). They never change notes you already have.

Sequenced notes get their own synth voices, separate from keys you are holding,
so playing along with a pattern never cuts off either one.

## 13. Recording keys

A note is written when you let go of the key (or the sustain pedal), so its
length is known. Its start is where you heard the beat when you pressed it
(the engine's position already allows for output latency), quantized to the
piano roll grid. Pick Off for exact timing. Stopping while holding a key still
records that note. A new note on the same key and step replaces the old one,
so you can overdub a fix without clearing the loop.

## 14. MIDI clock out

Clock pulses are scheduled by the same lookahead scheduler as the audio, then
handed to Web MIDI with a timestamp, so they are as steady as the beat itself
(the tests check each gap is within 2 ms). They are sent early by the output
latency: the arpeggiator's notes come back into Veyra and pick up that same
latency, so they land on the beat you hear.

## 15. Your samples are stored in a library, not inside project files

Imported files are copied into Veyra's own storage (IndexedDB) and named by a
hash of their contents, so importing the same file twice keeps one copy and
projects keep working if the original file is moved. The alternative, putting
the audio inside the `.veyra` file, would make every save copy megabytes of
audio and make projects slow to open. For sharing projects between PCs, a
"collect samples" export can come later.

## 16. Latency

Web Audio in Chromium on Windows runs through WASAPI shared mode. By default
Veyra now asks for the smallest buffer (latency hint 0); Chromium then uses the
Windows 10/11 low-latency engine period when the driver supports it, instead of
the usual 10 ms. If that crackles on a slower PC, Standard switches back. ASIO
or WASAPI exclusive mode would go lower but need native code in the app, which
is a bigger step; it fits best with audio recording in phase 5.

## 17. Mixer layout (phase 4)

Each channel runs EQ, then pan, then the compressor, then the fader. Pan sits
before the compressor because Chromium's compressor always outputs stereo: a
mono drum would otherwise jump 3 dB louder when you switch the compressor on.
Reverb and delay are shared effects fed by post-fader sends, like a hardware
desk, so one reverb serves the whole song (cheaper, and it glues the mix).
The delay time is set in beats and follows the tempo.

## 18. Limiter without lookahead

The master limiter is a smooth shaping curve, not a lookahead compressor. A
lookahead limiter delays the music by a few milliseconds, which would put the
beat behind the metronome and make recorded notes land late. The curve leaves
anything below -2.5 dB untouched and rounds peaks off below -0.3 dB.

## 19. Export renders offline with the playback engine

Export uses the same engine as playback, in an OfflineAudioContext, so the file
matches what you hear and renders faster than real time. New notes stop at the
end of the song; the reverb and delay are allowed to ring out and then the
silent end is trimmed. 16-bit files are dithered; 24-bit is the default because
it is what you'd want for mixing or mastering elsewhere.

## 20. Autosave is a recovery copy, not a save

Autosave writes to Veyra's own folder, never over your project file, because
silently overwriting a file you didn't save is how work gets lost too. It is
cleared when you save, and when you choose "Quit without saving".

## 21. Many instrument channels, one drum channel (phase 4.5)

Notes are stored per channel in each pattern (`notes: { [channelId]: Note[] }`),
like FL Studio's channel rack, so one pattern can hold drums, chords and a bass
line. The drum machine stays one channel with 16 pads (it matches the MPK and
the step grid); a pad can also have piano roll notes under the key
`drums:<pad>`, which play the sample pitched (C4 = its own pitch), one voice at
a time like an 808. Project files are version 5; older files' synth notes move
to the synth channel when opened.

## 22. Built-in instruments are synthesised multisamples

Recorded pianos and guitars are large (tens to hundreds of MB) and need a
licence. Veyra instead synthesises one sample every 4 semitones when a channel
needs it (additive strings for the piano, FM for the electric piano,
Karplus-Strong plucked strings for guitars and bass, a tuned sine for 808s).
They are tested to be in tune, cost nothing to download, and are ours to use in
any song. They won't fool anyone as a concert grand; real sample packs can come
later (phase 7) through the same sampler.

## 23. Drag and drop draws its own card

The browser's built-in drag and drop can only show a still picture of the item.
Dragging out of Veyra's browser uses pointer events instead, with a card that
follows the mouse on a small damped spring so it tilts and settles. Files
dragged in from Windows Explorer still use normal drag and drop.

## 24. MP3 export uses LAME (lamejs)

MP3 needs an encoder, and Chromium has none built in. `@breezystack/lamejs`
is LAME compiled to JavaScript: no native code, works offline, loaded only when
you first export an MP3. It is LGPL-licensed, which is fine for Veyra as a
personal app; if Veyra were ever sold, it should be swapped or kept as a
separately loadable module.

## 25. A menu bar drawn by Veyra

The Windows menu bar can't match Veyra's dark design, so the native menu is
removed and Veyra draws File, Edit, View and Help itself. Every entry calls the
same action as its keyboard shortcut or button.

## 26. Insert effects per channel, built from Web Audio nodes (phase 4.6)

Each channel gets an ordered chain of insert effects between its EQ and its
pan/compressor, like the effect slots on a mixer insert. The two shared
effects (reverb and delay sends) stay as they were. Every effect is built from
standard Web Audio nodes (delays, filters, convolver, wave shaper, LFO
oscillators), so it works the same live and in exports with no extra code
or dependencies. Each effect has a dry and a wet path: off, or mix at 0,
passes the sound through untouched. The chain is only rebuilt when an effect
is added, removed or moved; turning a knob changes the running effect, so it
never clicks. Effect knobs are control targets (`fx:<channel>.<id>.<type>.<setting>`),
so they get undo and MIDI Learn like every other knob. Projects are format
version 6; older files open with no effects.

## 27. The Sound shaper: graphs on top of the existing settings

Jai asked for FL Studio's floating window where you drag a graph to shape a
sound. The Sound shaper edits the same values as the knobs (the synth's
ADSR, the mixer EQ), so the graph and the knobs always agree. New settings
it needed: decay and sustain for the built-in instruments, adjustable EQ
band frequencies and mid width, and for each drum sound an envelope (attack,
hold, decay), tuning and its own EQ. The drum EQ runs per hit, so boosting
the kick's low end doesn't touch the snare. The curves are drawn with the
same maths the engine uses (the EQ curve uses the Web Audio filter formulas;
the envelopes use the engine's time constants), so what you see is what you
hear.

## 28. Piano roll clipboard

Copied notes keep their positions relative to the first note and go to a
clipboard that outlives the window, so they can be pasted into another
channel or pattern. A paste lands straight after the copied group (repeat
pastes continue after the last one, and wrap to the start of the pattern),
and the pasted notes become the selection, so the group can be dragged where
it is wanted. Box select is Ctrl-drag (or the Select tool), because a plain
click on empty space adds a note.

## 29. Effects on a single drum sound (phase 4.7)

Jai wants an effect to change only the sound it is dropped on. Instrument
channels already worked that way. For drums, each pad can now hold its own
effects chain; when a pad has one, its hits go through it and then into the
drum channel's strip (and its effects, EQ and fader), like routing one drum
sound to its own mixer insert. Pads without effects cost nothing extra.

## 30. Updates: check often, never install by surprise

The app checks for a new version at start and every 3 hours, and only tells
you. Downloading and restarting stay your choice, because a restart in the
middle of a session would cut off your work. Before restarting it saves the
project if autosave is on and the project has a file; otherwise it asks.

## 31. Autosave to the project file

On by default in the desktop app: every 5 minutes, a project that has a file
is saved to it if it changed. A never-saved project only gets the recovery
copy, since saving it would need a file name. It can be turned off in the
File menu (for when you want to experiment without touching the file);
the recovery copy keeps running either way.

## 32. Right-click deletes; pasted clips go to the next bar

Jai's request: right-click menus on the channel rack and the timeline got in
the way, because copy, duplicate and paste are well known to people who use a
DAW. Right-click now deletes at once (FL Studio works the same way): a clip,
an instrument channel or a step. Drum sounds are fixed slots, so right-click on
one clears it from the current pattern instead. Undo covers all of it. The
things those menus also held moved to the Edit menu (rename with F2, duplicate,
make a clip unique, load or reset a drum sound). The instruments panel's pads
and the browser keep their menus.

A pasted or duplicated clip starts on the first bar line at or after the end of
the selected clip (or the copied one), on the same track. The paste becomes the
selection, so pressing Ctrl+V again keeps adding copies to the right. Before,
a paste went to the playhead, which was often in the middle of a bar.

## 33. The AI assistant

Jai approved the plan (one assistant that follows the focus, Anthropic with
their own key, notes left alone unless asked). Choices:

- **One chat, with a focus.** Mix problems often involve several sounds, so a
  chat per sound would miss them. The focus chip follows the selected sound or
  channel; "Whole song" widens it.
- **Only Veyra's own controls, as tools.** The model gets tools for EQ,
  envelopes, tuning, effects, mixer, instrument tone and song settings, and
  nothing for notes, steps, patterns or clips, so it can't change what is
  played. Every value is clamped to the same ranges as the knobs, and a wrong
  target comes back to the model as an error to correct instead of a change.
- **One undo step per reply.** Tool changes share a merge key with no time
  limit (`mergeAlways`), and the step is renamed "AI: ..." at the end. A Keep /
  Undo bar follows each reply that changed something.
- **The key stays in the main process.** It is encrypted with Electron
  safeStorage (Windows DPAPI) in the app's data folder; the window can store,
  replace or remove it but never read it. The window sends one request at a
  time over IPC and runs the tool loop itself (the tools change the project
  it holds); the main process adds the key and calls the API with the official
  SDK. A new key is checked with a free models lookup before it is saved.
- **Model and request.** Claude Opus 5.5 by default (Sonnet 5.5 and Haiku 5.5
  to choose from), medium effort, adaptive thinking (the model default),
  top-level prompt caching so earlier turns are cheap, and server-side
  fallback for a declined request on Opus and Sonnet. The conversation is
  append-only, replies are kept whole (thinking blocks included), and each
  user turn carries a fresh project summary. A turn stops after 12 model steps.
- **Desktop only.** The browser build has nowhere safe to keep a key, so it
  shows a note instead.

## 34. Samples straight on the timeline

Jai asked to drag an imported sample directly onto the song. Samples are a
second kind of clip (`audioClips`, project format 7) rather than a variant
of pattern clips, so none of the pattern code has to guess what a clip is.
A sample clip remembers the sample's length in seconds, so it can be drawn,
timed and exported even before the audio is loaded, and its length in ticks
follows the tempo (the audio is never stretched). Trimming only shortens it.
It plays once from its start; the engine also starts clips that are
part-way through when playback starts or jumps into them. For now they play
into the master; a proper audio track strip comes with phase 5 recording.
Copy, paste, duplicate, move, right-click delete and track mute work the same
as for pattern clips.

## 35. Removable drum rows, capped previews, motion, Veyra's own prompts

- **Drum sounds can leave the rack** (`DrumPad.hidden`, project format 8). The drum channel still has 16 sounds because the MPK has 16 pads, so "removing" one hides its row and clears its steps and notes in every pattern, like deleting an instrument channel. Hiding instead of deleting keeps the pad mapping stable and makes Ctrl+Z and "Add channel" simple. A hidden sound that a pattern still uses (a beat set, a recording) shows anyway, so nothing that plays is ever invisible. Older files hide sounds 9-16 that no pattern uses, which is exactly what the old rack showed, so they open looking the same; the "Show all 16" button went away.
- **Right-drag erases.** Erasing happens on pointer down, so the right button paints zeros the way the left paints steps. Painting skips cells that are already in the target state so a drag doesn't fight itself.
- **Previews stop at 5 s** (`PREVIEW_SECONDS`), with an 8 ms fade in and a 0.6 s fade out, but only when the sample is longer than that: drum hits keep their attack. Rack previews go through the drum sampler (so the sound's own envelope, tuning and EQ are heard) as a pitched one-voice note, which also means a new click cuts the last one. Stop silences previews. MPK pad hits and playback are untouched.
- **Motion is small and quick** (90-180 ms): steps, rack rows, toasts, dialogs, button presses in CSS; timeline clips in the canvas, which notices clips that appear or vanish between frames. More than 6 at once (opening a project, a big undo) doesn't animate. `prefers-reduced-motion` turns it off. The piano roll is drawn on demand rather than every frame, so its notes don't animate yet.
- **Veyra asks its own questions** (`ask()` in AskDialog). The main process no longer shows a Windows message box on close: it cancels the close and asks the page, which answers with `app:quit` (discard also deletes the recovery copy, as before). If the page has crashed, the window closes without asking so you're never stuck.

## 36. Gemini alongside Claude, the AI glow, menu and contrast fixes

- **Gemini over plain REST, no SDK** (few dependencies). The main process keeps a second encrypted key (`ai-key-gemini.bin`) and translates: the window's chat stays in Claude's message format, Gemini requests are built from it (`functionDeclarations` with the same JSON schemas, `functionResponse` parts for tool results), and Gemini's reply comes back shaped like a Claude message so the tool loop, undo step and Keep/Undo bar are shared. Gemini's own reply content is kept as `raw` and sent back unchanged, because Gemini's thought signatures must round-trip. Switching between a Claude and a Gemini model starts the model's memory afresh (the chat on screen stays), so neither gets the other's internals. Models are the `gemini-flash-latest` and `gemini-pro-latest` aliases so they follow Google's current versions. Veyra shows no cost estimate for Gemini rather than guess prices; light use fits the free tier.
- **The glow** is a fixed, click-through overlay: a conic gradient masked to a thin ring around the window, plus a blurred copy for the soft light, turning (CSS `@property` angle) and breathing while `busy`. It fades in and out over 0.45 s. Reduce motion stops the movement.
- **Contrast**: `color-scheme: dark` plus dark `<option>` colours fix the white dropdown lists Windows drew with light text on them. `--text-3` went from #6c6c7c (3.0-3.7:1) to #8b8b9b (4.6-5.7:1 on every panel). The menu's shortcut labels had picked up the piano keyboard's `.keys` style (64 px tall); scoped that.

## 37. Command bar, hover tips, recent files, Gemini busy handling

- **Gemini 503 "high demand"** is Google's servers shedding load, common on the free tier. Veyra retries the same model three times with growing, jittered waits (about 10 s in all), then moves to the next lighter model (Pro, then Flash, then Flash Lite), and the chat says which model answered. Only server errors (5xx) are retried; a 429 is the key's own quota, and retrying would only use it up.
- **Hover tips** take over each control's `title` the first time the pointer rests on it (moving it to `data-tip`, keeping an accessible name), so every existing title gets the new look without touching components. A shortcut written as "(F8)" or "(Ctrl+K)" becomes a key cap.
- **Open recent** keeps up to 8 paths in the app's data folder. The window can only ask to reopen a path on that list, never an arbitrary file.
- **Copy in the AI chat**: the app's global Ctrl+C (copy clip) now steps aside when text is selected or the focus is in the chat. Electron has no right-click menu of its own, so the main process shows Cut / Copy / Paste / Select all for editable fields and selected text only.

## 38. AI response time

- **Where the wait went**: Gemini 3.x and Claude Opus think before answering by default (Gemini's newer models at a high level), every change took at least two round trips (tools, then a reply to confirm them), and a busy Gemini could take up to 120 s per attempt before falling back.
- **Fast replies** (default on): Gemini `thinkingConfig.thinkingLevel: LOW` (MEDIUM when off), Claude `effort: low` (medium when off). A model that rejects a thinking level is asked again without one.
- **One round trip** when possible: the prompt asks for all tool calls plus the short answer in one reply. If the reply has text and every tool worked, the loop stops there; the tool results stay at the end of the conversation and the next question is appended to that same user turn, so the history stays valid for both providers.
- **Quick fixes instead of a local model**: a local language model would be gigabytes and slow on a CPU. Instead, nine common moves are fixed rules (src/ai/quick.ts) built on the same tools, relative to current settings so they stack. Typed text goes to them only when it is just that request plus filler words and the focused sound's name; anything else goes to the AI, so nothing is guessed.
- **Timeouts**: Gemini 40 s per request (then the next lighter model), Claude 60 s with one retry. Busy waits are shorter (1 s, 2.5 s).

## 39. AI music writing (phase A3)

- **Notes only when asked**: Jai's rule from the AI plan. The writing tools are always offered, and the instructions say to use them only for requests for music; sound and mix requests never change notes or steps. Everything is still one undo step with Keep / Undo.
- **Tool shapes chosen for one reply**: drum rows as a character string (the same X/x/o/- as the built-in beat sets, repeated to fill), notes in beats with note names ("C4"), and a new channel can be named as the write_notes target in the same reply, so a whole beat plus a part lands in one round trip.
- **New pattern by default** when the current one has the user's work, so nothing of theirs is overwritten.
- **Context**: the project summary now includes the current pattern's drum rows and notes (up to 96 notes per part) and the play mode, so the AI can build on what is there and tell the user how to hear it in Song mode.
- **Channel creation** moved to a pure helper (src/project/newChannel.ts) shared by the UI and the AI tools.

## 40. AI stage 1: streaming and Auto

- **Streaming**: the main process streams (Claude `beta.messages.stream`, Gemini `streamGenerateContent?alt=sse`) and passes text pieces to the window on `ai:delta`; the final message is assembled exactly as a plain reply was, so the tool loop and Gemini's thought signatures are unchanged. Streamed Gemini text pieces of the same kind are joined into one part, keeping any signature.
- **Retries only before any text arrives**: once part of a reply is on screen, a retry would repeat it, so a later failure is reported instead. A stall of 40 s with no data counts as a timeout and falls back to the lighter Gemini model.
- **Auto models** are resolved in the window per question by a keyword test for music writing (beat, melody, chords, pattern, write...). The stored model key moved to `veyra.aiModel.v2` so everyone starts on Auto once; any model can still be picked.
- **Quick fix amounts**: "a bit", "slightly", "a little" halve the move; "a lot", "much", "way", "very" double it. The buttons always do one normal step.

## 41. AI stage 2: better music writing

- **Selection without ids in the prompt**: the piano roll publishes its selected note ids to the writing tools (setWritingContext); the summary shows those notes under selected_notes_by_target, and edit_notes takes which: selected / all / range. The model never has to copy note ids.
- **Variations** are a copy of the pattern (set_pattern duplicate) the AI then changes, so the original stays. **Fills** use set_drum_steps from_step, which writes only those steps.
- **Humanise** varies velocity on steps and notes, and timing on notes only, because drum steps are grid positions with no offset.
- **Drum sounds** offered to the AI are the loaded kits' sounds (not imported samples); the tool is left out when no kit is loaded. It prefers empty or hidden rows.
- **Preview** is the existing Keep / Undo bar: changes are already audible before keeping, so no separate preview mode was added.

## 42. AI stage 3: arranging

- **Bars and tracks count from 1** in everything the AI sees and sends, matching the ruler and track names; ticks stay internal.
- **Sections are a new project field** (format 9, `markers: {start, name}[]`), drawn on the ruler. Older files open with none.
- **Drops and breakdowns are pattern copies without some parts** (set_pattern duplicate + clear_parts), not per-range channel mutes, because a clip plays a whole pattern and track mutes last the whole song. This matches how clips already work, so the user can see and edit each section's pattern.
- **Placing over a clip on the same track** trims the earlier clip or replaces one that starts inside, so two clips never play on top of each other on one track. Without a track number the first free track is used.
- **clear_timeline never removes samples** placed on the timeline; those are the user's recordings and imports.


## 43. AI stage 4: hearing the mix

- **Measure locally, send numbers.** The mix is rendered offline with the same engine as export and measured in the renderer (src/engine/analysis/meter.ts, plain math, unit tested). Only the measurements go to the model. Sending audio to a model was ruled out in the roadmap (privacy, cost, and today's models judge mixes poorly from audio).
- **Loudness follows ITU-R BS.1770 / EBU R128** (K-weighting with libebur128's coefficient formula, 400 ms blocks, absolute and relative gates), so the LUFS figure matches what streaming services and other meters report. True peak is estimated at 4x around the loudest samples only, to stay fast on long songs.
- **Clashes come from parts rendered alone**, not from guessing: each audible channel, drum sound and the timeline samples are rendered solo over the busiest 8 bars (22.05 kHz is enough for bands up to 3 kHz+), split into four bands in 50 ms frames, and a pair clashes when both carry a real share of their energy in a band, are within 9 dB there, and at least half of the quieter one's energy sits under the other at the same moments. Up to 12 parts, so a check stays a few seconds.
- **Findings are conservative.** Flags fire only for clear problems (very quiet or very loud, peaks over -1 dBTP, little crest, out-of-phase or wide lows, extreme band shares). Band shares are given as numbers for the model to judge, because there is no single correct balance across styles.
- **A reply that asks to listen always continues.** The early finish from stage 1 would otherwise end the reply before the model saw the numbers.
- **Master level and limiter became AI controls** (set_mixer target "master"), since loudness findings often need them.

## 44. AI stage 5: designing sounds, on today's synth

- **Built on the current synth now, synth designer later** (Jai's choice, 22 Dec). The preset store and the AI patch tool are what the designer needs anyway; when it lands, design_synth gains its new controls.
- **User presets live on the PC, not in projects** (localStorage `veyra.myPresets.v1`), so every project can use them. Saving with an existing name updates that preset. Everything read back is range-checked, like project files.
- **One call per sound.** design_synth sets every synth setting (and optionally the chain) in one tool call, matching the "one round trip" speed rule, and save_preset runs only when the user asks to save.
- **Saving is outside undo.** Undo takes back the sound change on the channel; a saved preset stays in My presets until removed (right-click in the browser).

## 45. Channel rack and piano roll changes (22 Dec)

- **Right-click on a drum row opens a small menu** again (Jai changed their mind from instant delete): Fill first beat of every bar / every beat / every 8th, Clear this row, Remove from rack. Fills add hits and keep existing ones. Right-click on steps still erases instantly.
- **Dropping a sound on an instrument row swaps it**, keeping the channel id (so its notes), mixer and effects. The name follows the new sound unless the user had renamed the channel.
- **Typing keys use physical key positions** (KeyboardEvent.code), FL-style: Z row plus S D G H J for one octave, Q row plus numbers for the next, - and = shift the octave. They only work while the piano roll has focus, where they take priority over the single-letter shortcuts (L, M, R).
- **Indian instruments are synthesised for now** under stable ids (sitar, bansuri, tabla-*, ghungroo) so recorded CC0/CC-BY versions can replace them later without breaking projects.

## 46. Recorded instruments and drums (22 Dec)

- **Real recordings replace the synthesised piano, electric piano, guitars and bass under the same ids**, so existing songs get them without changes. The synthesised versions stay in tonal.ts and play only if the files cannot be read. 808s stay synthesised: that is what an 808 is. The sitar and bansuri stay synthesised too, because no openly licensed recordings of them were found.
- **Only CC0 and CC BY sources.** GPL and share-alike libraries were left out. Credits are in docs/CREDITS.md and Help > About.
- **Shipped inside the app** (about 38 MB of Ogg Vorbis), so everything works offline. Instruments load when a channel uses them or you preview them, and leave memory 45 seconds after nothing does.
- **Up to three playing strengths per note**, picked by velocity, with a sample every 2 to 4 semitones for most instruments. Bowed and blown instruments have a loop baked in, so held notes last. The basses were recorded over one octave only; notes far above that are stretched.
- **Pitch was measured, not assumed.** Some libraries name octaves differently and some old instruments are 10 to 50 cents out; the build script measures each sample and stores the correction.
- **Drum recordings are mono.** All drums share one mixer channel, and Web Audio's panner plays a stereo source 3 dB louder than a mono one at centre, so one stereo drum sound raised every other drum by 3 dB while it rang. The same still happens with your own stereo samples on a pad (listed in STATUS under Recorded sounds).
- **Stand-ins** (`replaces` in kit.json) swap the audio of an older sound but keep its id and name: toms, crash, ride, conga, bongo, shaker, tambourine, cowbell, claves, woodblock and tabla. They are matched to the old sound's level.

## 47. Phase 5: recording (22 Dec)

- **Windows audio, no ASIO.** Jai chose to keep the low-latency Windows audio Veyra already uses. ASIO would need native code in the app and a rebuild per Electron version, for a USB mic that gains little from it.
- **Arm a track, press R.** With a track armed, R records the microphone; with none, R records notes and pads as before. Arming makes the track's own audio channel if it has none, named after the track.
- **Takes go through the sample library.** Each take is a 24-bit mono WAV stored like an imported sample (same id scheme, kept when the project moves on this PC), so takes can also be dragged anywhere. Recordings may be up to 500 MB; imported files keep the 50 MB limit.
- **Lining takes up.** Capture runs in an AudioWorklet that stamps each block with its audio-clock frame. A sample captured at time t belongs to the music scheduled at t minus output latency, input latency (as the browser reports it, often 0) and a manual offset. Audio before the record point (the count-in) is cut off before saving. Recording ignores the loop so the take is one clip.
- **Processing off.** Echo cancellation, noise suppression and automatic gain are switched off so the mic isn't coloured. Monitoring goes through the armed track's channel, effects included, and is off by default (feedback through speakers).
- **Track audio channels (format 10).** `AudioChannel` is a third channel kind with no instrument; `TrackSettings.channel` points at it. Older files have none and play samples straight to the master as before.
- **Pan law changed.** Channels now pan with a splitter-based balance at -3 dB per side (the master at unity), replacing StereoPannerNode, which played stereo sources 3 dB louder than mono ones at centre. Mono sources sound the same as before; stereo sources on a channel are 3 dB quieter at centre, which removes the jump described in 46.
- **Trim and fades** are stored on the clip (`trim`, `fadeIn`, `fadeOut` in seconds) and set from the Audio tab; trimming the start keeps the rest of the sample where it was on the timeline.

## 48. AI stage 6: help with recorded vocals (22 Dec)

- **Measure, then build.** The AI first calls `analyze_vocal` (read-only, measured on the PC from the take buffers, no render), then `vocal_chain` with the suggested numbers. Like `analyze_mix`, a reply that measured always continues to a second round trip.
- **Styles, not free-for-all.** `vocal_chain` applies a tested recipe per style (high-pass as the first effect, EQ, compressor, style effects) and takes only a few overrides (high-pass, threshold, compression amount, mud cut, reverb, de-ess). That keeps results predictable and one undo step.
- **Compressor threshold from the take.** Threshold = loud-phrase level (90th percentile of 50 ms frames) minus 3, 7 or 11 dB for light, medium or heavy, with ratios 2, 3.5 and 6.
- **Rumble is judged on its own.** Level, voicing and noise floor ignore the band under 80 Hz, so steady low hum doesn't look like loud singing.
- **No dynamic de-esser yet.** Web Audio's compressor can't be keyed from the s band and has a fixed look-ahead delay, so a split-band de-esser would comb-filter. De-ess is a gentle high-shelf cut at 6.5 kHz instead, and the AI says so.
- **Which recording.** The Vocal chain button works on the armed track's channel, else the selected sample's track, else the first audio channel with recordings.

## 49. AI stage 7: learning your taste (22 Dec)

- **Simple, visible notes, not a hidden model.** Taste is a list on this PC (localStorage `veyra.aiTaste.v1`): the request and change labels of the last 40 replies with kept or undone, plus up to 30 preferences in the user's words. The user sees exactly what is sent and can delete any line.
- **What counts.** Keep or Undo on the bar; Ctrl+Z right after a reply counts as undone; any other edit counts as kept. Quick fixes aren't recorded (they are rules, not the AI's choices).
- **What is sent.** Each request carries a `<taste>` block with the notes and the last 12 outcomes, so cost stays small. The system prompt tells the model to lean toward what was kept and away from what was undone, unless asked otherwise.
- **Preferences from chat.** `remember_preference` saves a lasting preference when the user states one; it is not an undoable project change, so it is applied outside the undo step.

## 50. AI stage 8: coach mode (22 Dec)

- **Lessons ride along with the answer.** With coach mode on, each request asks the model to finish with a "Coach notes:" list (at most 4 lines, each naming the idea). Veyra splits those lines off and shows them in a Why box under the changes; the answer itself stays short. No extra round trip.
- **Quick fixes teach offline.** Each quick fix has a fixed lesson written in coach.ts, so coach mode works without a key or internet.
- **The instruction goes in the request, not the system prompt**, so turning coach mode on or off doesn't change the cached system prompt.
- **The key button is now just a key icon** (with a tooltip), as Jai asked in PR 21's list, to make room for Coach and Taste in the window's title bar.

## 51. Gemini free-tier limits (22 Dec)

- **Read the 429, don't guess.** Google's 429 lists the quota that ran out (an id containing PerDay or PerMinute) and a retry delay. Veyra uses those instead of always saying "wait a minute", which was wrong once the daily limit was used.
- **Per minute:** wait the given delay once (capped at 30 s, default 15 s) on the same model, then fall back to the lighter model. **Per day:** remember the model as used up until the next midnight Pacific (when Google resets daily limits) and go straight to the lighter model without spending a request. Each model has its own allowance.
- **Auto uses Flash only for writing music.** Google no longer publishes fixed free-tier numbers (AI Studio shows each project's), and reports put Flash at a small daily allowance with Flash Lite larger. Mix checks, vocals and sound design work from Veyra's measurements and do well on Flash Lite. Pro is treated as not free: picked by hand, a daily 429 falls back to Flash.
- **Requests per reply:** a simple change is 1 request (the reply explains and changes at once); Check mix, Vocal chain and anything that measures first is 2, sometimes 3.

## 52. Mute, solo and frozen names in the channel rack (22 Dec)

- **Drum sounds mute and solo like channels.** To the user each rack row is a channel, so `DrumPad` has optional `mute` and `solo`, and `src/project/audible.ts` is the one place that decides what is heard (engine, rack and mix check all use it). Both fields are optional, so the project format stays at 10.
- **A gain per drum sound, after its effects**, does the muting. It works at once on sounds already ringing, and a silent hat no longer chokes an audible one.
- **One toggle, not two buttons.** It reads Mute all only when nothing is muted or soloed; otherwise Play all, which clears both. Recordings on the timeline aren't rack rows, so Mute all leaves them alone.
- **Solo means only that.** Soloing unmutes the row, and timeline samples without a channel (straight to the master) go quiet during a solo too.
- **The rows are their own scroll area**, with the left part of each row sticky, so both the names and the pattern controls stay visible.

## 53. ChatGPT models with an OpenAI key (28 Dec)

- **Responses API over plain REST, no SDK**, like Gemini. `electron/openai.ts` translates the window's Claude-format chat both ways and doesn't touch Electron, so its tests run without the app. The key is kept in `ai-key-openai.bin`.
- **Thinking goes back only to the model that wrote it.** A reply's own items (encrypted thinking included) are sent back unchanged on the next request. ChatGPT Auto switches between Luna and Sol, so the other model's turns are rebuilt from their text and tool calls.
- **`store: false`.** OpenAI otherwise keeps replies for at least 30 days.
- **Tools are not strict.** OpenAI's strict mode needs every setting on every call; Veyra's tools have optional ones and check their own input.
- **Errors.** Busy and per-minute limits are retried twice, waiting as long as OpenAI asks (up to 30 s). An empty balance or a spending limit is reported at once, because waiting won't fix it. There is no automatic switch to another ChatGPT model.
- **A new key becomes the one in use.** Saving a key switches to that company's Auto choice; before, the old model stayed selected and the new key seemed to do nothing.
- **Key, not sign-in.** OpenAI also lets some apps use a person's ChatGPT Plus or Pro plan through Sign in with ChatGPT (a preview). Jai asked for a key, and the key works without that preview's limits.

## 54. All rights reserved for now (28 Dec)

- **`LICENSE` keeps Veyra's own code closed to reuse.** It can be opened up later, but an open licence can't really be taken back from people who already have a copy.
- **`"license": "UNLICENSED"` in package.json** is npm's way of saying no reuse rights are granted (not the same as "Unlicense", which gives everything away).
- **Third-party parts are left out of the claim:** the recorded sounds (CC0 and CC BY), lamejs (LGPL-3.0) and the other packages keep their own licences.

## 55. Pause, and keys that light up in the piano roll (28 Dec)

- **Pause keeps the playhead.** The button and Space were labelled Play / pause but went back to where playback started, the same as Stop. With a pause icon showing, they now pause in place and play carries on from there. Stop still returns to where playback started, and pressed again (or while paused) goes to the start.
- **Ending a microphone take with Space still returns** to where the take started, ready to listen back.
- **Held notes come from the engine's own list**, so typing keys, the MPK and on-screen keys all light up the same way. Notes the pattern plays don't, so you can tell what you are playing. Typing a note outside the visible rows scrolls just far enough to show it.

## 56. Violet, the first full synth (28 Dec)

- **PoiZone's idea, Veyra's own design.** Jai asked for a first proper synth with knobs that can be adjusted live, naming PoiZone and Sytrus. Violet follows PoiZone's approach (subtractive, everything on one page) with its own name, look and sounds. Sytrus-style FM with many operators would be a separate step.
- **It runs in an AudioWorklet, not native nodes.** The simple synth's envelopes are scheduled when a note starts, so turning Attack or Decay can't affect a note that is sounding. Violet works out everything again every 16 samples, so every knob acts mid-note, and osc sync, FM and drive are possible. Knob moves are smoothed over 8 ms so they don't click.
- **The core is a plain function** (`violet/core.ts`) that is sent to the audio thread as text, like the recorder's worklet. It must not use anything outside its own body; a unit test runs it from its text to catch that. The same function runs in the unit tests with no browser.
- **Clean high notes:** jumps in the waves are rounded off (polyBLEP), including where sync restarts osc B. FM and drive can still alias at extreme settings.
- **Exports wait for the audio thread** (`engine.flush()`) before rendering, because notes travel to it as messages.
- **One table** (`project/violet.ts`) holds every setting's range, default and wording, for the window, MIDI, files, presets and the AI.
- **The simple synth stays,** so existing songs and presets sound the same.
- **MPK knobs follow the selected synth.** With a Violet channel selected K1 to K8 become its page; on any other channel they do what they did. Mappings made with MIDI Learn always win.
