import { useEffect, useRef, useState } from 'react';
import { isInstrument, padOfKey } from '../../project/model';
import { selectChannel } from '../channels';
import { kit, setSession, useActiveKey, useProject } from '../state';
import { PianoRoll } from './PianoRoll';
import { Glyph } from '../components/icons';

/**
 * The piano roll as a floating window, like FL Studio's: open it from the
 * toolbar (or by double-clicking a channel) and it edits the selected
 * channel. Drag the title bar to move it; drag the bottom-right corner to resize.
 */

const STORE = 'veyra.pianoWindow.v1';
interface Box { x: number; y: number; w: number; h: number }

function loadBox(): Box {
  const d: Box = { x: 140, y: 110, w: Math.min(1000, window.innerWidth - 200), h: Math.min(520, window.innerHeight - 200) };
  try {
    const b = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (b && [b.x, b.y, b.w, b.h].every((v) => typeof v === 'number')) return b;
  } catch { /* ignore */ }
  return d;
}

/** Keep the window on screen when the app window shrinks. */
function fit(b: Box): Box {
  const w = Math.max(480, Math.min(b.w, window.innerWidth - 20));
  const h = Math.max(260, Math.min(b.h, window.innerHeight - 60));
  return { w, h, x: Math.max(0, Math.min(b.x, window.innerWidth - w)), y: Math.max(40, Math.min(b.y, window.innerHeight - h)) };
}

export function PianoRollWindow() {
  const project = useProject();
  const key = useActiveKey();
  const [box, setBox] = useState<Box>(() => fit(loadBox()));
  const drag = useRef<{ kind: 'move' | 'size'; x: number; y: number; box: Box } | null>(null);

  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify(box)); } catch { /* ignore */ }
  }, [box]);
  useEffect(() => {
    const onResize = () => setBox((b) => fit(b));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const down = (kind: 'move' | 'size') => (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('select,button')) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, x: e.clientX, y: e.clientY, box };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    setBox(fit(d.kind === 'move' ? { ...d.box, x: d.box.x + dx, y: d.box.y + dy } : { ...d.box, w: d.box.w + dx, h: d.box.h + dy }));
  };
  const up = () => { drag.current = null; };

  const pad = padOfKey(key);
  const drums = project.channels.find((c) => c.kind === 'drums');
  const instruments = project.channels.filter(isInstrument);
  const title = pad !== null
    ? `${kit?.sounds.get(drums?.kind === 'drums' ? drums.pads[pad].soundId : '')?.name ?? `Pad ${pad + 1}`} (drum pad ${pad + 1})`
    : project.channels.find((c) => c.id === key)?.name ?? '';

  return (
    <div
      className="float-win"
      role="dialog"
      aria-label="Piano roll"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.roll-scroll')) setSession({ pianoOpen: false }); }}
      data-testid="piano-window"
    >
      <div className="float-title" onPointerDown={down('move')} onPointerMove={move} onPointerUp={up}>
        <Glyph name="piano" size={14} />
        <span className="float-name">Piano roll</span>
        <select
          aria-label="Channel"
          value={key}
          onChange={(e) => selectChannel(e.target.value)}
          title="Which channel's notes you are editing. Your keyboard plays it too."
        >
          <optgroup label="Instruments">
            {instruments.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
          {drums?.kind === 'drums' && (
            <optgroup label="Drum sounds (play them at any pitch)">
              {drums.pads.map((pd, i) => <option key={i} value={`drums:${i}`}>{i + 1}. {kit?.sounds.get(pd.soundId)?.name ?? 'Missing'}</option>)}
            </optgroup>
          )}
        </select>
        <span className="float-sub">{title}</span>
        <button className="icon-btn" aria-label="Close piano roll" title="Close (Esc)" onClick={() => setSession({ pianoOpen: false })}>
          <Glyph name="close" size={14} />
        </button>
      </div>
      <div className="float-body">
        <PianoRoll />
      </div>
      <div className="float-grip" onPointerDown={down('size')} onPointerMove={move} onPointerUp={up} aria-hidden />
    </div>
  );
}
