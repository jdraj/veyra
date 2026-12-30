import { createPattern, defaultComp, defaultEq, isInstrument, MAX_CHANNELS, newId, padNoteKey, STARTER_PAD_ORDER, STEP_TICKS, type InstrumentChannel } from '../project/model';
import { allPlaying, muteAll, playAll, toggleChannelSolo, togglePadMute, togglePadSolo } from '../project/audible';
import { channelBaseName, channelId, createInstrumentChannel, swapChannelSound, uniqueName, type NewChannel } from '../project/newChannel';
import { ATMOSPHERE_SYNTHS, INSTRUMENTS, STARTER_SYNTHS } from '../packs/builtin';
import { STEP_CHARS, type InstrumentPreset, type StarterSet, type SynthPreset, type VioletPreset } from '../packs/types';
import { VIOLET_NAME } from '../project/violet';
import { createEffect } from '../project/effects';
import { activeKey, history, session, setSession, toast, update } from './state';

/**
 * Instrument channels (FL Studio calls them the channel rack): add, rename,
 * delete, mute and select them. Your keyboard plays the selected channel and
 * the piano roll edits its notes.
 */

export type { NewChannel } from '../project/newChannel';

/** Add an instrument channel, select it and return its id. */
export function addChannel(spec: NewChannel): string | null {
  const p0 = history.get();
  if (p0.channels.length >= MAX_CHANNELS) {
    toast(`A project can have up to ${MAX_CHANNELS} channels.`, 'error');
    return null;
  }
  const base = channelBaseName(spec);
  const id = channelId(p0, base);
  update(`Add ${base}`, (p) => { p.channels.push(createInstrumentChannel(p, spec, id)); });
  selectChannel(id);
  return id;
}

export function selectChannel(key: string): void {
  if (session.selectedChannel !== key) setSession({ selectedChannel: key });
}

export function selectPad(pad: number): void {
  selectChannel(padNoteKey(pad));
}

/** Open the piano roll for a channel (the selected one if none is given). */
export function openPianoRoll(key?: string): void {
  if (key) selectChannel(key);
  setSession({ pianoOpen: true });
}

export function renameChannel(id: string, name: string): void {
  const n = name.trim().slice(0, 40);
  if (!n) return;
  update('Rename channel', (p) => {
    const c = p.channels.find((x) => x.id === id);
    if (c) c.name = n;
  });
}

export function toggleChannel(id: string, key: 'mute' | 'solo'): void {
  update(`${key === 'mute' ? 'Mute' : 'Solo'} channel`, (p) => {
    if (key === 'solo') { toggleChannelSolo(p, id); return; }
    const c = p.channels.find((x) => x.id === id);
    if (c) c.mute = !c.mute;
  });
}

/** Mute or solo one drum sound. */
export function togglePad(pad: number, key: 'mute' | 'solo'): void {
  update(`${key === 'mute' ? 'Mute' : 'Solo'} drum sound`, (p) => (key === 'solo' ? togglePadSolo : togglePadMute)(p, pad));
}

/** Mute the whole rack, or, when anything is muted or soloed, bring everything back. */
export function toggleMuteAll(): void {
  if (allPlaying(history.get())) update('Mute all channels', muteAll);
  else update('Play all channels', playAll);
}

/** Delete an instrument channel and its notes in every pattern. */
export function deleteChannel(id: string): void {
  const p0 = history.get();
  const ch = p0.channels.find((c) => c.id === id);
  if (!ch || !isInstrument(ch)) return;
  update(`Delete ${ch.name}`, (p) => {
    p.channels = p.channels.filter((c) => c.id !== id);
    for (const pat of p.patterns) delete pat.notes[id];
  });
  toast(`Deleted ${ch.name}. Undo (Ctrl+Z) brings it back.`);
  if (session.selectedChannel === id) selectChannel(activeKey(history.get()));
}

