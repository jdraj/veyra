import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BeatSet, InstrumentPreset, StarterSet, SynthPreset, VioletPreset } from '../../packs/types';
import type { FxPreset } from '../../packs/effects';
import { Glyph, type IconName } from './icons';

/**
 * Dragging things out of the browser. The browser's own drag and drop shows a
 * flat, still picture, so Veyra draws its own: a small card that follows the
 * mouse and sways as you move it, as if you had picked it up. Drop targets
 * mark themselves with `useDropTarget` and light up while something they
 * accept is over them.
 */

export type DragPayload =
  | { kind: 'sound'; soundId: string }
  | { kind: 'synth-preset'; preset: SynthPreset }
  | { kind: 'violet-preset'; preset: VioletPreset }
  | { kind: 'instrument'; preset: InstrumentPreset }
  | { kind: 'beat'; beat: BeatSet }
  | { kind: 'set'; set: StarterSet }
  | { kind: 'fx-preset'; preset: FxPreset };

interface Target {
  accepts: (p: DragPayload) => boolean;
  drop: (p: DragPayload, x: number, y: number) => void;
  setOver: (over: boolean) => void;
}

interface DragState {
  payload: DragPayload;
  label: string;
  icon: IconName;
  phase: 'carry' | 'drop' | 'cancel';
  originX: number;
  originY: number;
}

const targets = new Map<string, Target>();
let current: DragState | null = null;
let overId: string | null = null;
const listeners = new Set<() => void>();
const pos = { x: 0, y: 0 };
let targetId = 0;

function setCurrent(s: DragState | null): void {
  current = s;
  listeners.forEach((fn) => fn());
}

export function useDragState(): DragState | null {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => current);
}

export function isDragging(): boolean {
  return !!current && current.phase === 'carry';
}

function targetAt(x: number, y: number): string | null {
  let el = document.elementFromPoint(x, y) as HTMLElement | null;
  while (el) {
    const id = el.dataset?.dropId;
    if (id && current && targets.get(id)?.accepts(current.payload)) return id;
    el = el.parentElement;
  }
  return null;
}

function setOver(id: string | null): void {
  if (id === overId) return;
  if (overId) targets.get(overId)?.setOver(false);
  overId = id;
  if (id) targets.get(id)?.setOver(true);
}

/**
 * Start a drag from a pointerdown. Nothing happens until the mouse has moved a
 * few pixels, so a plain click still previews the item.
 */
export function beginDrag(e: React.PointerEvent, payload: DragPayload, label: string, icon: IconName): void {
  if (e.button !== 0) return;
  const sx = e.clientX, sy = e.clientY;
  let started = false;
  const move = (ev: PointerEvent) => {
    pos.x = ev.clientX; pos.y = ev.clientY;
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      started = true;
      document.body.classList.add('dragging');
      setCurrent({ payload, label, icon, phase: 'carry', originX: sx, originY: sy });
    }
    setOver(targetAt(ev.clientX, ev.clientY));
  };
  const end = (ev: PointerEvent | null) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('keydown', key);
    if (!started) return;
    document.body.classList.remove('dragging');
    const id = ev ? targetAt(ev.clientX, ev.clientY) : null;
    setOver(null);
    if (id && current) {
      targets.get(id)?.drop(current.payload, ev!.clientX, ev!.clientY);
      setCurrent({ ...current, phase: 'drop' });
    } else if (current) {
      setCurrent({ ...current, phase: 'cancel' });
    }
    // Let the landing (or fly-back) animation play, then remove the ghost.
    setTimeout(() => { if (current && current.phase !== 'carry') setCurrent(null); }, 260);
    // The click that ends a drag should not also click what is under it.
    if (ev) {
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    }
  };
  const up = (ev: PointerEvent) => end(ev);
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') end(null); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('keydown', key);
}

/**
 * Make an element a drop target. Spread the returned props on it; `over` is
 * true while an accepted item hovers it.
 */
export function useDropTarget(accepts: (p: DragPayload) => boolean, drop: (p: DragPayload, x: number, y: number) => void): { over: boolean; props: { 'data-drop-id': string } } {
  const [over, setOverState] = useState(false);
  const id = useRef(`d${++targetId}`).current;
  const live = useRef({ accepts, drop });
  live.current = { accepts, drop };
  useEffect(() => {
    targets.set(id, { accepts: (p) => live.current.accepts(p), drop: (p, x, y) => live.current.drop(p, x, y), setOver: setOverState });
    return () => { targets.delete(id); };
  }, [id]);
  return { over, props: { 'data-drop-id': id } };
}

/** The card that follows the mouse. Mount once, near the root. */
export function DragGhost() {
  const drag = useDragState();
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!drag || drag.phase !== 'carry') return;
    // A damped spring: moving sideways tilts the card against the motion, and
    // it swings back and settles when you stop, like something hanging from your fingers.
    let angle = 0, vel = 0, lastX = pos.x || drag.originX, x = lastX, y = pos.y || drag.originY;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      // Follow the pointer with a little lag, which makes the card feel carried.
      x += (pos.x - x) * Math.min(1, dt * 28);
      y += (pos.y - y) * Math.min(1, dt * 28);
      const vx = (x - lastX) / Math.max(dt, 0.001);
      lastX = x;
      const target = Math.max(-16, Math.min(16, -vx * 0.018));
      vel += ((target - angle) * 90 - vel * 9) * dt;
      angle += vel * dt;
      if (el.current) el.current.style.transform = `translate(${x + 12}px, ${y + 8}px) rotate(${angle.toFixed(2)}deg)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [drag?.phase, drag?.payload]);

  if (!drag) return null;
  const style: React.CSSProperties = drag.phase === 'cancel'
    ? { transform: `translate(${drag.originX}px, ${drag.originY}px) scale(0.6)`, opacity: 0, transition: 'transform 240ms cubic-bezier(.3,.7,.4,1), opacity 240ms' }
    : drag.phase === 'drop'
      ? { transform: `translate(${pos.x - 10}px, ${pos.y - 10}px) scale(0.35)`, opacity: 0, transition: 'transform 200ms ease-in, opacity 200ms ease-in' }
      : { transform: `translate(${pos.x + 12}px, ${pos.y + 8}px)` };
  return (
    <div className={`drag-ghost ${drag.phase}`} ref={el} style={style} aria-hidden data-testid="drag-ghost">
      <div className="drag-card">
        <Glyph name={drag.icon} size={14} />
        <span>{drag.label}</span>
      </div>
    </div>
  );
}
