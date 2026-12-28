import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { noteName } from '../../midi/messages';
import { currentPattern, notesOf, patternTicks, type Note, type Project } from '../../project/model';
import { inScale, ROOT_NAMES, SCALES, type ScaleId } from '../../project/scales';
import { PPQ, ticksPerBar, ticksPerBeat } from '../../engine/transport/timing';
import { addNote, addNotes, clearNotes, deleteNotes, fitPitch, patchNotes, quantizePatternNotes, selectPattern, setKey } from '../actions';
import { useFrame } from '../components/useFrame';
import type { EngineEvent } from '../../engine/engine';
import { engine, history, noteOffLive, noteOnLive, setSession, toast, useActiveKey, useEngineEvent, useProject, useSession } from '../state';
import { copyNotes, pasteStart, placeClip, type NoteClip } from '../../project/noteClipboard';
import { Glyph } from '../components/icons';
import { setWritingContext } from '../../ai/writing';
import { clampBase, TYPING_BASE_DEFAULT, typingNote } from './typingKeys';

/**
 * The piano roll: the synth notes of the selected pattern.
 * Click empty space to add a note (then drag to place it), drag a note to
 * move it, drag its right edge to resize, right-click to delete.
 * Ctrl-drag (or the Select tool) draws a box to select several notes;
 * Ctrl+C / Ctrl+V copy and paste them, and pasted notes stay selected so
 * the group can be dragged straight away.
 * Rows in the song's scale are lighter; "Snap to scale" keeps notes in key.
 */

const LOW = 24; // C1
const HIGH = 107; // B7
const ROW_H = 13;
const STEP_W = 26; // pixels per 16th note
const KEYS_W = 52;
const EDGE = 6; // pixels at a note's right end that resize instead of move

export const GRID_OPTIONS = [
  { label: '1/4', ticks: PPQ },
  { label: '1/8', ticks: PPQ / 2 },
  { label: '1/16', ticks: PPQ / 4 },
  { label: '1/32', ticks: PPQ / 8 },
  { label: 'Off', ticks: 0 },
];

const pxPerTick = STEP_W / (PPQ / 4);
const rowY = (pitch: number) => (HIGH - pitch) * ROW_H;
const BLACK = new Set([1, 3, 6, 8, 10]);

type Drag =
  | { kind: 'move'; x0: number; y0: number; key: string; origin: Map<string, { start: number; pitch: number }>; lastPreview: number }
  | { kind: 'resize'; x0: number; key: string; origin: Map<string, number> }
  | { kind: 'box'; x0: number; y0: number; base: Set<string>; moved: boolean };

let gestureId = 0;
/** The note clipboard outlives the window, so notes can be pasted into another channel or pattern. */
let clipboard: NoteClip | null = null;
let lastPasteAt: number | null = null;