/** Copy a channel's sound and notes into a new channel. */
export function duplicateChannel(id: string): void {
  const p0 = history.get();
  const ch = p0.channels.find((c) => c.id === id);
  if (!ch || !isInstrument(ch)) return;
  if (p0.channels.length >= MAX_CHANNELS) {
    toast(`A project can have up to ${MAX_CHANNELS} channels.`, 'error');
    return;
  }
  const nid = channelId(p0, ch.name);
  update(`Duplicate ${ch.name}`, (p) => {
    const copy = JSON.parse(JSON.stringify(ch)) as InstrumentChannel;
    copy.id = nid;
    copy.name = uniqueName(p, ch.name);
    p.channels.splice(p.channels.findIndex((c) => c.id === id) + 1, 0, copy);
    for (const pat of p.patterns) {
      const notes = pat.notes[id];
      if (notes?.length) pat.notes[nid] = notes.map((n) => ({ ...n, id: `${n.id}-c` }));
    }
  });
  selectChannel(nid);
}

/**
 * Load a synth preset: into the selected channel when it is a synth, or as a
 * new synth channel otherwise (so a piano is never replaced by accident).
 */
export function loadSynthPreset(preset: SynthPreset, asNew = false): void {
  const p0 = history.get();
  const key = activeKey(p0);
  const sel = p0.channels.find((c) => c.id === key);
  if (!asNew && sel?.kind === 'synth') {
    update(`Load preset ${preset.name}`, (p) => {
      const c = p.channels.find((x) => x.id === sel.id);
      if (c?.kind !== 'synth') return;
      c.synth = { ...preset.params };
      c.presetName = preset.name;
      if (preset.reverb !== undefined) c.sends.reverb = preset.reverb;
    });
    toast(`Loaded ${preset.name} into ${sel.name}`);
    return;
  }
  addChannel({ kind: 'synth', name: preset.name, params: preset.params, presetName: preset.name, reverb: preset.reverb });
  toast(`Added ${preset.name} as a new channel`);
}

/** Load a Violet sound: into the selected channel when that is a Violet, or as a new channel otherwise. */
export function loadVioletPreset(preset: VioletPreset, asNew = false): void {
  const p0 = history.get();
  const sel = p0.channels.find((c) => c.id === activeKey(p0));
  if (!asNew && sel?.kind === 'violet') {
    update(`Load preset ${preset.name}`, (p) => {
      const c = p.channels.find((x) => x.id === sel.id);
      if (c?.kind !== 'violet') return;
      c.violet = { ...preset.params };
      c.presetName = preset.name;
      if (preset.reverb !== undefined) c.sends.reverb = preset.reverb;
    });
    return;
  }
  addChannel({ kind: 'violet', name: preset.name, params: preset.params, presetName: preset.name, reverb: preset.reverb });
  toast(`Added ${preset.name} as a new channel`);
}

/** Open Violet's window: on the given channel, the selected one, the first Violet in the project, or a new one. */
export function openViolet(id?: string): void {
  const p = history.get();
  const want = id ?? activeKey(p);
  const ch = p.channels.find((c) => c.id === want && c.kind === 'violet') ?? p.channels.find((c) => c.kind === 'violet');
  const open = ch ? ch.id : addChannel({ kind: 'violet', name: VIOLET_NAME });
  if (!open) return;
  selectChannel(open);
  setSession({ violetOpen: true });
}

/** Add a built-in sampled instrument (piano, guitar...) as a new channel. */
export function addInstrument(pr: InstrumentPreset): void {
  const effects = (pr.effects ?? []).map((e) => createEffect(e.type, e.params));
  addChannel({ kind: 'sampled', instrumentId: pr.instrumentId, name: pr.name, params: pr.params, presetName: pr.name, reverb: pr.reverb, effects });
  toast(`Added ${pr.name}`);
}

