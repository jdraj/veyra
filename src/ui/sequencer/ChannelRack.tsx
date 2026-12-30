import { useRef, useState } from 'react';
import { currentPattern, isInstrument, notesOf, padNoteKey, PATTERN_LENGTHS, patternTicks, STEP_TICKS, type DrumChannel, type InstrumentChannel } from '../../project/model';
import { allPlaying, channelAudible, padAudible } from '../../project/audible';
import { INSTRUMENT_CATEGORIES, INSTRUMENTS } from '../../packs/builtin';
import { addChannel, addInstrument, addStarterSet, deleteChannel, duplicateChannel, loadSynthPreset, loadVioletPreset, openViolet, swapSound, openPianoRoll, renameChannel, selectChannel, selectPad, toggleChannel, toggleMuteAll, togglePad } from '../channels';
import { Glyph, type IconName } from '../components/icons';
import { useDropTarget } from '../components/drag';
import { addDrumSound, duplicateDrumSound, clearPadInPattern, fillPadRow, clearPattern, deletePattern, duplicatePattern, newPattern, removePadFromRack, renamePattern, usePadDrop, addBeatSet, selectPattern, setPatternLength, setStep } from '../actions';
import { openMenu } from '../components/ContextMenu';
import { Knob } from '../components/Knob';
import { useFrame } from '../components/useFrame';
import { engine, history, kit, setSession, useActiveKey, useProject, useSession } from '../state';
import { useLibrary } from '../library';
import type { Pattern } from '../../project/model';
import { addFxPreset } from '../shaping';
import { openShaper } from '../shaper/SoundShaper';
import { fillChoices } from '../../project/fill';
import { ticksPerBar } from '../../engine/transport/timing';

/**
 * The channel rack: one row per drum sound, one cell per 16th step.
 * Click or drag to add steps (or to remove them, starting on a lit step),
 * right-click or right-drag to remove, scroll over a step to change its velocity.
 */

const DEFAULT_VELOCITY = 100;
let gesture = 0;

/** Let a row shrink away before it's removed (skipped when motion is turned down). */
export function leaveRow(e: React.SyntheticEvent, then: () => void): void {
  const row = (e.currentTarget as HTMLElement).closest('.rack-row') as HTMLElement | null;
  if (!row || matchMedia('(prefers-reduced-motion: reduce)').matches) { then(); return; }
  row.classList.add('row-out');
  setTimeout(then, 130);
}

