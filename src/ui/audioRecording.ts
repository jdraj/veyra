import { useSyncExternalStore } from 'react';
import { AudioInput, type InputDevice } from '../engine/recorder';
import { encodeWav } from '../engine/render/wav';
import { secondsPerTick } from '../engine/transport/timing';
import { newId, trackOf } from '../project/model';
import { ensureTrackChannel, placeTake, takeName } from '../project/takes';
import { addEngineListener, engine, history, kit, session, setSession, startAudio, toast, update } from './state';
import { importFiles, librarySamples } from './library';

/**
 * Recording a microphone onto a timeline track: arm a track (the round
 * button on its header), press R. Settings for the input live in the Audio
 * tab and are remembered on this computer.
 */

export interface InputPrefs {
  deviceId: string;
  /** Hear yourself through the armed track's channel (with its effects). Use headphones. */
  monitor: boolean;
  /** One bar of clicks before recording starts. */
  countIn: boolean;
  /** Extra delay correction in milliseconds, on top of what Windows reports (positive = takes move earlier). */
  offsetMs: number;
}

const PREFS_KEY = 'veyra.audioInput.v1';
function loadPrefs(): InputPrefs {
  const d: InputPrefs = { deviceId: '', monitor: false, countIn: true, offsetMs: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : d.deviceId,
      monitor: typeof raw.monitor === 'boolean' ? raw.monitor : d.monitor,
      countIn: typeof raw.countIn === 'boolean' ? raw.countIn : d.countIn,
      offsetMs: typeof raw.offsetMs === 'number' && Number.isFinite(raw.offsetMs) ? Math.max(-500, Math.min(500, raw.offsetMs)) : d.offsetMs,
    };
  } catch {
    return d;
  }
}

interface State {
  prefs: InputPrefs;
  devices: InputDevice[];
  /** The microphone is open (allowed and running). */
  open: boolean;
  error: string | null;
  /** 'counting' during the count-in, 'recording' while capturing, 'saving' while the take is stored. */
  phase: 'idle' | 'counting' | 'recording' | 'saving';
}

let state: State = { prefs: loadPrefs(), devices: [], open: false, error: null, phase: 'idle' };
const listeners = new Set<() => void>();
function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
export function useAudioInput(): State {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => state);
}
export const audioInputState = (): State => state;

let input: AudioInput | null = null;

export function setInputPrefs(patch: Partial<InputPrefs>): void {
  const prefs = { ...state.prefs, ...patch };
  set({ prefs });
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
  if (patch.deviceId !== undefined && state.open) void openInput();
  if (patch.monitor !== undefined) applyMonitor();
}

/** Open the chosen microphone (asks Windows for permission the first time). */
export async function openInput(): Promise<boolean> {
  await startAudio();
  if (!engine) return false;
  input ??= new AudioInput(engine.ctx as AudioContext);
  try {
    await input.open(state.prefs.deviceId);
  } catch (e) {
    // The remembered device may be unplugged: fall back to the default once.
    if (state.prefs.deviceId) {
      try { await input.open(''); } catch { /* report below */ }
    }
    if (!input.isOpen) {
      const err = e as Error;
      const msg = err.name === 'NotAllowedError' ? 'Veyra was not allowed to use the microphone. Check Windows Settings > Privacy & security > Microphone.'
        : err.name === 'NotFoundError' ? 'No microphone was found. Plug one in and try again.'
          : `The microphone could not be opened: ${err.message}`;
      set({ open: false, error: msg });
      return false;
    }
  }
  set({ open: true, error: null, devices: await AudioInput.devices() });
  applyMonitor();
  return true;
}

export function closeInput(): void {
  input?.close();
  set({ open: false });
}

export async function refreshDevices(): Promise<void> {
  try { set({ devices: await AudioInput.devices() }); } catch { /* no media devices */ }
}

/** Peak input level, 0..1 (0 when the microphone is closed). */
export const inputLevel = (): number => input?.level() ?? 0;

function applyMonitor(): void {
  const lane = session.armedTrack;
  const ch = lane !== null ? trackOf(history.get(), lane).channel : undefined;
  const into = state.prefs.monitor && ch && engine ? engine.channelInput(ch) : null;
  input?.setMonitor(into);
}

