import { createEffect } from '../project/effects';
import { useEffect, useSyncExternalStore } from 'react';
import { Engine, type EngineEvent } from '../engine/engine';
import { addKit, kitBaseUrl, loadKit, type LoadedKit } from '../engine/samples';
import { MidiManager, type MidiDevice } from '../midi/manager';
import type { MidiAction } from '../midi/profiles/types';
import { History, type ApplyOptions } from '../project/history';
import { createDefaultProject, isInstrument, padNoteKey, padOfKey, ESSENTIALS_KIT_ID, RECORDED_KIT_ID, STARTER_KIT_ID, type NoteKey, type Project } from '../project/model';
import { parseProject, serializeProject, ProjectFileError } from '../project/serialize';
import { renderOffline } from '../engine/render/offline';
import { getTarget } from '../project/targets';
import { VIOLET_KNOB_PAGE } from '../project/violet';
import { bridge, downloadFile, pickTextFile } from './platform';
import { loadLibrary } from './library';
import { ask } from './components/AskDialog';

/**
 * App-wide state and the glue between the three independent parts:
 * project (data + undo), engine (sound) and MIDI (hardware).
 */

// ---------- project ----------

export const history = new History<Project>(createDefaultProject());

export function useProject(): Project {
  return useSyncExternalStore(history.subscribe, history.get);
}

let metaCache = { key: '', value: { canUndo: false, canRedo: false, undoLabel: undefined as string | undefined, redoLabel: undefined as string | undefined, dirty: false } };
function historyMeta() {
  const key = `${history.version}:${history.canUndo}:${history.canRedo}:${history.dirty}`;
  if (key !== metaCache.key) {
    metaCache = { key, value: { canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel, dirty: history.dirty } };
  }
  return metaCache.value;
}
export function useHistoryMeta() {
  return useSyncExternalStore(history.subscribe, historyMeta);
}

export function update(label: string, recipe: (p: Project) => void, opts?: ApplyOptions): void {
  history.apply(label, recipe, opts);
}

/** Set a control target from a 0..1 value (knobs, MIDI). */
export function setTarget(targetId: string, norm: number, source: 'ui' | 'midi' = 'ui'): void {
  const t = getTarget(targetId);
  if (!t) return;
  history.apply(`Change ${t.label.toLowerCase()}`, (p) => t.set(p, norm), { mergeKey: `${source}:${targetId}` });
}

/**
 * The selected channel, made valid for this project: if it was deleted, fall
 * back to the first instrument (or the first drum pad).
 */
export function activeKey(p: Project, key = session.selectedChannel): NoteKey {
  const pad = padOfKey(key);
  if (pad !== null && pad < 16) return key;
  if (p.channels.some((c) => c.id === key && isInstrument(c))) return key;
  return p.channels.find(isInstrument)?.id ?? padNoteKey(0);
}

// ---------- session settings (not part of the song, not undoable) ----------

