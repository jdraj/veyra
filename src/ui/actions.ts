import { fillSteps } from '../project/fill';
import { allNotes, audioClipTicks, clipLength, type AudioClip, type Clip, createPattern, currentPattern, newId, padNoteKey, patternTicks, STEP_TICKS, STARTER_PAD_ORDER, type DrumChannel, type Note, type Pattern, type Project } from '../project/model';
import { STEP_CHARS, type BeatSet } from '../packs/types';
import { duplicatePad } from '../project/duplicate';
import { quantizeNotes, quantizeRecorded } from '../project/recording';
import { snapPitchToScale } from '../project/scales';
import { secondsPerTick, ticksPerBar } from '../engine/transport/timing';
import { addFxPreset } from './shaping';
import { activeKey, addEngineListener, engine, history, kit, noteListeners, padHitListeners, session, setSession, toast, update } from './state';
import { audioInputState, startAudioRecording, stopAudioRecording } from './audioRecording';
import { AUDIO_ACCEPT, importFiles, removeSample } from './library';
import { openMenu } from './components/ContextMenu';
import { useDropTarget } from './components/drag';
import { ask } from './components/AskDialog';
import { useState } from 'react';

/** Every edit the channel rack, browser and timeline can make, as undoable actions. */

const pat = (p: Project, id = p.currentPatternId) => p.patterns.find((x) => x.id === id);

export function selectPattern(id: string): void {
  update('Select pattern', (p) => { p.currentPatternId = id; }, { skipHistory: true });
}

