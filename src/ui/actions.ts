import { createPattern, currentPattern, newId, patternTicks, STEP_TICKS, STARTER_PAD_ORDER, type DrumChannel, type Project } from '../project/model';
import { STEP_CHARS, type BeatSet, type SynthPreset } from '../packs/types';
import { engine, history, padHitListeners, session, setSession, toast, update } from './state';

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
  update('Clear pattern', (p) => {
    const x = currentPattern(p);
    x.rows = x.rows.map((row) => row.map(() => 0));
  });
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

export function loadSynthPreset(preset: SynthPreset): void {
  update(`Load preset ${preset.name}`, (p) => {
    const synth = p.channels.find((c) => c.kind === 'synth');
    if (synth?.kind === 'synth') {
      synth.synth = { ...preset.params };
      synth.presetName = preset.name;
    }
  });
  toast(`Loaded ${preset.name} into the synth`);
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

let recordTake = 0;
export function setRecording(on: boolean): void {
  if (on) {
    recordTake++;
    if (engine?.playMode !== 'pattern') setPlayMode('pattern');
  }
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
    const c = p.clips.find((x) => x.id === id);
    if (c) { c.lane = lane; c.start = Math.max(0, start); }
  }, { mergeKey });
}

export function deleteClip(id: string): void {
  update('Delete clip', (p) => { p.clips = p.clips.filter((c) => c.id !== id); });
}

padHitListeners.add(recordPadHit);