export interface Session {
  metronome: boolean;
  metronomeVolume: number;
  filePath: string | null;
  audioReady: boolean;
  audioError: string | null;
  dock: 'rack' | 'instruments' | 'mixer' | 'midi' | 'audio';
  /**
   * The selected channel: an instrument channel id, or `drums:<pad>` for a drum
   * sound. Your keyboard plays it and the piano roll edits its notes.
   */
  selectedChannel: string;
  pianoOpen: boolean;
  /** The instrument channel whose name is being edited in the channel rack (F2). */
  renamingChannel: string | null;
  /** The Sound shaper window (envelope, EQ, effects of the selected channel). */
  shaperOpen: boolean;
  /** The AI assistant window (F4). */
  aiOpen: boolean;
  /** The command bar (Ctrl+K). */
  commandOpen: boolean;
  shaperTab: 'envelope' | 'eq' | 'effects';
  /** The window of the Violet synth (F10). */
  violetOpen: boolean;
  /** An open help dialog. */
  help: 'shortcuts' | 'about' | null;
  /** The clip selected on the timeline (for Delete, copy, paste, duplicate). */
  selectedClip: string | null;
  exportOpen: boolean;
  /** The format the export dialog starts on (File > Export audio > WAV or MP3). */
  exportFormat: 'wav' | 'mp3';
  /** An autosave from a session that ended with unsaved changes, offered for restore. */
  restore: AutosaveData | null;
  recording: boolean;
  /** The timeline track (lane) that R records the microphone onto, or null (R records notes and pads). */
  armedTrack: number | null;
  playMode: 'pattern' | 'song';
  /** Piano roll grid and record quantize, in ticks (0 = off). */
  noteGrid: number;
  /** Name of the MIDI output that receives MIDI clock, or null for none. Remembered. */
  clockOut: string | null;
  /** Audio buffer size. 'low' asks Windows for its smallest buffer. Remembered; applies on restart. */
  audioBuffer: 'low' | 'standard';
  /** Save the project to its file every few minutes (once it has been saved once). Remembered. */
  autosaveFile: boolean;
  /** When the project file was last autosaved (ms), for the status bar. */
  lastAutosave: number | null;
  /** Asking whether to save before Veyra restarts for an update. */
  updatePrompt: boolean;
}

const PREFS_KEY = 'veyra.prefs.v1';
type Prefs = Pick<Session, 'clockOut' | 'audioBuffer' | 'autosaveFile'>;
function loadPrefs(): Prefs {
  const d: Prefs = { clockOut: null, audioBuffer: 'low', autosaveFile: true };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      clockOut: typeof raw.clockOut === 'string' ? raw.clockOut : d.clockOut,
      audioBuffer: raw.audioBuffer === 'standard' ? 'standard' : d.audioBuffer,
      autosaveFile: typeof raw.autosaveFile === 'boolean' ? raw.autosaveFile : d.autosaveFile,
    };
  } catch {
    return d;
  }
}

export let session: Session = {
  metronome: false, metronomeVolume: 0.5, filePath: null, audioReady: false, audioError: null,
  dock: 'rack', selectedChannel: 'synth', pianoOpen: false, renamingChannel: null, aiOpen: false, commandOpen: false, shaperOpen: false, shaperTab: 'envelope', violetOpen: false, help: null, selectedClip: null, lastAutosave: null, updatePrompt: false, exportOpen: false, exportFormat: 'wav', restore: null, recording: false, armedTrack: null, playMode: 'pattern', noteGrid: 240, ...loadPrefs(),
};
const sessionListeners = new Set<() => void>();
export function setSession(patch: Partial<Session>): void {
  session = { ...session, ...patch };
  engine?.setMetronome(session.metronome, session.metronomeVolume);
  engine?.setMidiClock(!!session.clockOut);
  engine?.setLiveChannel(activeKey(history.get()));
  if ('clockOut' in patch || 'audioBuffer' in patch || 'autosaveFile' in patch) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ clockOut: session.clockOut, audioBuffer: session.audioBuffer, autosaveFile: session.autosaveFile })); } catch { /* ignore */ }
  }
  for (const fn of sessionListeners) fn();
}
export function useSession(): Session {
  return useSyncExternalStore((fn) => { sessionListeners.add(fn); return () => sessionListeners.delete(fn); }, () => session);
}

/** The selected channel (always valid), for components. */
export function useActiveKey(): NoteKey {
  return activeKey(useProject(), useSession().selectedChannel);
}

// ---------- toasts ----------

export interface Toast { id: number; text: string; tone: 'info' | 'error' }
let toasts: Toast[] = [];
let toastId = 0;
const toastListeners = new Set<() => void>();
export function toast(text: string, tone: Toast['tone'] = 'info'): void {
  const t = { id: ++toastId, text, tone };
  toasts = [...toasts, t].slice(-4);
  toastListeners.forEach((fn) => fn());
  setTimeout(() => {
    toasts = toasts.filter((x) => x !== t);
    toastListeners.forEach((fn) => fn());
  }, tone === 'error' ? 7000 : 3500);
}
export function useToasts(): Toast[] {
  return useSyncExternalStore((fn) => { toastListeners.add(fn); return () => toastListeners.delete(fn); }, () => toasts);
}