/** Arm a track for recording (or disarm with null). Arming gives the track its own mixer channel if it has none. */
export async function armTrack(lane: number | null): Promise<void> {
  if (session.recording) return;
  if (lane === null || lane === session.armedTrack) {
    setSession({ armedTrack: null });
    input?.setMonitor(null);
    return;
  }
  if (!trackOf(history.get(), lane).channel || !history.get().channels.some((c) => c.id === trackOf(history.get(), lane).channel)) {
    update('Arm track', (p) => { ensureTrackChannel(p, lane); });
  }
  setSession({ armedTrack: lane });
  if (!state.open) await openInput();
  // The channel's mixer strip is built when the project updates; monitor through it once it exists.
  setTimeout(applyMonitor, 0);
}

// ---------- recording ----------

let recordTick = 0;
let countTimer: ReturnType<typeof setTimeout> | null = null;

/** Where the take being recorded starts, for the timeline to draw it (null when not recording audio). */
export function liveTake(): { lane: number; start: number } | null {
  return state.phase === 'recording' && session.armedTrack !== null ? { lane: session.armedTrack, start: recordTick } : null;
}

export async function startAudioRecording(): Promise<boolean> {
  if (session.armedTrack === null || state.phase !== 'idle') return false;
  if (!state.open && !(await openInput())) return false;
  if (!engine || !input) return false;
  if (engine.isPlaying) engine.stop();
  engine.setPlayMode('song');
  setSession({ playMode: 'song', recording: true });
  recordTick = engine.position;
  engine.ignoreLoop = true;
  input.start();
  const p = history.get();
  if (state.prefs.countIn) {
    const secs = engine.countIn(p.timeSignature.numerator);
    engine.play(secs);
    set({ phase: 'counting' });
    countTimer = setTimeout(() => { if (state.phase === 'counting') set({ phase: 'recording' }); }, secs * 1000);
  } else {
    engine.play();
    set({ phase: 'recording' });
  }
  return true;
}

export async function stopAudioRecording(): Promise<void> {
  if (state.phase !== 'counting' && state.phase !== 'recording') return;
  if (countTimer) clearTimeout(countTimer);
  const lane = session.armedTrack;
  set({ phase: 'saving' });
  const eng = engine!;
  const anchor = { ...eng.lastStart };
  const outLatency = eng.outputLatency;
  const take = await input!.stop();
  if (eng.isPlaying) eng.stop();
  eng.ignoreLoop = false;
  setSession({ recording: false });
  try {
    if (!take || lane === null) return;
    const p = history.get();
    const seconds = take.data.length / take.sampleRate;
    const placed = placeTake({
      firstTime: take.startTime, anchorTick: anchor.tick, anchorTime: anchor.time, secondsPerTick: secondsPerTick(p.tempo),
      latency: outLatency + input!.inputLatency + state.prefs.offsetMs / 1000, recordTick, seconds,
    });
    if (!placed) { toast('The take was too short to keep.'); return; }
    // Keep only what is used, so the library holds no count-in.
    const skip = Math.floor(placed.trim * take.sampleRate);
    const data = take.data.subarray(skip);
    const track = trackOf(p, lane).name;
    const name = takeName(librarySamples().map((x) => x.name), track);
    const wav = encodeWav([data], take.sampleRate, 24);
    const res = await importFiles(eng.ctx, kit!, [new File([wav], `${name}.wav`, { type: 'audio/wav' })], 500 * 1024 * 1024);
    const saved = res.imported[0];
    if (!saved) { toast(res.errors[0] ?? 'The take could not be saved.', 'error'); return; }
    const id = newId('clip');
    update(`Record ${name}`, (d) => {
      ensureTrackChannel(d, lane);
      d.audioClips.push({ id, soundId: saved.id, lane, start: placed.start, seconds: data.length / take.sampleRate, gain: 1 });
    });
    setSession({ selectedClip: id });
    toast(`Recorded ${name}. It's in your sample library too.`);
  } finally {
    set({ phase: 'idle' });
  }
}


// Pressing Stop (Space) while recording finishes the take.
addEngineListener((e) => {
  if (e.type === 'transport' && !e.playing && (state.phase === 'recording' || state.phase === 'counting')) void stopAudioRecording();
});
