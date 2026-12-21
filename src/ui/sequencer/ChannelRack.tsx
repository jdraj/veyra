import { useRef, useState } from 'react';
import { currentPattern, isInstrument, notesOf, padNoteKey, PATTERN_LENGTHS, patternTicks, STEP_TICKS, type DrumChannel, type InstrumentChannel } from '../../project/model';
import { INSTRUMENTS } from '../../packs/builtin';
import { addChannel, addInstrument, addStarterSet, deleteChannel, loadSynthPreset, duplicateChannel, openPianoRoll, renameChannel, selectChannel, selectPad, toggleChannel } from '../channels';
import { Glyph, type IconName } from '../components/icons';
import { useDropTarget } from '../components/drag';
import { clearPattern, deletePattern, duplicatePattern, newPattern, openPadMenu, renamePattern, usePadDrop, addBeatSet, selectPattern, setPatternLength, setStep } from '../actions';
import { openMenu } from '../components/ContextMenu';
import { Knob } from '../components/Knob';
import { useFrame } from '../components/useFrame';
import { engine, kit, setSession, useActiveKey, useProject, useSession } from '../state';
import { useLibrary } from '../library';
import type { Pattern } from '../../project/model';
import { addFxPreset } from '../shaping';
import { openShaper } from '../shaper/SoundShaper';

/**
 * The channel rack: one row per drum sound, one cell per 16th step.
 * Click to add or remove a step, drag to paint, scroll over a step to change
 * its velocity, right-click a step for velocity presets.
 */

const DEFAULT_VELOCITY = 100;
let gesture = 0;