// ---------- engine ----------

export let engine: Engine | null = null;
export let kit: LoadedKit | null = null;
const engineListeners = new Set<() => void>();

let starting: Promise<void> | null = null;
export function startAudio(): Promise<void> {
  starting ??= doStartAudio();
  return starting;
}

async function doStartAudio(): Promise<void> {
  try {
    // A latency hint of 0 asks for the smallest buffer the sound card allows
    // (on Windows 10/11 that uses the low-latency shared mode when the driver
    // supports it). 'interactive' is Chromium's normal, slightly larger buffer.
    const ctx = new AudioContext({ latencyHint: session.audioBuffer === 'low' ? 0 : 'interactive' });
    kit = await loadKit(ctx, kitBaseUrl(STARTER_KIT_ID));
    try {
      await addKit(ctx, kit, kitBaseUrl(ESSENTIALS_KIT_ID));
    } catch (e) {
      toast(`The Essentials kit could not load: ${(e as Error).message}`, 'error');
    }
    try {
      await addKit(ctx, kit, kitBaseUrl(RECORDED_KIT_ID));
    } catch (e) {
      toast(`The recorded drums could not load: ${(e as Error).message}`, 'error');
    }
    for (const w of await loadLibrary(ctx, kit)) toast(w, 'error');
    engine = new Engine(ctx, history.get(), kit);
    engine.setMetronome(session.metronome, session.metronomeVolume);
    engine.midiOut = sendClock;
    engine.setMidiClock(!!session.clockOut);
    engine.setLiveChannel(activeKey(history.get()));
    history.subscribe(() => {
      engine?.applyProject(history.get());
      engine?.setLiveChannel(activeKey(history.get()));
    });
    engine.on((e) => engineEventListeners.forEach((fn) => fn(e)));
    setSession({ audioReady: true });
    engineListeners.forEach((fn) => fn());
  } catch (err) {
    starting = null;
    setSession({ audioError: err instanceof Error ? err.message : String(err) });
  }
}

const engineEventListeners = new Set<(e: EngineEvent) => void>();
/** Listen to engine events outside React (e.g. the recorder hearing Stop). */
export function addEngineListener(fn: (e: EngineEvent) => void): () => void {
  engineEventListeners.add(fn);
  return () => engineEventListeners.delete(fn);
}
export function useEngineEvent(fn: (e: EngineEvent) => void): void {
  useEffect(() => {
    engineEventListeners.add(fn);
    return () => { engineEventListeners.delete(fn); };
  }, [fn]);
}

export function useTransportPlaying(): boolean {
  return useSyncExternalStore(
    (fn) => {
      engineListeners.add(fn);
      const h = (e: EngineEvent) => { if (e.type === 'transport') fn(); };
      engineEventListeners.add(h);
      return () => { engineListeners.delete(fn); engineEventListeners.delete(h); };
    },
    () => engine?.isPlaying ?? false,
  );
}

// ---------- MIDI ----------

/**
 * Send a MIDI clock byte so it arrives when its beat is heard. The engine
 * gives an audio-clock time; Web MIDI wants performance.now() time. Sending
 * output-latency early means an arpeggiator's notes, which come back into
 * Veyra and are delayed by the same latency, land on the beat.
 */
let clockOffset: number | null = null; // performance.now() ms minus audio-clock ms

function sendClock(bytes: number[], time: number): void {
  if (!engine || !session.clockOut) return;
  const ctx = engine.ctx as AudioContext;
  const now = performance.now();
  // getOutputTimestamp pairs an audio time with the moment it reaches the
  // speakers. Each reading jitters by a few ms on a busy machine, so the
  // offset between the two clocks is smoothed instead of re-read per pulse:
  // pulses then stay evenly spaced, which is what a synced device follows.
  const ts = ctx.getOutputTimestamp?.();
  const reading = ts && ts.performanceTime && ts.contextTime !== undefined
    ? ts.performanceTime - ts.contextTime * 1000
    : now - (ctx.currentTime - engine.outputLatency) * 1000;
  if (bytes[0] === 0xfa || clockOffset === null || Math.abs(reading - clockOffset) > 30) clockOffset = reading;
  else clockOffset += (reading - clockOffset) * 0.02;
  const heard = clockOffset + time * 1000;
  midi.send(session.clockOut, bytes, Math.max(now, heard - engine.outputLatency * 1000));
}

