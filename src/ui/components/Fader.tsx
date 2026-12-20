import { useRef } from 'react';
import { getTarget } from '../../project/targets';
import { midi, setTarget, useMidiVersion, useProject } from '../state';
import { openMenu } from './ContextMenu';

/**
 * A vertical fader bound to a project target. Drag (Shift for fine), scroll,
 * double-click to reset, right-click for MIDI Learn.
 */
export function Fader({ target, height = 140 }: { target: string; height?: number }) {
  const project = useProject();
  useMidiVersion();
  const t = getTarget(target);
  const drag = useRef<{ y: number; v: number } | null>(null);
  if (!t) return null;
  const value = t.get(project);
  const learning = midi.learnTarget === target;
  const travel = height - 14;

  return (
    <div
      className={`fader${learning ? ' learning' : ''}`}
      style={{ height }}
      role="slider"
      aria-label={t.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={t.format(project)}
      tabIndex={0}
      title={`${t.label}: ${t.format(project)}. Drag, scroll or double-click to reset. Right-click for MIDI Learn.`}
      data-target={target}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.target as Element).setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, v: value };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const range = e.shiftKey ? travel * 4 : travel;
        setTarget(target, Math.min(1, Math.max(0, drag.current.v + (drag.current.y - e.clientY) / range)));
      }}
      onPointerUp={() => { drag.current = null; }}
      onWheel={(e) => setTarget(target, Math.min(1, Math.max(0, value - Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.02))))}
      onDoubleClick={() => t.defaultNorm !== undefined && setTarget(target, t.defaultNorm)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') { e.preventDefault(); setTarget(target, Math.min(1, value + 0.02)); }
        if (e.key === 'ArrowDown') { e.preventDefault(); setTarget(target, Math.max(0, value - 0.02)); }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const items = [learning
          ? { label: 'Cancel MIDI Learn', action: () => midi.cancelLearn() }
          : { label: 'MIDI Learn: move a knob on your controller', action: () => midi.startLearn(target) }];
        if (t.defaultNorm !== undefined) items.push({ label: 'Reset to default', action: () => setTarget(target, t.defaultNorm!) });
        openMenu(e.clientX, e.clientY, items, t.label);
      }}
    >
      <div className="fader-track" />
      <div className="fader-fill" style={{ height: value * travel }} />
      <div className="fader-cap" style={{ bottom: value * travel }} />
    </div>
  );
}