export function ChannelRack() {
  const project = useProject();
  const session = useSession();
  useLibrary(); // re-render when samples are imported
  const pattern = currentPattern(project);
  const drums = project.channels.find((c): c is DrumChannel => c.kind === 'drums');
  const instruments = project.channels.filter(isInstrument);
  const selKey = useActiveKey();
  const [showAll, setShowAll] = useState(false);
  const rackDrop = useDropTarget(
    (p) => p.kind !== 'sound',
    (p) => {
      if (p.kind === 'synth-preset') loadSynthPreset(p.preset, true);
      else if (p.kind === 'instrument') addInstrument(p.preset);
      else if (p.kind === 'beat') addBeatSet(p.beat);
      else if (p.kind === 'set') addStarterSet(p.set);
    },
  );
  const [renaming, setRenaming] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const paint = useRef<{ value: number; key: string } | null>(null);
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
  const used = new Set(pattern.rows.flatMap((row, i) => (row.some((v) => v > 0) ? [i] : [])));
  const visible = drums.pads.map((_, i) => i).filter((i) => showAll || i < 8 || used.has(i));

  const onCellDown = (e: React.PointerEvent, pad: number, step: number) => {
    if (e.button !== 0) return;
    const value = pattern.rows[pad][step] > 0 ? 0 : DEFAULT_VELOCITY;
    paint.current = { value, key: `paint-${++gesture}` };
    setStep(pad, step, value, paint.current.key);
    if (value > 0 && !engine?.isPlaying) engine?.triggerPad(pad, value / 127);
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };
  const onCellEnter = (e: React.PointerEvent, pad: number, step: number) => {
    if (e.buttons !== 1 || !paint.current) return;
    setStep(pad, step, paint.current.value, paint.current.key);
  };
  const onCellWheel = (e: React.WheelEvent, pad: number, step: number) => {
    const v = pattern.rows[pad][step];
    if (v <= 0) return;
    setStep(pad, step, Math.min(127, Math.max(1, v - Math.sign(e.deltaY) * 8)), `vel-${pad}-${step}`);
  };
  const onCellMenu = (e: React.MouseEvent, pad: number, step: number) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, [
      { label: 'Accent (127)', action: () => setStep(pad, step, 127) },
      { label: 'Normal (100)', action: () => setStep(pad, step, 100) },
      { label: 'Soft (70)', action: () => setStep(pad, step, 70) },
      { label: 'Ghost (40)', action: () => setStep(pad, step, 40) },
      { label: 'Remove', action: () => setStep(pad, step, 0) },
    ], `Step ${step + 1} velocity`);
  };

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
        <div className="field">
          <label>Steps</label>
          <select aria-label="Pattern length" value={pattern.steps} onChange={(e) => setPatternLength(Number(e.target.value))}>
            {PATTERN_LENGTHS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <Knob target={`pattern:${pattern.id}.swing`} label="Swing" size={26} compact />
        <span className="num" style={{ color: 'var(--text-3)', fontSize: 11, width: 34 }}>{pattern.swing}%</span>
        <button className="btn small" onClick={clearPattern} title="Remove every drum step in this pattern (piano roll notes stay)">Clear</button>
        <span className="hint-right">
          {session.playMode === 'song' ? 'Song mode: switch to Pattern to loop this pattern' : 'Click to add steps, drag to paint, scroll a step for velocity. Drop a sample or an effect on a name'}
        </span>
        <button className="btn small ghost" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer rows' : 'Show all 16'}</button>
      </div>

      <div className={`rack-grid${rackDrop.over ? ' drop' : ''}`} ref={grid} style={{ ['--steps' as string]: pattern.steps }} data-testid="rack" {...rackDrop.props}>
        {visible.map((pad) => {
          const sound = kit?.sounds.get(drums.pads[pad].soundId);
          return (
            <div className="rack-row" key={pad}>
              <RackName pad={pad} name={sound?.name} selected={selKey === padNoteKey(pad)} notes={notesOf(pattern, padNoteKey(pad)).length} fx={drums.pads[pad].effects?.length ?? 0} />
              <Knob target={`pad:drums.${pad}.gain`} label="Level" size={20} compact />
              <div className="steps">
                {pattern.rows[pad].map((v, step) => (
                  <div
                    key={step}
                    className={`step${v > 0 ? ' on' : ''}${Math.floor(step / 4) % 2 ? ' alt' : ''}`}
                    data-step={step}
                    data-testid={`step-${pad + 1}-${step + 1}`}
                    style={v > 0 ? { ['--vel' as string]: 0.35 + 0.65 * (v / 127) } : undefined}
                    title={v > 0 ? `Step ${step + 1}: velocity ${v}` : `Step ${step + 1}`}
                    onPointerDown={(e) => onCellDown(e, pad, step)}
                    onPointerEnter={(e) => onCellEnter(e, pad, step)}
                    onWheel={(e) => onCellWheel(e, pad, step)}
                    onContextMenu={(e) => onCellMenu(e, pad, step)}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {instruments.map((ch) => <InstrumentRow key={ch.id} ch={ch} pattern={pattern} selected={selKey === ch.id} />)}
        <div className="rack-row add-row">
          <button className="btn small ghost" onClick={addChannelMenu} data-testid="add-channel" title="Add an instrument channel (synth, piano, guitar, bass). Or drag a preset here from the sidebar.">
            <Glyph name="plus" size={12} /> Add channel
          </button>
        </div>
      </div>
    </div>
  );
}

function RackName({ pad, name, selected, notes, fx }: { pad: number; name?: string; selected: boolean; notes: number; fx: number }) {
  const { over, props: dropProps } = usePadDrop(pad);
  return (
    <button
      className={`rack-name${over ? ' drop' : ''}${name ? '' : ' missing'}${selected ? ' selected' : ''}`}
      title={name ? `Click to preview and select ${name}. Double-click: piano roll (play it at any pitch). Right-click to load a sample, or drop one here.` : 'This sample is missing. Import it again or load another sound.'}
      onPointerDown={(e) => { if (e.button === 0) { engine?.triggerPad(pad, 0.85); selectPad(pad); } }}
      onDoubleClick={() => openPianoRoll(padNoteKey(pad))}
      onContextMenu={(e) => openPadMenu(e, pad)}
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
  if (ch.instrumentId.startsWith('guitar')) return 'guitar';
  if (ch.instrumentId === 'bass-guitar') return 'bass';
  return 'piano';
}

/** An instrument channel's row: mute light, name, and a small picture of its notes. */
function InstrumentRow({ ch, pattern, selected }: { ch: InstrumentChannel; pattern: Pattern; selected: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const drop = useDropTarget(
    (p) => (p.kind === 'synth-preset' && ch.kind === 'synth') || p.kind === 'fx-preset',
    (p) => {
      if (p.kind === 'synth-preset') { selectChannel(ch.id); loadSynthPreset(p.preset); }
      if (p.kind === 'fx-preset') { selectChannel(ch.id); addFxPreset(ch.id, p.preset); openShaper('effects'); }
    },
  );
  const len = patternTicks(pattern);
  const notes = notesOf(pattern, ch.id);
  const pitches = notes.map((n) => n.pitch);
  const lo = Math.min(...pitches, 60), hi = Math.max(...pitches, 61);
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, [
      { label: 'Piano roll', action: () => openPianoRoll(ch.id) },
      { label: 'Sound shaper (envelope, EQ, effects)', action: () => { selectChannel(ch.id); openShaper(); } },
      { label: 'Sound settings', action: () => { selectChannel(ch.id); setSession({ dock: 'instruments' }); } },
      { label: 'Rename', action: () => setRenaming(true) },
      { label: 'Duplicate', action: () => duplicateChannel(ch.id) },
      { label: 'Delete', action: () => deleteChannel(ch.id) },
    ], ch.name);
  };
  return (
    <div className={`rack-row synth-row${selected ? ' selected' : ''}${ch.mute ? ' muted' : ''}${drop.over ? ' drop' : ''}`} data-testid={`channel-${ch.id}`} {...drop.props}>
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
          title={`${ch.name}${ch.presetName && ch.presetName !== ch.name ? ` (${ch.presetName})` : ''}. Click to select (your keyboard plays it), double-click for the piano roll, right-click for more.`}
          data-testid={`channel-name-${ch.id}`}
        >
          <Glyph name={channelIcon(ch)} size={13} />{ch.name}
        </button>
      )}
      <button
        className={`led${ch.mute ? '' : ' on'}`}
        aria-pressed={!ch.mute}
        aria-label={`${ch.name} on`}
        title={ch.mute ? 'Muted. Click to unmute.' : 'Click to mute this channel'}
        onClick={() => toggleChannel(ch.id, 'mute')}
      />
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
  openMenu(x, y, [
    { label: 'Synth (empty)', action: () => addChannel({ kind: 'synth' }) },
    ...INSTRUMENTS.map((i) => ({ label: i.name, action: () => addInstrument(i) })),
  ], 'Add a channel');
}
