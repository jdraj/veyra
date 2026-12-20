import { useEffect, useSyncExternalStore } from 'react';
import { Engine, type EngineEvent } from '../engine/engine';
import { kitBaseUrl, loadKit, type LoadedKit } from '../engine/samples';
import { MidiManager, type MidiDevice } from '../midi/manager';
import type { MidiAction } from '../midi/profiles/types';
import { History, type ApplyOptions } from '../project/history';
import { createDefaultProject, STARTER_KIT_ID, type Project } from '../project/model';
import { parseProject, serializeProject, ProjectFileError } from '../project/serialize';
import { renderOffline } from '../engine/render/offline';
import { getTarget } from '../project/targets';
import { bridge, downloadFile, pickTextFile } from './platform';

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

// ---------- session settings (not part of the song, not undoable) ----------

export interface Session {
  metronome: boolean;
  metronomeVolume: number;
  filePath: string | null;
  audioReady: boolean;
  audioError: string | null;
  dock: 'rack' | 'instruments' | 'midi';
  recording: boolean;
  playMode: 'pattern' | 'song';
}

export let session: Session = { metronome: false, metronomeVolume: 0.5, filePath: null, audioReady: false, audioError: null, dock: 'rack', recording: false, playMode: 'pattern' };
const sessionListeners = new Set<() => void>();
export function setSession(patch: Partial<Session>): void {
  session = { ...session, ...patch };
  engine?.setMetronome(session.metronome, session.metronomeVolume);
  for (const fn of sessionListeners) fn();
}
export function useSession(): Session {
  return useSyncExternalStore((fn) => { sessionListeners.add(fn); return () => sessionListeners.delete(fn); }, () => session);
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
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    kit = await loadKit(ctx, kitBaseUrl(STARTER_KIT_ID));
    engine = new Engine(ctx, history.get(), kit);
    engine.setMetronome(session.metronome, session.metronomeVolume);
    history.subscribe(() => engine?.applyProject(history.get()));
    engine.on((e) => engineEventListeners.forEach((fn) => fn(e)));
    setSession({ audioReady: true });
    engineListeners.forEach((fn) => fn());
  } catch (err) {
    starting = null;
    setSession({ audioError: err instanceof Error ? err.message : String(err) });
  }
}

const engineEventListeners = new Set<(e: EngineEvent) => void>();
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
        engine.noteOn(a.note, a.velocity);
      } else if (sustainOn) sustained.add(a.note);
      else engine.noteOff(a.note);
      break;
    case 'sustain':
      sustainOn = a.on;
      if (!a.on) {
        for (const n of sustained) engine.noteOff(n);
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

export function useMidiVersion(): number {
  return useSyncExternalStore((fn) => midi.subscribe(fn), () => midi.snapshot);
}

// ---------- files ----------

function fileNameFor(p: Project): string {
  return `${p.name.replace(/[\\/:*?"<>|]+/g, '-') || 'Untitled'}.veyra`;
}

export async function saveProject(saveAs = false): Promise<void> {
  const p = history.get();
  const json = serializeProject(p);
  if (bridge) {
    const res = await bridge.saveProject(json, session.filePath, saveAs, fileNameFor(p));
    if (!res) return;
    const name = res.path.split(/[\\/]/).pop()!.replace(/\.veyra$/i, '');
    if (name !== p.name) update('Rename project', (d) => { d.name = name; }, { skipHistory: true });
    setSession({ filePath: res.path });
    history.markSaved();
    toast(`Saved ${name}`);
  } else {
    downloadFile(fileNameFor(p), json);
    history.markSaved();
    toast(`Downloaded ${fileNameFor(p)}`);
  }
}

function confirmDiscard(): boolean {
  return !history.dirty || window.confirm('Discard unsaved changes to this project?');
}

export async function openProject(): Promise<void> {
  if (!confirmDiscard()) return;
  let picked: { path: string | null; text: string } | null = null;
  if (bridge) {
    const res = await bridge.openProject();
    if (res) picked = { path: res.path, text: res.json };
  } else {
    const res = await pickTextFile('.veyra,application/json');
    if (res) picked = { path: null, text: res.text };
  }
  if (!picked) return;
  try {
    const { project, warnings } = parseProject(picked.text);
    engine?.stop();
    engine?.panic();
    setSession({ recording: false });
    history.reset(project);
    engine?.setPosition(0);
    setSession({ filePath: picked.path });
    toast(`Opened ${project.name}`);
    for (const w of warnings) toast(w, 'error');
  } catch (err) {
    toast(err instanceof ProjectFileError ? err.message : 'Could not open that file.', 'error');
  }
}

export function newProject(): void {
  if (!confirmDiscard()) return;
  engine?.stop();
  engine?.panic();
  history.reset(createDefaultProject());
  engine?.setPosition(0);
  setSession({ filePath: null });
}

history.subscribe(() => bridge?.setDirty(history.dirty));

// Test hooks: lets automated tests drive the app the way a user or a MIDI device would.
declare global {
  interface Window { __veyra?: unknown }
}
if (typeof window !== 'undefined') {
  window.__veyra = { history, midi, get engine() { return engine; }, get kit() { return kit; }, setTarget, renderOffline, createDefaultProject };
}