export function ChannelRack() {
  const project = useProject();
  const session = useSession();
  useLibrary(); // re-render when samples are imported
  const pattern = currentPattern(project);
  const drums = project.channels.find((c): c is DrumChannel => c.kind === 'drums');
  const instruments = project.channels.filter(isInstrument);
  const selKey = useActiveKey();
  const rackDrop = useDropTarget(
    (p) => p.kind !== 'fx-preset',
    (p) => {
      // A sound dropped between rows becomes a new drum sound in the rack.
      if (p.kind === 'sound') addDrumSound(undefined, p.soundId);
      else if (p.kind === 'synth-preset') loadSynthPreset(p.preset, true);
      else if (p.kind === 'violet-preset') loadVioletPreset(p.preset, true);
      else if (p.kind === 'instrument') addInstrument(p.preset);
      else if (p.kind === 'beat') addBeatSet(p.beat);
      else if (p.kind === 'set') addStarterSet(p.set);
    },
  );
  const [renaming, setRenaming] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const paint = useRef<{ value: number; key: string } | null>(null);
  // Steps that were just switched off, for their pop-out.
  const [fading, setFading] = useState<ReadonlySet<string>>(new Set());
  const fadeOut = (pad: number, step: number) => {
    const id = `${pad}-${step}`;
    setFading((f) => new Set(f).add(id));
    setTimeout(() => setFading((f) => { const n = new Set(f); n.delete(id); return n; }), 180);
  };
  const setCell = (pad: number, step: number, value: number, key: string) => {
    if (value === 0 && pattern.rows[pad][step] > 0) fadeOut(pad, step);
    setStep(pad, step, value, key);
  };
  const lastCol = useRef(-1);

  // Highlight the step being played.
  useFrame(() => {
    const el = grid.current;
    if (!el) return;
    const playing = !!engine?.isPlaying && engine.playMode === 'pattern';
    const col = playing ? Math.floor((engine!.position % patternTicks(pattern)) / STEP_TICKS) : -1;
    if (col === lastCol.current) return;
    el.querySelectorAll('.step.now').forEach((n) => n.classList.remove('now'));
    if (col >= 0) el.querySelectorAll(`.step[data-step="${col}"]`).forEach((n) => n.classList.add('now'));
    lastCol.current = col;
  });

  if (!drums) return null;
  // A sound taken out of the rack still shows while this pattern uses it (a beat set or a recording can).
  const used = new Set(pattern.rows.flatMap((row, i) => (row.some((v) => v > 0) || notesOf(pattern, padNoteKey(i)).length ? [i] : [])));
  const visible = drums.pads.map((_, i) => i).filter((i) => !drums.pads[i].hidden || used.has(i));

  const playing = allPlaying(project);

  const onCellDown = (e: React.PointerEvent, pad: number, step: number) => {
    if (e.button !== 0 && e.button !== 2) return;
    // Left button paints (or erases, starting on a lit step); the right button always erases.
    const value = e.button === 2 || pattern.rows[pad][step] > 0 ? 0 : DEFAULT_VELOCITY;
    paint.current = { value, key: `paint-${++gesture}` };
    setCell(pad, step, value, paint.current.key);
    if (value > 0 && !engine?.isPlaying) engine?.previewPad(pad, value / 127);
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };
  const onCellEnter = (e: React.PointerEvent, pad: number, step: number) => {
    if ((e.buttons !== 1 && e.buttons !== 2) || !paint.current) return;
    if ((pattern.rows[pad][step] > 0) === (paint.current.value > 0)) return;
    setCell(pad, step, paint.current.value, paint.current.key);
  };
  const onCellWheel = (e: React.WheelEvent, pad: number, step: number) => {
    const v = pattern.rows[pad][step];
    if (v <= 0) return;
    setStep(pad, step, Math.min(127, Math.max(1, v - Math.sign(e.deltaY) * 8)), `vel-${pad}-${step}`);
  };
  /** Right-click removes a step (done on pointer down, so a right-drag erases a run). */
  const onCellMenu = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div className="rack" onPointerUp={() => { paint.current = null; }}>
      <div className="rack-head">
        <div className="field" style={{ paddingRight: 4 }}>
          <label>Pattern</label>
          {renaming ? (
            <input
              autoFocus
              defaultValue={pattern.name}
              aria-label="Pattern name"
              style={{ width: 140 }}
              onBlur={(e) => { renamePattern(pattern.id, e.target.value); setRenaming(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(false); }}
            />
          ) : (
            <select aria-label="Pattern" value={pattern.id} onChange={(e) => selectPattern(e.target.value)} style={{ maxWidth: 170 }}>
              {project.patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </div>
        <button className="btn small" onClick={newPattern} title="New empty pattern">New</button>
        <button className="btn small" onClick={duplicatePattern} title="Copy this pattern">Duplicate</button>
        <button className="btn small" onClick={() => setRenaming(true)} title="Rename this pattern">Rename</button>
        <button className="btn small" onClick={() => deletePattern(pattern.id)} title="Delete this pattern and its clips">Delete</button>
        <div className="sep" />
        <button
          className={`btn small mute-all${playing ? '' : ' on'}`}
          onClick={toggleMuteAll}
          title={playing ? 'Mute every channel in the rack. Then turn them back on one at a time.' : 'Play every channel: clears all mutes and solos'}
          data-testid="mute-all"
        >{playing ? 'Mute all' : 'Play all'}</button>
        <div className="sep" />
        <div className="field">
          <label>Steps</label>
          <select aria-label="Pattern length" value={pattern.steps} onChange={(e) => setPatternLength(Number(e.target.value))}>
            {PATTERN_LENGTHS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <Knob target={`pattern:${pattern.id}.swing`} label="Swing" size={26} compact />
        <span className="num" style={{ color: 'var(--text-3)', fontSize: 11, width: 34 }}>{pattern.swing}%</span>
        <button className="btn small" onClick={clearPattern} title="Remove every drum step in this pattern (piano roll notes stay)">Clear</button>
        {(() => {
          const hint = session.playMode === 'song' ? 'Song mode: switch to Pattern to loop this pattern' : 'Click or drag to add steps, right-click or right-drag to remove, scroll a step for velocity. Right-click a name for fills and remove';
          return <span className="hint-right" title={hint}>{hint}</span>;
        })()}
      </div>

      <div className={`rack-grid${rackDrop.over ? ' drop' : ''}`} ref={grid} style={{ ['--steps' as string]: pattern.steps }} data-testid="rack" {...rackDrop.props}>
        {visible.map((pad) => {
          const sound = kit?.sounds.get(drums.pads[pad].soundId);
          return (
            <div className={`rack-row${padAudible(project, pad) ? '' : ' muted'}`} key={pad}>
              <div className="rack-side">
                <RackName pad={pad} name={sound?.name} selected={selKey === padNoteKey(pad)} notes={notesOf(pattern, padNoteKey(pad)).length} fx={drums.pads[pad].effects?.length ?? 0} />
                <MuteSolo name={sound?.name ?? `Sound ${pad + 1}`} on={!drums.pads[pad].mute && !drums.mute} solo={!!drums.pads[pad].solo} toggle={(key) => togglePad(pad, key)} testId={`rack-solo-${pad + 1}`} />
                <Knob target={`pad:drums.${pad}.gain`} label="Level" size={20} compact />
              </div>
              <div className="steps">
                {pattern.rows[pad].map((v, step) => (
                  <div
                    key={step}
                    className={`step${v > 0 ? ' on' : fading.has(`${pad}-${step}`) ? ' out' : ''}${Math.floor(step / 4) % 2 ? ' alt' : ''}`}
                    data-step={step}
                    data-testid={`step-${pad + 1}-${step + 1}`}
                    style={v > 0 ? { ['--vel' as string]: 0.35 + 0.65 * (v / 127) } : undefined}
                    title={v > 0 ? `Step ${step + 1}: velocity ${v}` : `Step ${step + 1}`}
                    onPointerDown={(e) => onCellDown(e, pad, step)}
                    onPointerEnter={(e) => onCellEnter(e, pad, step)}
                    onWheel={(e) => onCellWheel(e, pad, step)}
                    onContextMenu={onCellMenu}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {instruments.map((ch) => <InstrumentRow key={ch.id} ch={ch} audible={channelAudible(project, ch)} pattern={pattern} selected={selKey === ch.id} />)}
        <div className="rack-row add-row">
          <button className="btn small ghost" onClick={addChannelMenu} data-testid="add-channel" title="Add an instrument channel (synth, piano, guitar, bass). Or drag a preset here from the sidebar.">
            <Glyph name="plus" size={12} /> Add channel
          </button>
        </div>
      </div>
    </div>
  );
}

/** Right-click on a drum sound's name: fill its row, clear it, duplicate it, or remove it from the rack. */
function padRowMenu(e: React.MouseEvent, pad: number, name: string): void {
  const row = e.currentTarget as HTMLElement;
  const p = history.get();
  const stepsPerBar = Math.max(1, Math.round(ticksPerBar(p.timeSignature) / STEP_TICKS));
  const pat = currentPattern(p);
  const hasSteps = pat.rows[pad]?.some((v) => v > 0) || notesOf(pat, padNoteKey(pad)).length > 0;
  openMenu(e.clientX, e.clientY, [
    ...fillChoices(stepsPerBar).map((f) => ({ label: f.label, action: () => fillPadRow(pad, f.every, f.label) })),
    ...(hasSteps ? [{ label: 'Clear this row', action: () => clearPadInPattern(pad) }] : []),
    { label: 'Duplicate', action: () => duplicateDrumSound(pad) },
    { label: 'Remove from rack', action: () => leaveRow({ currentTarget: row } as unknown as React.SyntheticEvent, () => removePadFromRack(pad)) },
  ], name);
}

function RackName({ pad, name, selected, notes, fx }: { pad: number; name?: string; selected: boolean; notes: number; fx: number }) {
  const { over, props: dropProps } = usePadDrop(pad);
  return (
    <button
      className={`rack-name${over ? ' drop' : ''}${name ? '' : ' missing'}${selected ? ' selected' : ''}`}
      title={name ? `Click to preview and select ${name}. Double-click: piano roll (play it at any pitch). Right-click: fill the row (every bar, beat or 8th), clear, duplicate or remove it. Drop a sample or an effect here.` : 'This sample is missing. Import it again or load another sound.'}
      onPointerDown={(e) => { if (e.button === 0) { engine?.previewPad(pad, 0.85); selectPad(pad); } }}
      onDoubleClick={() => openPianoRoll(padNoteKey(pad))}
      onContextMenu={(e) => { e.preventDefault(); padRowMenu(e, pad, name ?? `Sound ${pad + 1}`); }}
      data-testid={`rack-name-${pad + 1}`}
      {...dropProps}
    >
      <span className="num">{pad + 1}</span>{name ?? 'Missing'}
      {notes > 0 && <span className="badge" title={`${notes} piano roll notes`}><Glyph name="note" size={10} /></span>}
      {fx > 0 && (
        <span
          className="badge fx"
          title={`${fx} effect${fx > 1 ? 's' : ''} on this sound. Click to edit them.`}
          onPointerDown={(e) => { e.stopPropagation(); selectPad(pad); openShaper('effects'); }}
        >FX</span>
      )}
    </button>
  );
}

function channelIcon(ch: InstrumentChannel): IconName {
  if (ch.kind === 'synth') return /pad|air|swell|strings|nebula|drift|shimmer/i.test(ch.presetName ?? '') ? 'cloud' : 'wave';
  if (ch.kind === 'violet') return 'violet';
  if (ch.instrumentId.startsWith('guitar')) return 'guitar';
  if (ch.instrumentId === 'bass-guitar') return 'bass';
  return 'piano';
}

/** A row's mute light and solo button. */
function MuteSolo({ name, on, solo, toggle, testId }: { name: string; on: boolean; solo: boolean; toggle: (key: 'mute' | 'solo') => void; testId: string }) {
  return (
    <>
      <button
        className={`led${on ? ' on' : ''}`}
        aria-pressed={on}
        aria-label={`${name} on`}
        title={on ? 'Click to mute this channel' : 'Muted. Click to unmute.'}
        onClick={() => toggle('mute')}
      />
      <button
        className={`ms solo${solo ? ' on' : ''}`}
        aria-pressed={solo}
        aria-label={`Solo ${name}`}
        title={solo ? 'Stop soloing' : 'Solo: hear only this channel. Solo more to hear them together.'}
        onClick={() => toggle('solo')}
        data-testid={testId}
      >S</button>
    </>
  );
}

/** An instrument channel's row: name, mute light, solo, and a small picture of its notes. */
function InstrumentRow({ ch, audible, pattern, selected }: { ch: InstrumentChannel; audible: boolean; pattern: Pattern; selected: boolean }) {
  const renaming = useSession().renamingChannel === ch.id;
  const setRenaming = (on: boolean) => setSession({ renamingChannel: on ? ch.id : null });
  const drop = useDropTarget(
    (p) => p.kind === 'synth-preset' || p.kind === 'violet-preset' || p.kind === 'instrument' || p.kind === 'fx-preset',
    (p) => {
      // A sound dropped on a row replaces that channel's sound; its notes and mixer settings stay.
      if (p.kind === 'synth-preset') swapSound(ch.id, { synth: p.preset });
      if (p.kind === 'violet-preset') swapSound(ch.id, { violet: p.preset });
      if (p.kind === 'instrument') swapSound(ch.id, { instrument: p.preset });
      if (p.kind === 'fx-preset') { selectChannel(ch.id); addFxPreset(ch.id, p.preset); openShaper('effects'); }
    },
  );
  const len = patternTicks(pattern);
  const notes = notesOf(pattern, ch.id);
  const pitches = notes.map((n) => n.pitch);
  const lo = Math.min(...pitches, 60), hi = Math.max(...pitches, 61);
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    const row = e.currentTarget as HTMLElement;
    openMenu(e.clientX, e.clientY, [
      ...(ch.kind === 'violet' ? [{ label: 'Open Violet (F10)', action: () => openViolet(ch.id) }] : []),
      { label: 'Rename (F2)', action: () => setRenaming(true) },
      { label: 'Duplicate', action: () => duplicateChannel(ch.id) },
      { label: 'Delete channel', action: () => leaveRow({ currentTarget: row } as unknown as React.SyntheticEvent, () => deleteChannel(ch.id)) },
    ], ch.name);
  };
  return (
    <div className={`rack-row synth-row${selected ? ' selected' : ''}${audible ? '' : ' muted'}${drop.over ? ' drop' : ''}`} data-testid={`channel-${ch.id}`} {...drop.props}>
      <div className="rack-side">
        {renaming ? (
          <input
            autoFocus
            className="rack-rename"
            defaultValue={ch.name}
            aria-label="Channel name"
            onBlur={(e) => { renameChannel(ch.id, e.target.value); setRenaming(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(false); }}
          />
        ) : (
          <button
            className={`rack-name${selected ? ' selected' : ''}`}
            onClick={() => selectChannel(ch.id)}
            onDoubleClick={() => openPianoRoll(ch.id)}
            onContextMenu={menu}
            title={`${ch.name}${ch.presetName && ch.presetName !== ch.name ? ` (${ch.presetName})` : ''}. Click to select (your keyboard plays it), double-click for the piano roll, F2 to rename, right-click to rename, duplicate or delete.`}
            data-testid={`channel-name-${ch.id}`}
          >
            <Glyph name={channelIcon(ch)} size={13} />{ch.name}
          </button>
        )}
        <MuteSolo name={ch.name} on={!ch.mute} solo={ch.solo} toggle={(key) => toggleChannel(ch.id, key)} testId={`channel-solo-${ch.id}`} />
        <Knob target={`channel:${ch.id}.volume`} label="Volume" size={20} compact />
      </div>
      <div
        className="roll-preview"
        style={{ width: pattern.steps * 24 - 2 }}
        onClick={() => openPianoRoll(ch.id)}
        onContextMenu={menu}
        title={notes.length ? `${notes.length} notes. Click to edit in the piano roll.` : 'No notes yet. Click to open the piano roll.'}
        data-testid={`roll-preview-${ch.id}`}
      >
        {notes.map((n) => (
          <i key={n.id} style={{ left: `${(n.start / len) * 100}%`, width: `${Math.max(0.6, (n.length / len) * 100)}%`, top: `${4 + (1 - (n.pitch - lo) / (hi - lo)) * 16}px` }} />
        ))}
        {!notes.length && <span className="roll-empty">Piano roll: click to add notes</span>}
      </div>
    </div>
  );
}

/** The menu behind "+": every kind of channel you can add. */
export function addChannelMenu(e: React.MouseEvent): void {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  addChannelMenuAt(r.left, r.bottom + 4);
}

export function addChannelMenuAt(x: number, y: number): void {
  const drums = history.get().channels.find((c): c is DrumChannel => c.kind === 'drums');
  const removed = drums ? drums.pads.flatMap((p, i) => (p.hidden ? [i] : [])) : [];
  openMenu(x, y, [
    { label: 'Violet (synth with knobs)', action: () => { if (addChannel({ kind: 'violet' })) setSession({ violetOpen: true }); } },
    { label: 'Synth (empty)', action: () => addChannel({ kind: 'synth' }) },
    ...INSTRUMENT_CATEGORIES.flatMap((cat) => INSTRUMENTS.filter((i) => i.category === cat)
      .map((i, n) => ({ label: i.name, action: () => addInstrument(i), ...(n === 0 ? { section: cat } : {}) }))),
    // Drum sounds that aren't in the rack; each one is an MPK pad.
    ...removed.map((pad, n) => ({ ...(n === 0 ? { section: 'Drum sounds' } : {}), label: `Drum: ${kit?.sounds.get(drums!.pads[pad].soundId)?.name ?? `Sound ${pad + 1}`}`, action: () => { addDrumSound(pad); } })),
  ], 'Add a channel');
}