export function PianoRoll() {
  const project = useProject();
  const session = useSession();
  const pattern = currentPattern(project);
  const channelKey = useActiveKey();
  const notesNow = notesOf(pattern, channelKey);
  const curNotes = () => notesOf(currentPattern(history.get()), channelKey);
  const len = patternTicks(pattern);
  const width = len * pxPerTick;
  const height = (HIGH - LOW + 1) * ROW_H;

  const scroller = useRef<HTMLDivElement>(null);
  const gridCanvas = useRef<HTMLCanvasElement>(null);
  const keysCanvas = useRef<HTMLCanvasElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The AI assistant can work on just the selected notes.
  useEffect(() => { setWritingContext({ selectedNoteIds: [...selected] }); }, [selected]);
  useEffect(() => () => setWritingContext({ selectedNoteIds: [] }), []);
  const [hoverPitch, setHoverPitch] = useState<number | null>(null);
  // Notes being held (computer keyboard, MPK or on-screen keys) light up on the keys and across their row.
  const [sounding, setSounding] = useState<number[]>([]);
  useEngineEvent(useCallback((e: EngineEvent) => { if (e.type === 'notes') setSounding([...new Set(e.notes)]); }, []));
  const [tool, setTool] = useState<'draw' | 'select'>('draw');
  const [typing, setTypingState] = useState(() => localStorage.getItem('veyra.typingKeys') !== 'off');
  const setTyping = (on: boolean) => { setTypingState(on); try { localStorage.setItem('veyra.typingKeys', on ? 'on' : 'off'); } catch { /* ignore */ } };
  const [typingBase, setTypingBase] = useState(TYPING_BASE_DEFAULT);
  const held = useRef(new Map<string, number>());
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [hasClip, setHasClip] = useState(clipboard !== null);
  const lastLength = useRef(PPQ / 2);
  const drag = useRef<Drag | null>(null);
  const keyDown = useRef<number | null>(null);
  const grid = session.noteGrid;

  // Start scrolled to the middle of the keyboard (around C4).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = rowY(72) - 20;
  }, []);

  // Selection belongs to a pattern; drop ids that no longer exist.
  useEffect(() => {
    setSelected((sel) => {
      const ids = new Set(notesNow.map((n) => n.id));
      const next = new Set([...sel].filter((id) => ids.has(id)));
      return next.size === sel.size ? sel : next;
    });
  }, [notesNow]);

  useEffect(() => {
    const ghosts = Object.entries(pattern.notes).filter(([k]) => k !== channelKey).flatMap(([, v]) => v);
    drawGrid(gridCanvas.current, width, height, project, notesNow, ghosts, len, grid, selected);
  }, [project, pattern, notesNow, channelKey, len, width, height, grid, selected]);
  useEffect(() => {
    drawKeys(keysCanvas.current, height, project, hoverPitch, sounding);
  }, [project.key, height, hoverPitch, sounding]);

  useFrame(() => {
    const el = playhead.current;
    if (!el) return;
    const on = !!engine?.isPlaying && engine.playMode === 'pattern';
    el.style.display = on ? 'block' : 'none';
    if (on) el.style.transform = `translateX(${(engine!.position % len) * pxPerTick}px)`;
  });

  const snap = (tick: number) => (grid > 0 ? Math.floor(tick / grid) * grid : Math.round(tick));
  const snapDelta = (d: number) => (grid > 0 ? Math.round(d / grid) * grid : Math.round(d));
  const pointAt = (e: { clientX: number; clientY: number }) => {
    const r = gridCanvas.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return { x, y, tick: x / pxPerTick, pitch: HIGH - Math.floor(y / ROW_H) };
  };
  const noteAt = (x: number, y: number): Note | undefined =>
    [...notesNow].reverse().find((n) => {
      const nx = n.start * pxPerTick, ny = rowY(n.pitch);
      return x >= nx && x <= nx + Math.max(4, n.length * pxPerTick) && y >= ny && y < ny + ROW_H;
    });

  const preview = (pitch: number, velocity = 0.75) => {
    if (engine?.isPlaying) return;
    engine?.noteOn(pitch, velocity);
    setTimeout(() => engine?.noteOff(pitch), 180);
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const pt = pointAt(e);
    if (pt.pitch < LOW || pt.pitch > HIGH || pt.tick < 0 || pt.tick >= len) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const key = `roll-${++gestureId}`;
    let hit = noteAt(pt.x, pt.y);
    let sel = selected;
    if (!hit && (tool === 'select' || e.ctrlKey || e.metaKey || e.shiftKey)) {
      // Box select: Shift or Ctrl adds to what is already selected.
      const base = e.shiftKey || e.ctrlKey || e.metaKey ? new Set(selected) : new Set<string>();
      drag.current = { kind: 'box', x0: pt.x, y0: pt.y, base, moved: false };
      setSelected(base);
      return;
    }
    if (!hit) {
      const start = snap(pt.tick);
      const id = addNote({ pitch: pt.pitch, start, length: Math.min(lastLength.current, len - start), velocity: 100 }, key);
      hit = curNotes().find((n) => n.id === id);
      if (!hit) return;
      sel = new Set([id]);
      preview(hit.pitch);
    } else if (e.shiftKey || e.ctrlKey) {
      sel = new Set(selected);
      if (sel.has(hit.id)) sel.delete(hit.id); else sel.add(hit.id);
    } else if (!selected.has(hit.id)) {
      sel = new Set([hit.id]);
      preview(hit.pitch, hit.velocity / 127);
    }
    setSelected(sel);
    if (!sel.has(hit.id)) return;
    const notes = curNotes().filter((n) => sel.has(n.id));
    const nx = hit.start * pxPerTick + hit.length * pxPerTick;
    if (pt.x >= nx - EDGE && hit.length * pxPerTick > EDGE * 2) {
      drag.current = { kind: 'resize', x0: pt.x, key, origin: new Map(notes.map((n) => [n.id, n.length])) };
    } else {
      drag.current = { kind: 'move', x0: pt.x, y0: pt.y, key, origin: new Map(notes.map((n) => [n.id, { start: n.start, pitch: n.pitch }])), lastPreview: hit.pitch };
    }
  };

  const onMove = (e: React.PointerEvent) => {
    const pt = pointAt(e);
    const over = noteAt(pt.x, pt.y);
    const el = gridCanvas.current!;
    el.style.cursor = drag.current?.kind === 'box' ? 'crosshair' : !over && tool === 'select' ? 'default' : over && pt.x >= (over.start + over.length) * pxPerTick - EDGE ? 'ew-resize' : over ? 'grab' : 'crosshair';
    const pitch = pt.pitch >= LOW && pt.pitch <= HIGH ? pt.pitch : null;
    if (pitch !== hoverPitch) setHoverPitch(pitch);
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'box') {
      const x = Math.max(0, Math.min(width, pt.x)), y = Math.max(0, Math.min(height, pt.y));
      const r = { x: Math.min(d.x0, x), y: Math.min(d.y0, y), w: Math.abs(x - d.x0), h: Math.abs(y - d.y0) };
      if (!d.moved && r.w < 3 && r.h < 3) return;
      d.moved = true;
      setBox(r);
      const t0 = r.x / pxPerTick, t1 = (r.x + r.w) / pxPerTick;
      const pTop = HIGH - Math.floor(r.y / ROW_H), pBottom = HIGH - Math.floor((r.y + r.h) / ROW_H);
      const inside = notesNow.filter((n) => n.start < t1 && n.start + n.length > t0 && n.pitch <= pTop && n.pitch >= pBottom);
      setSelected(new Set([...d.base, ...inside.map((n) => n.id)]));
      return;
    }
    if (d.kind === 'resize') {
      const dt = snapDelta((pt.x - d.x0) / pxPerTick);
      const min = grid > 0 ? grid : 30;
      patchNotes([...d.origin].map(([id, l]) => ({ id, length: Math.max(min, l + dt) })), 'Resize note', d.key);
      const first = d.origin.values().next().value;
      if (first !== undefined) lastLength.current = Math.max(min, first + dt);
    } else {
      const dt = snapDelta((pt.x - d.x0) / pxPerTick);
      const dp = -Math.round((pt.y - d.y0) / ROW_H);
      const starts = [...d.origin.values()].map((o) => o.start);
      const pitches = [...d.origin.values()].map((o) => o.pitch);
      // Keep the whole selection inside the pattern and the keyboard.
      const ct = Math.max(-Math.min(...starts), Math.min(len - 1 - Math.max(...starts), dt));
      const cp = Math.max(LOW - Math.min(...pitches), Math.min(HIGH - Math.max(...pitches), dp));
      patchNotes([...d.origin].map(([id, o]) => ({ id, start: o.start + ct, pitch: o.pitch + cp })), 'Move notes', d.key);
      const lead = [...d.origin.values()][0];
      if (lead && cp !== 0 && fitPitch(project, lead.pitch + cp) !== d.lastPreview) {
        d.lastPreview = fitPitch(project, lead.pitch + cp);
        preview(d.lastPreview);
      }
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    setBox(null);
    if (d?.kind === 'move' && d.origin.size === 1) {
      const n = curNotes().find((x) => d.origin.has(x.id));
      if (n) lastLength.current = n.length;
    }
  };

  const onMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const pt = pointAt(e);
    const hit = noteAt(pt.x, pt.y);
    if (!hit) return;
    deleteNotes(selected.has(hit.id) ? [...selected] : [hit.id]);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!e.altKey) return;
    const pt = pointAt(e);
    const hit = noteAt(pt.x, pt.y);
    if (!hit) return;
    e.preventDefault();
    const ids = selected.has(hit.id) ? [...selected] : [hit.id];
    const notes = notesNow.filter((n) => ids.includes(n.id));
    const dv = -Math.sign(e.deltaY) * 8;
    patchNotes(notes.map((n) => ({ id: n.id, velocity: n.velocity + dv })), 'Change velocity', `vel-${ids.join(',')}`);
  };

  const copy = (cut = false): boolean => {
    const notes = notesNow.filter((n) => selected.has(n.id));
    const clip = copyNotes(notes, grid);
    if (!clip) return false;
    clipboard = clip;
    lastPasteAt = null;
    setHasClip(true);
    if (cut) deleteNotes(notes.map((n) => n.id));
    toast(`${cut ? 'Cut' : 'Copied'} ${notes.length} note${notes.length === 1 ? '' : 's'}`);
    return true;
  };
  /** Paste after the copied group (or the last paste); the pasted notes stay selected for dragging. */
  const paste = () => {
    if (!clipboard) return;
    const at = pasteStart(clipboard, lastPasteAt, len);
    const ids = addNotes(placeClip(clipboard, at), clipboard.notes.length > 1 ? 'Paste notes' : 'Paste note');
    lastPasteAt = at;
    setSelected(new Set(ids));
    // Bring the pasted group into view.
    const el = scroller.current;
    const x = at * pxPerTick;
    if (el && (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - KEYS_W - 40)) el.scrollLeft = Math.max(0, x - 40);
    el?.focus();
  };

  /** Scroll just far enough to see a note's row, so what you type lights up in view. */
  const revealPitch = (pitch: number) => {
    const el = scroller.current;
    if (!el || pitch < LOW || pitch > HIGH) return;
    const y = rowY(pitch);
    if (y < el.scrollTop) el.scrollTop = y - ROW_H;
    else if (y + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H * 2 - el.clientHeight;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const ids = [...selected];
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    // Typing keys: play notes from the computer keyboard (they also record, like the MPK).
    if (typing && !mod && !e.altKey) {
      if (e.code === 'Minus' || e.code === 'Equal') {
        e.preventDefault(); e.stopPropagation();
        releaseTyped();
        setTypingBase((b) => clampBase(b + (e.code === 'Minus' ? -12 : 12)));
        return;
      }
      const n = typingNote(e.code, typingBase);
      if (n !== null) {
        e.preventDefault(); e.stopPropagation();
        if (e.repeat || held.current.has(e.code)) return;
        held.current.set(e.code, n);
        revealPitch(n);
        noteOnLive(n, 0.8);
        return;
      }
    }
    if (mod && (k === 'c' || k === 'x' || k === 'v' || k === 'd')) {
      e.preventDefault();
      e.stopPropagation();
      if (k === 'c') copy();
      else if (k === 'x') copy(true);
      else if (k === 'v') paste();
      else if (copy()) paste(); // Ctrl+D: duplicate the selection after itself
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && ids.length) {
      e.preventDefault();
      deleteNotes(ids);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelected(new Set(notesNow.map((n) => n.id)));
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && ids.length) {
      e.preventDefault();
      const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1);
      const notes = notesNow.filter((n) => selected.has(n.id));
      if (notes.some((n) => n.pitch + d < LOW || n.pitch + d > HIGH)) return;
      patchNotes(notes.map((n) => ({ id: n.id, pitch: n.pitch + d })), 'Transpose notes');
    } else if (e.key === 'Escape') {
      setSelected(new Set());
    }
  };

  const onKeyUp = (e: React.KeyboardEvent) => {
    const n = held.current.get(e.code);
    if (n === undefined) return;
    held.current.delete(e.code);
    if (![...held.current.values()].includes(n)) noteOffLive(n);
  };
  const releaseTyped = () => {
    for (const n of new Set(held.current.values())) noteOffLive(n);
    held.current.clear();
  };

  const keyPitch = (e: React.PointerEvent) => {
    const r = keysCanvas.current!.getBoundingClientRect();
    return HIGH - Math.floor((e.clientY - r.top) / ROW_H);
  };
  const keyPress = (e: React.PointerEvent) => {
    const p = keyPitch(e);
    if (p < LOW || p > HIGH) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    keyDown.current = p;
    noteOnLive(p, 0.8);
  };
  const keyRelease = () => {
    if (keyDown.current !== null) noteOffLive(keyDown.current);
    keyDown.current = null;
  };

  return (
    <div className="roll">
      <div className="rack-head">
        <div className="field">
          <label>Pattern</label>
          <select aria-label="Pattern" value={pattern.id} onChange={(e) => selectPattern(e.target.value)} style={{ maxWidth: 160 }}>
            {project.patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="sep" />
        <div className="field">
          <label>Key</label>
          <select aria-label="Key" value={project.key.root} onChange={(e) => setKey({ root: Number(e.target.value) })}>
            {ROOT_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
          </select>
          <select aria-label="Scale" value={project.key.scale} onChange={(e) => setKey({ scale: e.target.value as ScaleId })}>
            {SCALES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <button
          className={`btn small${project.key.snapToScale ? ' on' : ''}`}
          aria-pressed={project.key.snapToScale}
          onClick={() => setKey({ snapToScale: !project.key.snapToScale })}
          title="New and moved notes stay in the key"
        >Snap to scale</button>
        <div className="sep" />
        <div className="field">
          <label>Grid</label>
          <select aria-label="Grid" value={grid} onChange={(e) => setSession({ noteGrid: Number(e.target.value) })} title="Snap for drawing, and quantize for recording">
            {GRID_OPTIONS.map((g) => <option key={g.label} value={g.ticks}>{g.label}</option>)}
          </select>
        </div>
        <div className="seg tool-seg" role="group" aria-label="Tool">
          <button className={tool === 'draw' ? 'on' : ''} aria-pressed={tool === 'draw'} onClick={() => setTool('draw')} title="Draw: click to add notes (Ctrl-drag still draws a selection box)">
            <Glyph name="pencil" size={12} /> Draw
          </button>
          <button className={tool === 'select' ? 'on' : ''} aria-pressed={tool === 'select'} onClick={() => setTool('select')} title="Select: drag a box around notes">
            <Glyph name="select" size={12} /> Select
          </button>
        </div>
        <button className="btn small" onClick={() => { copy(); scroller.current?.focus(); }} disabled={!selected.size} title="Copy the selected notes (Ctrl+C)">Copy</button>
        <button className="btn small" onClick={paste} disabled={!hasClip} title="Paste after the copied notes; they stay selected so you can drag them (Ctrl+V)">Paste</button>
        <div className="sep" />
        <button className="btn small" onClick={quantizePatternNotes} title="Snap every note in this pattern to the grid">Quantize</button>
        <button className={`btn small${typing ? ' on' : ''}`} aria-pressed={typing} data-testid="typing-keys"
          onClick={() => { setTyping(!typing); scroller.current?.focus(); }}
          title={`Typing keys: play notes from your computer keyboard while the piano roll is focused (click the notes area). Z X C V... is one octave (S D G H J are the black keys), Q W E R... the octave above. - and = change octave. Notes record like the MPK.`}>
          <Glyph name="keys" size={12} /> Typing {typing ? `(Z = ${noteName(typingBase)})` : 'off'}
        </button>
        <button className="btn small" onClick={clearNotes} title="Remove this channel's notes in this pattern" disabled={!notesNow.length}>Clear notes</button>
        <span className="hint-right">
          {session.playMode === 'song'
            ? 'Song mode: switch to Pattern to loop and record this pattern'
            : tool === 'select'
              ? 'Drag a box to select, drag a selected note to move the group. Ctrl+C / Ctrl+V: copy and paste'
              : 'Click to add, drag to move, right-click to delete. Ctrl-drag: box select. Ctrl+C / V: copy, paste'}
        </span>
      </div>
      <div className="roll-scroll" ref={scroller} tabIndex={0} onKeyDown={onKey} onKeyUp={onKeyUp} onBlur={releaseTyped} data-testid="piano-roll">
        <div className="roll-inner" style={{ width: KEYS_W + width, height }}>
          <canvas
            ref={keysCanvas}
            className="roll-keys"
            style={{ width: KEYS_W, height }}
            onPointerDown={keyPress}
            onPointerUp={keyRelease}
            onPointerCancel={keyRelease}
            aria-label="Piano keys"
          />
          <div className="roll-grid" style={{ width, height }}>
            <canvas
              ref={gridCanvas}
              style={{ width, height }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerLeave={() => setHoverPitch(null)}
              onContextMenu={onMenu}
              onWheel={onWheel}
              data-testid="piano-grid"
            />
            {sounding.filter((p) => p >= LOW && p <= HIGH).map((p) => <div key={p} className="roll-sounding" data-pitch={p} style={{ top: rowY(p), height: ROW_H }} />)}
            {box && <div className="roll-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
            <div className="roll-playhead" ref={playhead} />
          </div>
        </div>
      </div>
    </div>
  );
}

function setupCanvas(c: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!c) return null;
  const dpr = window.devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext('2d');
  g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

function drawGrid(c: HTMLCanvasElement | null, w: number, h: number, p: Project, notes: Note[], ghosts: Note[], len: number, grid: number, selected: Set<string>) {
  const g = setupCanvas(c, w, h);
  if (!g) return;
  const { root, scale } = p.key;
  for (let pitch = LOW; pitch <= HIGH; pitch++) {
    const y = rowY(pitch);
    const pc = ((pitch % 12) + 12) % 12;
    g.fillStyle = inScale(pitch, root, scale) ? (pc === root ? '#2b2740' : '#22222c') : '#17171e';
    g.fillRect(0, y, w, ROW_H);
    g.fillStyle = pc === 0 ? '#34343f' : '#1d1d26';
    g.fillRect(0, y + ROW_H - 1, w, 1);
  }
  const beat = ticksPerBeat(p.timeSignature);
  const bar = ticksPerBar(p.timeSignature);
  const fine = grid > 0 ? grid : PPQ / 4;
  for (let t = 0; t <= len; t += fine) {
    g.fillStyle = t % bar === 0 ? '#44444f' : t % beat === 0 ? '#2e2e3b' : '#1f1f29';
    g.fillRect(Math.round(t * pxPerTick), 0, 1, h);
  }
  // Other channels' notes, faintly, so parts can be lined up (FL calls these ghost notes).
  g.fillStyle = 'rgba(244,244,247,0.09)';
  for (const n of ghosts) g.fillRect(n.start * pxPerTick, rowY(n.pitch) + 2, Math.max(2, n.length * pxPerTick - 1), ROW_H - 4);
  for (const n of notes) {
    const x = n.start * pxPerTick;
    const nw = Math.max(3, Math.min(n.length, len - n.start) * pxPerTick - 1);
    const y = rowY(n.pitch) + 1;
    const sel = selected.has(n.id);
    g.globalAlpha = 0.45 + 0.55 * (n.velocity / 127);
    g.fillStyle = sel ? '#b79cff' : '#8b5cf6';
    g.fillRect(x, y, nw, ROW_H - 2);
    g.globalAlpha = 1;
    if (sel) {
      g.strokeStyle = '#f4f4f7';
      g.strokeRect(x + 0.5, y + 0.5, nw - 1, ROW_H - 3);
    }
    if (nw > 30) {
      g.fillStyle = 'rgba(15,15,19,0.85)';
      g.font = '9px system-ui, sans-serif';
      g.fillText(noteName(n.pitch), x + 3, y + ROW_H - 4);
    }
  }
}

function drawKeys(c: HTMLCanvasElement | null, h: number, p: Project, hover: number | null, sounding: number[]) {
  const g = setupCanvas(c, KEYS_W, h);
  if (!g) return;
  g.font = '9px system-ui, sans-serif';
  for (let pitch = LOW; pitch <= HIGH; pitch++) {
    const y = rowY(pitch);
    const pc = pitch % 12;
    const black = BLACK.has(pc);
    const lit = pitch === hover || sounding.includes(pitch);
    g.fillStyle = lit ? '#8b5cf6' : black ? '#1b1b24' : '#d8d8e0';
    g.fillRect(0, y, KEYS_W, ROW_H);
    g.fillStyle = '#0f0f13';
    g.fillRect(0, y + ROW_H - 1, KEYS_W, 1);
    if (inScale(pitch, p.key.root, p.key.scale) && p.key.scale !== 'chromatic') {
      g.fillStyle = pc === p.key.root ? '#8b5cf6' : 'rgba(139,92,246,0.55)';
      g.fillRect(KEYS_W - 4, y + 2, 3, ROW_H - 4);
    }
    if (pc === 0) {
      g.fillStyle = '#3a3a48';
      g.fillText(noteName(pitch), 4, y + ROW_H - 3);
    }
  }
}