function nextName(p: Project, base = 'Pattern'): string {
  let n = p.patterns.length + 1;
  while (p.patterns.some((x) => x.name === `${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function newPattern(): void {
  update('New pattern', (p) => {
    const np = createPattern(nextName(p), currentPattern(p)?.steps ?? 16);
    p.patterns.push(np);
    p.currentPatternId = np.id;
  });
}

export function duplicatePattern(): void {
  update('Duplicate pattern', (p) => {
    const src = currentPattern(p);
    const np = { ...structuredClone(src), id: newId('pat'), name: `${src.name} copy` };
    p.patterns.splice(p.patterns.indexOf(src) + 1, 0, np);
    p.currentPatternId = np.id;
  });
}

export function renamePattern(id: string, name: string): void {
  const n = name.trim().slice(0, 60);
  if (!n) return;
  update('Rename pattern', (p) => { const x = pat(p, id); if (x) x.name = n; });
}

export function deletePattern(id: string): void {
  if (history.get().patterns.length <= 1) {
    toast('A project needs at least one pattern. Use Clear to empty it instead.');
    return;
  }
  update('Delete pattern', (p) => {
    const i = p.patterns.findIndex((x) => x.id === id);
    if (i < 0) return;
    p.patterns.splice(i, 1);
    p.clips = p.clips.filter((c) => c.patternId !== id);
    if (p.currentPatternId === id) p.currentPatternId = p.patterns[Math.max(0, i - 1)].id;
  });
}

export function setPatternLength(steps: number): void {
  update('Change pattern length', (p) => {
    const x = currentPattern(p);
    x.rows = x.rows.map((row) => Array.from({ length: steps }, (_, i) => row[i] ?? 0));
    x.steps = steps;
  });
}

export function clearPattern(): void {
  update('Clear drum steps', (p) => {
    const x = currentPattern(p);
    x.rows = x.rows.map((row) => row.map(() => 0));
  });
}

// ---------- piano roll ----------

/** Keep a pitch in the song's scale when "snap to scale" is on. */
export function fitPitch(p: Project, pitch: number): number {
  const v = p.key.snapToScale ? snapPitchToScale(pitch, p.key.root, p.key.scale) : pitch;
  return Math.max(0, Math.min(127, v));
}

export function addNote(note: Omit<Note, 'id'>, mergeKey?: string): string {
  const id = newId('note');
  update('Add note', (p) => {
    const x = currentPattern(p);
    const len = patternTicks(x);
    if (note.start < 0 || note.start >= len) return;
    const key = activeKey(p);
    (x.notes[key] ??= []).push({ ...note, id, pitch: fitPitch(p, note.pitch), length: Math.max(1, Math.min(note.length, len - note.start)) });
  }, { mergeKey });
  return id;
}

/**
 * Add several notes to the active channel as one undo step (pasting).
 * Notes that would start outside the pattern are skipped. Returns the new ids.
 */
export function addNotes(notes: Omit<Note, 'id'>[], label = 'Paste notes'): string[] {
  const ids: string[] = [];
  update(label, (p) => {
    const x = currentPattern(p);
    const len = patternTicks(x);
    const key = activeKey(p);
    for (const note of notes) {
      if (note.start < 0 || note.start >= len) continue;
      const id = newId('note');
      ids.push(id);
      (x.notes[key] ??= []).push({ ...note, id, pitch: Math.max(0, Math.min(127, note.pitch)), length: Math.max(1, Math.min(note.length, len - note.start)) });
    }
  });
  return ids;
}

/** Change several notes at once (moving or resizing a selection) as one undo step. */
export function patchNotes(patches: { id: string; start?: number; pitch?: number; length?: number; velocity?: number }[], label: string, mergeKey?: string): void {
  update(label, (p) => {
    const x = currentPattern(p);
    const len = patternTicks(x);
    for (const pt of patches) {
      const n = allNotes(x).find((y) => y.id === pt.id);
      if (!n) continue;
      if (pt.pitch !== undefined) n.pitch = fitPitch(p, pt.pitch);
      if (pt.start !== undefined) n.start = Math.max(0, Math.min(len - 1, Math.round(pt.start)));
      if (pt.length !== undefined) n.length = Math.round(pt.length);
      if (pt.velocity !== undefined) n.velocity = Math.max(1, Math.min(127, Math.round(pt.velocity)));
      n.length = Math.max(1, Math.min(n.length, len - n.start));
    }
  }, { mergeKey });
}

export function deleteNotes(ids: string[]): void {
  if (!ids.length) return;
  update(ids.length > 1 ? 'Delete notes' : 'Delete note', (p) => {
    const x = currentPattern(p);
    for (const k in x.notes) x.notes[k] = x.notes[k].filter((n) => !ids.includes(n.id));
    pruneNotes(x);
  });
}

/** Drop empty note lists so saved files stay tidy. */
function pruneNotes(x: Pattern): void {
  for (const k in x.notes) if (!x.notes[k].length) delete x.notes[k];
}

export function clearNotes(): void {
  update('Clear notes', (p) => {
    const x = currentPattern(p);
    delete x.notes[activeKey(p)];
  });
}

export function quantizePatternNotes(): void {
  if (session.noteGrid <= 0) {
    toast('Pick a grid size first; quantize snaps notes to it.');
    return;
  }
  update('Quantize notes', (p) => {
    const x = currentPattern(p);
    const key = activeKey(p);
    if (x.notes[key]) x.notes[key] = quantizeNotes(x.notes[key], patternTicks(x), session.noteGrid);
  });
}

export function setKey(patch: Partial<Project['key']>): void {
  update('Change key', (p) => { Object.assign(p.key, patch); });
}

export function setStep(pad: number, step: number, velocity: number, mergeKey?: string): void {
  update(velocity > 0 ? 'Add step' : 'Remove step', (p) => {
    const x = currentPattern(p);
    if (x.rows[pad] && step < x.steps) x.rows[pad][step] = Math.max(0, Math.min(127, Math.round(velocity)));
  }, { mergeKey });
}

/** Which pad holds a sound in the current kit; falls back to the starter layout. */
function padFor(p: Project, soundId: string): number {
  const drums = p.channels.find((c): c is DrumChannel => c.kind === 'drums');
  const i = drums?.pads.findIndex((pd) => pd.soundId === soundId) ?? -1;
  return i >= 0 ? i : STARTER_PAD_ORDER.indexOf(soundId);
}

/** Add a beat set as a new pattern and select it. */
export function addBeatSet(beat: BeatSet): void {
  update(`Add beat ${beat.name}`, (p) => {
    const np = createPattern(beat.name, beat.steps);
    np.swing = beat.swing;
    for (const [soundId, line] of Object.entries(beat.rows)) {
      const pad = padFor(p, soundId);
      if (pad < 0) continue;
      for (let s = 0; s < beat.steps; s++) np.rows[pad][s] = STEP_CHARS[line[s]] ?? 0;
    }
    p.patterns.push(np);
    p.currentPatternId = np.id;
  });
  toast(`Added "${beat.name}" as a new pattern. It was made at ${beat.tempo} BPM.`);
}

// ---------- recording ----------

/** While recording in pattern mode, a pad hit lands on the nearest step of the current pattern. */
export function recordPadHit(pad: number, velocity: number): void {
  if (!session.recording || !engine?.isPlaying || engine.playMode !== 'pattern') return;
  const p = history.get();
  const x = currentPattern(p);
  const len = patternTicks(x);
  const step = Math.round((engine.position % len) / STEP_TICKS) % x.steps;
  setStep(pad, step, Math.max(1, velocity * 127), `record-${recordTake}`);
}

/** Keys being held while recording: where they went down and when. */
const held = new Map<number, { start: number; at: number; velocity: number; patternId: string; key: string }>();

function recording(): boolean {
  return session.recording && !!engine?.isPlaying && engine.playMode === 'pattern';
}

/** While recording, a played key becomes a piano roll note when it is released. */
export function recordNote(note: number, velocity: number, on: boolean): void {
  if (on) {
    if (!recording()) return;
    const p = history.get();
    const x = currentPattern(p);
    held.set(note, { start: engine!.position % patternTicks(x), at: engine!.ctx.currentTime, velocity, patternId: x.id, key: activeKey(p) });
    return;
  }
  finishNote(note);
}

function finishNote(note: number): void {
  const h = held.get(note);
  if (!h || !engine) return;
  held.delete(note);
  const p = history.get();
  const x = p.patterns.find((y) => y.id === h.patternId);
  if (!x) return;
  const len = patternTicks(x);
  const heldTicks = (engine.ctx.currentTime - h.at) / secondsPerTick(p.tempo);
  const q = quantizeRecorded(h.start, heldTicks, len, session.noteGrid);
  update('Record notes', (d) => {
    const y = d.patterns.find((z) => z.id === h.patternId);
    if (!y) return;
    // Overdub: a new note on the same key and start replaces the old one.
    const list = (y.notes[h.key] ?? []).filter((n) => !(n.pitch === note && n.start === q.start));
    y.notes[h.key] = list;
    list.push({ id: newId('note'), pitch: note, start: q.start, length: Math.min(q.length, len - q.start), velocity: Math.max(1, Math.round(h.velocity * 127)) });
  }, { mergeKey: `record-${recordTake}` });
}

function finishAllNotes(): void {
  for (const n of [...held.keys()]) finishNote(n);
}

let recordTake = 0;
export function setRecording(on: boolean): void {
  // With a track armed, R records the microphone onto it.
  if (session.armedTrack !== null || audioInputState().phase !== 'idle') {
    if (on) void startAudioRecording(); else void stopAudioRecording();
    return;
  }
  if (on) {
    recordTake++;
    if (engine?.playMode !== 'pattern') setPlayMode('pattern');
  } else finishAllNotes();
  setSession({ recording: on });
}

export function setPlayMode(mode: 'pattern' | 'song'): void {
  engine?.setPlayMode(mode);
  setSession({ playMode: mode });
}

// ---------- song clips ----------

export function placeClip(lane: number, start: number): void {
  update('Place pattern', (p) => {
    p.clips.push({ id: newId('clip'), patternId: p.currentPatternId, lane, start });
  });
}

export function moveClip(id: string, lane: number, start: number, mergeKey: string): void {
  update('Move clip', (p) => {
    const c = p.clips.find((x) => x.id === id) ?? p.audioClips.find((x) => x.id === id);
    if (c) { c.lane = lane; c.start = Math.max(0, start); }
  }, { mergeKey });
}

export function deleteClip(id: string): void {
  update('Delete clip', (p) => {
    p.clips = p.clips.filter((c) => c.id !== id);
    p.audioClips = p.audioClips.filter((c) => c.id !== id);
  });
  if (session.selectedClip === id) setSession({ selectedClip: null });
}

/** Make a clip longer (its pattern repeats) or shorter (it is cut off). A sample can only be trimmed. */
export function resizeClip(id: string, length: number, mergeKey: string): void {
  update('Resize clip', (p) => {
    const c = p.clips.find((x) => x.id === id);
    if (c) { c.length = Math.max(STEP_TICKS, Math.round(length)); return; }
    const a = p.audioClips.find((x) => x.id === id);
    if (!a) return;
    const full = audioClipTicks({ ...a, length: undefined }, p.tempo);
    const len = Math.max(STEP_TICKS / 2, Math.round(length));
    if (len >= full) delete a.length; else a.length = len;
  }, { mergeKey });
}

/** Where a clip ends, pattern or sample. */
export function clipEnd(p: Project, id: string): number | null {
  const c = p.clips.find((x) => x.id === id);
  if (c) {
    const pat = p.patterns.find((x) => x.id === c.patternId);
    return c.start + (pat ? clipLength(c, pat) : 0);
  }
  const a = p.audioClips.find((x) => x.id === id);
  return a ? a.start + audioClipTicks(a, p.tempo) : null;
}

/** The first bar line at or after a tick: where a copy of a clip goes. */
function barAt(p: Project, end: number): number {
  const bar = ticksPerBar(p.timeSignature);
  return Math.ceil(end / bar) * bar;
}

type AnyClip = { kind: 'pattern'; clip: Clip } | { kind: 'audio'; clip: AudioClip };

function findAny(p: Project, id: string | null): AnyClip | null {
  if (!id) return null;
  const c = p.clips.find((x) => x.id === id);
  if (c) return { kind: 'pattern', clip: c };
  const a = p.audioClips.find((x) => x.id === id);
  return a ? { kind: 'audio', clip: a } : null;
}

/** Add a copy of a clip at `start` on `lane`; returns the new id. */
function addCopy(src: AnyClip, lane: number, start: number, label: string): string {
  const id = newId('clip');
  update(label, (d) => {
    if (src.kind === 'pattern') d.clips.push({ ...src.clip, id, lane, start });
    else d.audioClips.push({ ...src.clip, id, lane, start });
  });
  setSession({ selectedClip: id });
  return id;
}

/** Put a copy of a clip on the same track, starting at the next bar after it. */
export function duplicateClip(id: string): void {
  const p = history.get();
  const src = findAny(p, id);
  if (!src) return;
  addCopy(src, src.clip.lane, barAt(p, clipEnd(p, id) ?? src.clip.start), 'Duplicate clip');
}

let clipboard: AnyClip | null = null;

export function copyClip(id: string): void {
  const src = findAny(history.get(), id);
  if (!src) return;
  clipboard = structuredClone(src);
  toast('Clip copied. Ctrl+V pastes it at the next bar to its right.');
}

/**
 * Paste the copied clip at the start of the next bar to the right of the
 * selected clip (or of the copied one). The pasted clip becomes the selection,
 * so pressing Ctrl+V again lays copies end to end.
 */
export function pasteClip(): void {
  if (!clipboard) return;
  const p = history.get();
  const cb = clipboard;
  if (cb.kind === 'pattern' && !p.patterns.some((x) => x.id === cb.clip.patternId)) { toast('The copied clip\'s pattern was deleted.'); return; }
  const anchorId = findAny(p, session.selectedClip) ? session.selectedClip! : findAny(p, cb.clip.id) ? cb.clip.id : null;
  const lane = anchorId ? findAny(p, anchorId)!.clip.lane : cb.clip.lane;
  const end = anchorId ? clipEnd(p, anchorId)! : cb.clip.start;
  addCopy(cb, lane, barAt(p, end), 'Paste clip');
}

/** Put a sample on the timeline (dropped from the browser). */
export function placeAudioClip(soundId: string, lane: number, start: number): string | null {
  const s = kit?.sounds.get(soundId);
  if (!s) { toast('That sample is not loaded.', 'error'); return null; }
  const id = newId('clip');
  update(`Place ${s.name}`, (p) => {
    p.audioClips.push({ id, soundId, lane, start: Math.max(0, Math.round(start)), seconds: s.buffer.duration, gain: 1 });
  });
  setSession({ selectedClip: id });
  return id;
}

/** Fill a drum sound's row in this pattern, every `every` steps (existing steps stay). */
export function fillPadRow(pad: number, every: number, label: string): void {
  const name = kit?.sounds.get(history.get().channels.find((c): c is DrumChannel => c.kind === 'drums')?.pads[pad]?.soundId ?? '')?.name ?? `Sound ${pad + 1}`;
  update(`${label.replace('Fill: ', 'Fill ')} (${name})`, (d) => {
    const x = currentPattern(d);
    x.rows[pad] = fillSteps(x.rows[pad], every);
  });
}

/** Right-click on a drum sound's row: remove its steps and notes from this pattern. */
export function clearPadInPattern(pad: number): void {
  const p = history.get();
  const pat = currentPattern(p);
  const key = padNoteKey(pad);
  if (!pat.rows[pad]?.some((v) => v > 0) && !pat.notes[key]?.length) return;
  const name = kit?.sounds.get(p.channels.find((c): c is DrumChannel => c.kind === 'drums')?.pads[pad]?.soundId ?? '')?.name ?? `Sound ${pad + 1}`;
  update(`Clear ${name}`, (d) => {
    const x = currentPattern(d);
    x.rows[pad] = x.rows[pad].map(() => 0);
    delete x.notes[key];
  });
  toast(`Cleared ${name} in this pattern. Ctrl+Z brings it back.`);
}

/**
 * Take a drum sound out of the channel rack, the way deleting a channel
 * works: its steps and notes go from every pattern. Its MPK pad still plays
 * it, and "Add channel" or Ctrl+Z brings it back.
 */
export function removePadFromRack(pad: number): void {
  const p = history.get();
  const d = p.channels.find((c): c is DrumChannel => c.kind === 'drums');
  if (!d?.pads[pad]) return;
  const name = kit?.sounds.get(d.pads[pad].soundId)?.name ?? `Sound ${pad + 1}`;
  const key = padNoteKey(pad);
  update(`Remove ${name}`, (x) => {
    const dd = x.channels.find((c): c is DrumChannel => c.kind === 'drums')!;
    dd.pads[pad].hidden = true;
    // A solo left on a sound you can't see would silence everything else.
    delete dd.pads[pad].mute;
    delete dd.pads[pad].solo;
    for (const pt of x.patterns) {
      pt.rows[pad] = pt.rows[pad].map(() => 0);
      delete pt.notes[key];
    }
  });
  if (session.selectedChannel === key) {
    const after = history.get();
    const dd = after.channels.find((c): c is DrumChannel => c.kind === 'drums')!;
    const nextPad = dd.pads.findIndex((x) => !x.hidden);
    const inst = after.channels.find((c) => c.kind !== 'drums');
    setSession({ selectedChannel: nextPad >= 0 ? padNoteKey(nextPad) : inst?.id ?? key });
  }
  toast(`Removed ${name} from the rack. Ctrl+Z brings it back.`);
}

/** Copy a drum sound, with its settings, steps and notes, to a free drum slot. */
export function duplicateDrumSound(pad: number): void {
  const p0 = history.get();
  const d = p0.channels.find((c): c is DrumChannel => c.kind === 'drums');
  const to = duplicatePad(structuredClone(p0), pad);
  if (!d || to === null) {
    toast('All 16 drum sounds are in use (one per MPK pad). Remove one from the rack to make room for a copy.', 'error');
    return;
  }
  const name = kit?.sounds.get(d.pads[pad].soundId)?.name ?? `Sound ${pad + 1}`;
  update(`Duplicate ${name}`, (p) => { duplicatePad(p, pad); });
  setSession({ selectedChannel: padNoteKey(to) });
  toast(`Copied ${name} to drum row ${to + 1}, steps and all.`);
}

/** Put a drum sound back in the rack, optionally loading a sound onto it. Returns the pad, or null when all 16 are in use. */
export function addDrumSound(pad?: number, soundId?: string): number | null {
  const d = history.get().channels.find((c): c is DrumChannel => c.kind === 'drums');
  const at = pad ?? d?.pads.findIndex((x) => x.hidden) ?? -1;
  if (!d || at < 0 || !d.pads[at]) {
    toast('All 16 drum sounds are in the rack (one per MPK pad). Drop a sound onto a name to swap it.', 'error');
    return null;
  }
  const name = kit?.sounds.get(soundId ?? d.pads[at].soundId)?.name ?? `Sound ${at + 1}`;
  update(`Add ${name}`, (x) => {
    const dd = x.channels.find((c): c is DrumChannel => c.kind === 'drums')!;
    delete dd.pads[at].hidden;
    if (soundId) dd.pads[at].soundId = soundId;
  });
  setSession({ selectedChannel: padNoteKey(at) });
  return at;
}

/** Load a sample from a file onto a drum sound. */
export function loadPadSample(pad: number): void {
  void pickAudioFiles(AUDIO_ACCEPT, false).then((f) => importSamples(f, pad));
}

/** Give a clip its own copy of the pattern, so editing it leaves the other clips alone. */
export function makeClipUnique(id: string): void {
  update('Make clip unique', (p) => {
    const c = p.clips.find((x) => x.id === id);
    const src = c && p.patterns.find((x) => x.id === c.patternId);
    if (!c || !src) return;
    const np = { ...structuredClone(src), id: newId('pat'), name: nextName(p, src.name.replace(/ \d+$/, '')) };
    p.patterns.splice(p.patterns.indexOf(src) + 1, 0, np);
    c.patternId = np.id;
    p.currentPatternId = np.id;
  });
}

padHitListeners.add(recordPadHit);
noteListeners.add(recordNote);
addEngineListener((e) => { if (e.type === 'transport' && !e.playing) finishAllNotes(); });

// ---------- pad sounds and the sample library ----------

/** Drag-and-drop type for a sound from the browser. */
export const SOUND_MIME = 'application/x-veyra-sound';

export function assignPadSound(pad: number, soundId: string): void {
  const name = kit?.sounds.get(soundId)?.name ?? soundId;
  update(`Load ${name} on pad ${pad + 1}`, (p) => {
    const d = p.channels.find((c): c is DrumChannel => c.kind === 'drums');
    if (d?.pads[pad]) d.pads[pad].soundId = soundId;
  });
}

/** Put the starter kit's sound back on a pad. */
export function resetPadSound(pad: number): void {
  assignPadSound(pad, STARTER_PAD_ORDER[pad]);
}

/** Import audio files into the library; optionally load the first onto a pad. */
export async function importSamples(files: File[], pad?: number): Promise<void> {
  if (!engine || !kit || !files.length) return;
  const { imported, errors } = await importFiles(engine.ctx, kit, files);
  for (const e of errors) toast(e, 'error');
  if (!imported.length) return;
  if (pad !== undefined) assignPadSound(pad, imported[0].id);
  else toast(imported.length === 1 ? `Added ${imported[0].name} to My samples` : `Added ${imported.length} samples to My samples`);
  engine.applyProject(history.get());
}

/** Audio files dropped from Windows onto a timeline track: add them to My samples and place them one after another. */
export async function importSamplesToTimeline(files: File[], lane: number, start: number): Promise<void> {
  if (!engine || !kit || !files.length) return;
  const { imported, errors } = await importFiles(engine.ctx, kit, files);
  for (const e of errors) toast(e, 'error');
  let at = start;
  for (const s of imported) {
    const id = placeAudioClip(s.id, lane, at);
    const end = id ? clipEnd(history.get(), id) : null;
    if (end !== null) at = end;
  }
  engine.applyProject(history.get());
}

export async function deleteSample(id: string): Promise<void> {
  if (!kit) return;
  const p = history.get();
  const used = p.channels.some((c) => c.kind === 'drums' && c.pads.some((pd) => pd.soundId === id)) || p.audioClips.some((a) => a.soundId === id);
  const name = kit.sounds.get(id)?.name ?? 'This sample';
  if (used) {
    const choice = await ask({
      title: `Remove ${name} from your library?`,
      body: 'It is used in this project (on a pad or the timeline), so those places will go silent.',
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Remove', value: 'remove', primary: true, danger: true }],
      cancel: 'cancel',
    });
    if (choice !== 'remove') return;
  }
  await removeSample(kit, id);
  engine?.applyProject(history.get());
}

/** Ask for audio files with the system file picker. */
export function pickAudioFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.click();
  });
}

/** Shared drop handling for pads and channel rack rows. */
export function padDropHandlers(pad: number, setOver: (v: boolean) => void) {
  return {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes(SOUND_MIME) || e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(false);
      const id = e.dataTransfer.getData(SOUND_MIME);
      if (id) assignPadSound(pad, id);
      else if (e.dataTransfer.files.length) void importSamples([...e.dataTransfer.files], pad);
    },
  };
}

/**
 * A pad or channel rack row as a drop target: sounds dragged from the browser,
 * or audio files dropped from Windows Explorer.
 */
export function usePadDrop(pad: number): { over: boolean; props: Record<string, unknown> } {
  const [fileOver, setFileOver] = useState(false);
  const target = useDropTarget((p) => p.kind === 'sound' || p.kind === 'fx-preset', (p) => {
    if (p.kind === 'sound') assignPadSound(pad, p.soundId);
    // Effects dropped on a drum sound go on just that sound.
    if (p.kind === 'fx-preset') {
      setSession({ selectedChannel: padNoteKey(pad) });
      addFxPreset(padNoteKey(pad), p.preset, (id) => kit?.sounds.get(id)?.name);
      setSession({ shaperOpen: true, shaperTab: 'effects' });
    }
  });
  return { over: fileOver || target.over, props: { ...target.props, ...padDropHandlers(pad, setFileOver) } };
}

/** Right-click menu for a pad or a channel rack row. */
export function openPadMenu(e: React.MouseEvent, pad: number): void {
  e.preventDefault();
  const d = history.get().channels.find((c): c is DrumChannel => c.kind === 'drums');
  const current = d?.pads[pad]?.soundId;
  openMenu(e.clientX, e.clientY, [
    { label: 'Shape this sound (envelope, tune, EQ)...', action: () => { setSession({ selectedChannel: padNoteKey(pad), shaperOpen: true, shaperTab: 'envelope' }); } },
    { label: 'Load sample from file...', action: () => loadPadSample(pad) },
    ...(current !== STARTER_PAD_ORDER[pad] ? [{ label: 'Reset to starter sound', action: () => resetPadSound(pad) }] : []),
  ], `Pad ${pad + 1}`);
}
