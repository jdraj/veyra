import { useRef } from 'react';
import { getTarget } from '../../project/targets';
import { midi, setTarget, useMidiVersion, useProject } from '../state';
import { openMenu } from './ContextMenu';

/**
 * A rotary control bound to a project target. Drag up/down (Shift for fine),
 * scroll, or double-click to reset. Right-click for MIDI Learn.
 */
export function Knob({ target, label, size = 34, compact = false, tag }: { target: string; label: string; size?: number; compact?: boolean; /** The hardware knob that turns it, e.g. "K1". */ tag?: string }) {
  const project = useProject();
  useMidiVersion();
  const t = getTarget(target);
  
  const drag = useRef<{ y: number; v: number } | null>(null);
  if (!t) return null;

  const value = t.get(project);
  const learning = midi.learnTarget === target;
  const mapped = midi.mappings.all.some((m) => m.target === target);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, v: value };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const range = e.shiftKey ? 800 : 180;
    const next = Math.min(1, Math.max(0, drag.current.v + (drag.current.y - e.clientY) / range));
    setTarget(target, next);
  };
  const onPointerUp = () => { drag.current = null; };
  const onWheel = (e: React.WheelEvent) => {
    setTarget(target, Math.min(1, Math.max(0, value - Math.sign(e.deltaY) * (t.step ?? (e.shiftKey ? 0.005 : 0.02)))));
  };
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const items = [
      learning
        ? { label: 'Cancel MIDI Learn', action: () => midi.cancelLearn() }
        : { label: 'MIDI Learn: move a knob on your controller', action: () => midi.startLearn(target) },
    ];
    if (mapped) items.push({ label: 'Remove MIDI mapping', action: () => midi.mappings.remove(target) });
    if (t.defaultNorm !== undefined) items.push({ label: 'Reset to default', action: () => setTarget(target, t.defaultNorm!) });
    openMenu(e.clientX, e.clientY, items, t.label);
  };

  const r = size / 2 - 3;
  const c = size / 2;
  const start = 0.75 * Math.PI;
  const sweep = 1.5 * Math.PI;
  const arc = (from: number, to: number) => {
    const a0 = start + from * sweep, a1 = start + to * sweep;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`;
  };
  const a = start + value * sweep;

  return (
    <div
      className={`knob${learning ? ' learning' : ''}${compact ? ' compact' : ''}`}
      title={`${t.label}: ${t.format(project)}. Drag, scroll or double-click to reset. Right-click for MIDI Learn.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
      onDoubleClick={() => t.defaultNorm !== undefined && setTarget(target, t.defaultNorm)}
      onContextMenu={onContextMenu}
      role="slider"
      aria-label={t.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={t.format(project)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); setTarget(target, Math.min(1, value + (t.step ?? 0.02))); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); setTarget(target, Math.max(0, value - (t.step ?? 0.02))); }
      }}
      data-target={target}
    >
      {tag && !mapped && <span className="tag">{tag}</span>}
      {mapped && <span className="mapped" title="Mapped to a MIDI control" />}
      <svg width={size} height={size}>
        <path className="ring" d={arc(0, 1)} stroke="var(--bg-4)" strokeWidth="3" fill="none" strokeLinecap="round" />
        {(t.bipolar ? Math.abs(value - 0.5) > 0.004 : value > 0.001) && <path d={t.bipolar ? arc(Math.min(0.5, value), Math.max(0.5, value)) : arc(0, value)} stroke={learning ? 'var(--coral)' : 'var(--accent)'} strokeWidth="3" fill="none" strokeLinecap="round" />}
        <line x1={c} y1={c} x2={c + (r - 5) * Math.cos(a)} y2={c + (r - 5) * Math.sin(a)} stroke="var(--text)" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      {!compact && <div className="value">{learning ? 'Learning' : t.format(project)}</div>}
      {!compact && <div className="label">{label}</div>}
    </div>
  );
}