/** Lets the recorder hear live notes without this module depending on it. */
export const noteListeners = new Set<(note: number, velocity: number, on: boolean) => void>();

/** Play a synth note live (MIDI or on-screen keys) and let the recorder know. */
export function noteOnLive(note: number, velocity: number): void {
  engine?.noteOn(note, velocity);
  noteListeners.forEach((fn) => fn(note, velocity, true));
}

export function noteOffLive(note: number): void {
  engine?.noteOff(note);
  noteListeners.forEach((fn) => fn(note, 0, false));
}

/** Lets the recorder hear pad hits without this module depending on it. */
export const padHitListeners = new Set<(pad: number, velocity: number) => void>();

/** Play a pad live (MIDI or on-screen) and let the recorder know. */
export function hitPad(pad: number, velocity: number): void {
  engine?.triggerPad(pad, velocity);
  padHitListeners.forEach((fn) => fn(pad, velocity));
}

const sustained = new Set<number>();
let sustainOn = false;

function playAction(a: MidiAction): void {
  if (!engine) return;
  switch (a.kind) {
    case 'pad':
      if (a.on) hitPad(a.pad, a.velocity);
      break;
    case 'note':
      if (a.on) {
        sustained.delete(a.note);
        noteOnLive(a.note, a.velocity);
      } else if (sustainOn) sustained.add(a.note);
      else noteOffLive(a.note);
      break;
    case 'sustain':
      sustainOn = a.on;
      if (!a.on) {
        for (const n of sustained) noteOffLive(n);
        sustained.clear();
      }
      break;
    case 'bend':
      engine.pitchBend(a.value);
      break;
    case 'mod':
      engine.modulation(a.value);
      break;
    default:
      break;
  }
}

export const midi = new MidiManager({
  action: (a) => playAction(a),
  control: (target, value) => setTarget(target, value, 'midi'),
  learned: (target, device, controller) => {
    const t = getTarget(target);
    toast(`${t?.label ?? target} is now controlled by CC ${controller} on ${device.name}`);
  },
  deviceChange: (d: MidiDevice, connected) => {
    if (connected) toast(`${d.name} connected${d.profile.id !== 'generic' ? ` (${d.profile.name} profile)` : ''}`);
    else toast(`${d.name} disconnected`);
  },
});

// While a Violet channel is selected, a controller's knobs turn that synth.
midi.knobPage = () => {
  const p = history.get();
  const c = p.channels.find((x) => x.id === activeKey(p));
  return c?.kind === 'violet' ? VIOLET_KNOB_PAGE.map((k) => `violet:${c.id}.${k}`) : null;
};

export function useMidiVersion(): number {
  return useSyncExternalStore((fn) => midi.subscribe(fn), () => midi.snapshot);
}

// ---------- files ----------

function fileNameFor(p: Project): string {
  return `${p.name.replace(/[\\/:*?"<>|]+/g, '-') || 'Untitled'}.veyra`;
}

export async function saveProject(saveAs = false, quiet = false): Promise<void> {
  const p = history.get();
  const json = serializeProject(p);
  if (bridge) {
    const res = await bridge.saveProject(json, session.filePath, saveAs, fileNameFor(p));
    if (!res) return;
    const name = res.path.split(/[\\/]/).pop()!.replace(/\.veyra$/i, '');
    if (name !== p.name) update('Rename project', (d) => { d.name = name; }, { skipHistory: true });
    setSession({ filePath: res.path, ...(quiet ? { lastAutosave: Date.now() } : {}) });
    history.markSaved();
    lastFileSave = Date.now();
    if (!quiet) toast(`Saved ${name}`);
  } else {
    downloadFile(fileNameFor(p), json);
    history.markSaved();
    toast(`Downloaded ${fileNameFor(p)}`);
  }
}