/** Drop a preset or instrument on a channel rack row: that channel gets the new sound, notes and mixer kept. */
export function swapSound(channelId: string, src: { synth: SynthPreset } | { violet: VioletPreset } | { instrument: InstrumentPreset }): void {
  const ch = history.get().channels.find((c) => c.id === channelId);
  if (!ch || !isInstrument(ch)) return;
  const spec: NewChannel = 'synth' in src
    ? { kind: 'synth', name: src.synth.name, params: src.synth.params, presetName: src.synth.name, reverb: src.synth.reverb }
    : 'violet' in src
    ? { kind: 'violet', name: src.violet.name, params: src.violet.params, presetName: src.violet.name, reverb: src.violet.reverb }
    : { kind: 'sampled', instrumentId: src.instrument.instrumentId, name: src.instrument.name, params: src.instrument.params, presetName: src.instrument.name, reverb: src.instrument.reverb, effects: (src.instrument.effects ?? []).map((e) => createEffect(e.type, e.params)) };
  const label = 'synth' in src ? src.synth.name : 'violet' in src ? src.violet.name : src.instrument.name;
  update(`Swap ${ch.name} for ${label}`, (p) => {
    const i = p.channels.findIndex((c) => c.id === channelId);
    const c = p.channels[i];
    if (i >= 0 && isInstrument(c)) p.channels[i] = swapChannelSound(p, c, spec);
  });
  selectChannel(channelId);
  toast(`${ch.name} now plays ${label}. Its notes and mixer settings are kept; Ctrl+Z undoes it.`);
}

/** Every built-in synth preset, by id. */
export function findSynthPreset(id: string): SynthPreset | undefined {
  return [...STARTER_SYNTHS.presets, ...ATMOSPHERE_SYNTHS.presets].find((x) => x.id === id);
}

/**
 * Load a starter set as one undo step: its instruments become new channels,
 * its drums and notes a new pattern, and the tempo and key are set to match.
 */
export function addStarterSet(set: StarterSet): void {
  const p0 = history.get();
  if (p0.channels.length + set.parts.length > MAX_CHANNELS) {
    toast(`Not enough room: a project can have up to ${MAX_CHANNELS} channels.`, 'error');
    return;
  }
  let firstId = '';
  update(`Add set ${set.name}`, (p) => {
    const pat = createPattern(set.name, set.steps);
    pat.swing = set.swing;
    const drums = p.channels.find((c) => c.kind === 'drums');
    for (const [soundId, line] of Object.entries(set.drums)) {
      const pad = drums?.kind === 'drums' ? drums.pads.findIndex((pd) => pd.soundId === soundId) : -1;
      const row = pad >= 0 ? pad : STARTER_PAD_ORDER.indexOf(soundId);
      if (row < 0) continue;
      for (let s = 0; s < set.steps; s++) pat.rows[row][s] = STEP_CHARS[line[s]] ?? 0;
    }
    for (const part of set.parts) {
      let ch: InstrumentChannel | null = null;
      const common = (name: string, reverb: number | undefined) => ({
        id: channelId(p, name), name: uniqueName(p, name), volume: 0.7, pan: 0, mute: false, solo: false,
        eq: defaultEq(), comp: defaultComp(), sends: { reverb: reverb ?? 0.12, delay: 0 }, effects: [],
      });
      if ('synth' in part.sound) {
        const pr = findSynthPreset(part.sound.synth);
        if (pr) ch = { ...common(pr.name, pr.reverb), kind: 'synth', synth: { ...pr.params }, presetName: pr.name };
      } else {
        const id = part.sound.instrument;
        const pr = INSTRUMENTS.find((x) => x.id === id);
        if (pr) ch = { ...common(pr.name, pr.reverb), kind: 'sampled', instrumentId: pr.instrumentId, params: { ...pr.params }, presetName: pr.name, effects: (pr.effects ?? []).map((e) => createEffect(e.type, e.params)) };
      }
      if (!ch) continue;
      p.channels.push(ch);
      firstId ||= ch.id;
      pat.notes[ch.id] = part.notes.map(([pitch, start, len, vel]) => ({
        id: newId('note'), pitch, start: start * STEP_TICKS, length: len * STEP_TICKS, velocity: vel ?? 100,
      }));
    }
    p.patterns.push(pat);
    p.currentPatternId = pat.id;
    p.tempo = set.tempo;
    p.key = { ...p.key, root: set.key.root, scale: set.key.scale };
  });
  if (firstId) selectChannel(firstId);
  toast(`Added "${set.name}": ${set.parts.length} instruments and a new pattern, at ${set.tempo} BPM. Undo removes it all.`);
}
