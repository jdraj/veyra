import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Glyph, type IconName } from './icons';

/**
 * A floating window, like FL Studio's plugin windows: drag the title bar to
 * move it, drag the bottom-right corner to resize. Where it was is
 * remembered. Clicking a window brings it in front of the others.
 */

export interface Box { x: number; y: number; w: number; h: number }

let topZ = 40;

function loadBox(store: string, d: Box): Box {
  try {
    const b = JSON.parse(localStorage.getItem(store) ?? 'null');
    if (b && [b.x, b.y, b.w, b.h].every((v) => typeof v === 'number')) return b;
  } catch { /* ignore */ }
  return d;
}

/** Keep the window on screen when the app window shrinks. */
function fit(b: Box, minW: number, minH: number): Box {
  const w = Math.max(minW, Math.min(b.w, window.innerWidth - 20));
  const h = Math.max(minH, Math.min(b.h, window.innerHeight - 60));
  return { w, h, x: Math.max(0, Math.min(b.x, window.innerWidth - w)), y: Math.max(40, Math.min(b.y, window.innerHeight - h)) };
}

export interface FloatWindowProps {
  /** localStorage key for the window's position and size. */
  store: string;
  defaultBox: () => Box;
  minW?: number;
  minH?: number;
  label: string;
  icon: IconName;
  /** Extra controls in the title bar (a channel picker, a subtitle...). */
  title?: ReactNode;
  onClose: () => void;
  testId?: string;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  children: ReactNode;
}

export function FloatWindow({ store, defaultBox, minW = 480, minH = 260, label, icon, title, onClose, testId, onKeyDown, children }: FloatWindowProps) {
  const [box, setBox] = useState<Box>(() => fit(loadBox(store, defaultBox()), minW, minH));
  const [z, setZ] = useState(() => ++topZ);
  const drag = useRef<{ kind: 'move' | 'size'; x: number; y: number; box: Box } | null>(null);

  useEffect(() => {
    try { localStorage.setItem(store, JSON.stringify(box)); } catch { /* ignore */ }
  }, [box, store]);
  useEffect(() => {
    const onResize = () => setBox((b) => fit(b, minW, minH));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [minW, minH]);

  const down = (kind: 'move' | 'size') => (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('select,button,input')) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, x: e.clientX, y: e.clientY, box };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    setBox(fit(d.kind === 'move' ? { ...d.box, x: d.box.x + dx, y: d.box.y + dy } : { ...d.box, w: d.box.w + dx, h: d.box.h + dy }, minW, minH));
  };
  const up = () => { drag.current = null; };

  return (
    <div
      className="float-win"
      role="dialog"
      aria-label={label}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: z }}
      onPointerDownCapture={() => { if (z !== topZ) setZ(++topZ); }}
      onKeyDown={onKeyDown}
      data-testid={testId}
    >
      <div className="float-title" onPointerDown={down('move')} onPointerMove={move} onPointerUp={up}>
        <Glyph name={icon} size={14} />
        <span className="float-name">{label}</span>
        {title}
        <button className="icon-btn" aria-label={`Close ${label.toLowerCase()}`} title="Close (Esc)" onClick={onClose}>
          <Glyph name="close" size={14} />
        </button>
      </div>
      <div className="float-body">{children}</div>
      <div className="float-grip" onPointerDown={down('size')} onPointerMove={move} onPointerUp={up} aria-hidden />
    </div>
  );
}