/** Before the project is replaced: offer to save it first. Resolves false to stay. */
async function confirmDiscard(): Promise<boolean> {
  if (!history.dirty) return true;
  const choice = await ask({
    title: `Save changes to ${history.get().name}?`,
    body: 'Your latest changes aren\'t saved yet.',
    buttons: [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Don\'t save', value: 'discard', danger: true },
      { label: 'Save', value: 'save', primary: true },
    ],
    cancel: 'cancel',
    testId: 'discard-dialog',
  });
  if (choice === 'cancel') return false;
  if (choice === 'save') {
    await saveProject();
    return !history.dirty; // the save was cancelled: stay
  }
  return true;
}

/** The window's X with unsaved changes: Save and quit, Don't save, or Cancel. */
export async function requestClose(): Promise<void> {
  if (!bridge) return;
  if (!history.dirty) { bridge.quit(false); return; }
  const choice = await ask({
    title: `Save changes to ${history.get().name} before closing?`,
    body: 'If you don\'t save, your latest changes will be lost.',
    buttons: [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Don\'t save', value: 'discard', danger: true },
      { label: 'Save and quit', value: 'save', primary: true },
    ],
    cancel: 'cancel',
    testId: 'close-dialog',
  });
  if (choice === 'cancel') return;
  if (choice === 'save') {
    await saveProject();
    if (history.dirty) return; // the save was cancelled: stay
  }
  bridge.quit(choice === 'discard');
}
bridge?.onCloseRequest(() => void requestClose());

/** File > Open recent: reopen a project saved or opened lately (desktop app). */
export async function openRecentProject(path: string): Promise<void> {
  if (!bridge || !(await confirmDiscard())) return;
  const res = await bridge.openRecent(path);
  if ('error' in res) { toast(res.error, 'error'); return; }
  loadPicked({ path: res.path, text: res.json });
}

export async function openProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  let picked: { path: string | null; text: string } | null = null;
  if (bridge) {
    const res = await bridge.openProject();
    if (res) picked = { path: res.path, text: res.json };
  } else {
    const res = await pickTextFile('.veyra,application/json');
    if (res) picked = { path: null, text: res.text };
  }
  if (picked) loadPicked(picked);
}

function loadPicked(picked: { path: string | null; text: string }): void {
  try {
    const { project, warnings } = parseProject(picked.text);
    engine?.stop();
    engine?.panic();
    setSession({ recording: false, armedTrack: null });
    history.reset(project);
    engine?.setPosition(0);
    setSession({ filePath: picked.path, lastAutosave: null });
    lastFileSave = Date.now();
    toast(`Opened ${project.name}`);
    for (const w of warnings) toast(w, 'error');
  } catch (err) {
    toast(err instanceof ProjectFileError ? err.message : 'Could not open that file.', 'error');
  }
}

export async function newProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  engine?.stop();
  engine?.panic();
  history.reset(createDefaultProject());
  engine?.setPosition(0);
  setSession({ filePath: null, lastAutosave: null, armedTrack: null });
}

history.subscribe(() => bridge?.setDirty(history.dirty));

// ---------- autosave ----------

/**
 * Every minute, if there are unsaved changes, Veyra writes a copy of the
 * project to its own folder. Saving (or choosing to discard changes) clears it.
 * If Veyra closes any other way (a crash, a power cut), the copy is offered
 * back the next time it starts.
 */
export interface AutosaveData { format: 'veyra-autosave'; savedAt: number; filePath: string | null; project: string }

const AUTOSAVE_KEY = 'veyra.autosave.v1';
const AUTOSAVE_MS = 60_000;
let autosavedVersion = -1;

