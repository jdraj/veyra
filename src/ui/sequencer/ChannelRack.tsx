import { useRef, useState } from 'react';
import { currentPattern, PATTERN_LENGTHS, patternTicks, STEP_TICKS, type DrumChannel } from '../../project/model';
import { clearPattern, deletePattern, duplicatePattern, newPattern, openPadMenu, padDropHandlers, renamePattern, selectPattern, setPatternLength, setStep } from '../actions';
import { openMenu } from '../components/ContextMenu';
import { Knob } from '../components/Knob';
import { useFrame } from '../components/useFrame';
import { engine, kit, setSession, useProject, useSession } from '../state';
import { useLibrary } from '../library';
import type { Pattern, SynthChannel } from '../../project/model';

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
  const synth = project.channels.find((c): c is SynthChannel => c.kind === 'synth');
  const [showAll, setShowAll] = useState(false);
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
        <button className="btn small" onClick={clearPattern} title="Remove every drum step in this pattern (synth notes stay)">Clear</button>
        <span className="hint-right">
          {session.playMode === 'song' ? 'Song mode: switch to Pattern to loop this pattern' : 'Click to add steps, drag to paint, scroll a step for velocity. Drop a sample on a name to load it'}
        </span>
        <button className="btn small ghost" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer rows' : 'Show all 16'}</button>
      </div>

      <div className="rack-grid" ref={grid} style={{ ['--steps' as string]: pattern.steps }} data-testid="rack">
        {visible.map((pad) => {
          const sound = kit?.sounds.get(drums.pads[pad].soundId);
          return (
            <div className="rack-row" key={pad}>
              <RackName pad={pad} name={sound?.name} />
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
        {synth && <SynthRow ch={synth} pattern={pattern} />}
      </div>
    </div>
  );
}

function RackName({ pad, name }: { pad: number; name?: string }) {
  const [over, setOver] = useState(false);
  return (
    <button
      className={`rack-name${over ? ' drop' : ''}${name ? '' : ' missing'}`}
      title={name ? `Preview ${name}. Right-click to load a sample, or drop one here.` : 'This sample is missing. Import it again or load another sound.'}
      onPointerDown={(e) => { if (e.button === 0) engine?.triggerPad(pad, 0.85); }}
      onContextMenu={(e) => openPadMenu(e, pad)}
      data-testid={`rack-name-${pad + 1}`}
      {...padDropHandlers(pad, setOver)}
    >
      <span className="num">{pad + 1}</span>{name ?? 'Missing'}
    </button>
  );
}

/** The synth's row: a small picture of its notes. Click to open the piano roll. */
function SynthRow({ ch, pattern }: { ch: SynthChannel; pattern: Pattern }) {
  const len = patternTicks(pattern);
  const pitches = pattern.notes.map((n) => n.pitch);
  const lo = Math.min(...pitches, 60), hi = Math.max(...pitches, 61);
  return (
    <div className="rack-row synth-row">
      <button className="rack-name" onClick={() => setSession({ dock: 'piano' })} title="Open the piano roll for this pattern">
        <span className="num">~</span>{ch.name}
      </button>
      <span style={{ width: 20 }} />
      <div
        className="roll-preview"
        style={{ width: pattern.steps * 24 - 2 }}
        onClick={() => setSession({ dock: 'piano' })}
        title={pattern.notes.length ? `${pattern.notes.length} notes. Click to edit in the piano roll.` : 'No notes yet. Click to open the piano roll.'}
        data-testid="synth-row"
      >
        {pattern.notes.map((n) => (
          <i key={n.id} style={{ left: `${(n.start / len) * 100}%`, width: `${Math.max(0.6, (n.length / len) * 100)}%`, top: `${4 + (1 - (n.pitch - lo) / (hi - lo)) * 16}px` }} />
        ))}
        {!pattern.notes.length && <span style={{ position: 'absolute', left: 8, top: 5, fontSize: 11, color: 'var(--text-3)' }}>Piano roll: click to add notes</span>}
      </div>
    </div>
  );
}