const store = {
  write: (json: string) => (bridge ? bridge.autosave.write(json) : Promise.resolve(localStorage.setItem(AUTOSAVE_KEY, json))),
  read: () => (bridge ? bridge.autosave.read() : Promise.resolve(localStorage.getItem(AUTOSAVE_KEY))),
  clear: () => (bridge ? bridge.autosave.clear() : Promise.resolve(localStorage.removeItem(AUTOSAVE_KEY))),
};

export async function autosaveNow(): Promise<void> {
  if (!history.dirty || history.version === autosavedVersion) return;
  const data: AutosaveData = { format: 'veyra-autosave', savedAt: Date.now(), filePath: session.filePath, project: serializeProject(history.get()) };
  try {
    await store.write(JSON.stringify(data));
    autosavedVersion = history.version;
  } catch { /* disk full or similar: try again next minute */ }
}

/** Look for an autosave left behind by a session that didn't close normally. */
export async function checkAutosave(): Promise<void> {
  try {
    const raw = await store.read();
    if (!raw) return;
    const data = JSON.parse(raw) as AutosaveData;
    if (data?.format !== 'veyra-autosave' || typeof data.project !== 'string') { await store.clear(); return; }
    setSession({ restore: data });
  } catch {
    await store.clear().catch(() => {});
  }
}

export function restoreAutosave(accept: boolean): void {
  const data = session.restore;
  setSession({ restore: null });
  if (!data) return;
  if (accept) {
    try {
      const { project, warnings } = parseProject(data.project);
      engine?.stop();
      history.reset(project);
      // Restored work is not saved yet: keep it marked as changed.
      history.markUnsaved();
      setSession({ filePath: data.filePath });
      toast(`Restored ${project.name} from ${new Date(data.savedAt).toLocaleTimeString()}. Save it to keep it.`);
      for (const w of warnings) toast(w, 'error');
    } catch {
      toast('That autosave could not be read.', 'error');
    }
  }
  void store.clear();
}

let lastClean = !history.dirty;
history.subscribe(() => {
  // Saved, opened or new: nothing left to recover.
  if (!history.dirty && !lastClean) void store.clear();
  lastClean = !history.dirty;
});
if (typeof window !== 'undefined') setInterval(() => void autosaveNow(), AUTOSAVE_MS);

/**
 * Autosave to the project file: every few minutes, a project that has been
 * saved once (so it has a file) is saved again if it changed. A new, never
 * saved project only gets the recovery copy above, because saving it would
 * mean asking where. Desktop app only.
 */
export const AUTOSAVE_FILE_MINUTES = 5;
let lastFileSave = Date.now();
export async function autosaveFileNow(force = false): Promise<boolean> {
  if (!bridge || !session.autosaveFile || !session.filePath || !history.dirty) return false;
  if (!force && Date.now() - lastFileSave < AUTOSAVE_FILE_MINUTES * 60_000) return false;
  await saveProject(false, true);
  return !history.dirty;
}
if (typeof window !== 'undefined') setInterval(() => void autosaveFileNow(), 20_000);

/**
 * Restart to install a downloaded update, without losing work: a project with
 * a file is saved first (when autosave is on); otherwise Veyra asks.
 */
export async function installUpdate(choice?: 'save' | 'discard'): Promise<void> {
  if (!bridge) return;
  if (history.dirty && !choice) {
    if (!(await autosaveFileNow(true))) { setSession({ updatePrompt: true }); return; }
  }
  if (choice === 'save') {
    await saveProject();
    if (history.dirty) return; // the save was cancelled: stay
  }
  if (choice === 'discard') {
    // Keep a recovery copy anyway: Veyra offers it back after the update.
    await autosaveNow();
    bridge.setDirty(false);
  }
  setSession({ updatePrompt: false });
  await bridge.updates.install();
}

// Test hooks: lets automated tests drive the app the way a user or a MIDI device would.
declare global {
  interface Window { __veyra?: unknown }
}
if (typeof window !== 'undefined') {
  window.__veyra = { autosaveNow, checkAutosave, history, midi, setSession, get session() { return session; }, get engine() { return engine; }, get kit() { return kit; }, setTarget, renderOffline, createDefaultProject, createEffect };
}
