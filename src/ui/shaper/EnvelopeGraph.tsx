import { useMemo, useRef, useState } from 'react';
import { padOfKey } from '../../project/model';
import { setShape, shapeOf, type Shape } from '../shaping';
import { engine, noteOffLive, noteOnLive, useProject } from '../state';
import { adsrHeldAt, fmtTime, niceSpan, padEnvAt, useSize } from './graph';

/**
 * The envelope: how a sound starts, holds and fades. Drag the points.
 * Instruments: attack, decay, sustain (a level), release, like FL's ADSR.
 * Drum sounds: attack, hold and decay, drawn over the sound's own waveform,
 * so cutting a long 808 short or tightening a kick is something you can see.
 */

const PAD = 16;
const BOTTOM = 18; // room for time labels

type Handle = 'attack' | 'decay' | 'sustain' | 'release' | 'hold' | 'pdecay';
interface Drag { handle: Handle; span: number; plateau: number; key: string; start: Shape }

let gesture = 0;

export function EnvelopeGraph({ target }: { target: string }) {
  const project = useProject();
  const shape = shapeOf(project, target);
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const drag = useRef<Drag | null>(null);
  const [active, setActive] = useState<Handle | null>(null);
  const pad = padOfKey(target);
  const buffer = pad !== null ? engine?.padBuffer(pad) ?? null : null;

  const rate = Math.pow(2, (shape?.pitch ?? 0) / 12);
  const sampleLen = buffer ? buffer.duration / rate : 0;
  // While dragging, the time axis stays put so points move under the mouse.
  const plateau = drag.current?.plateau ?? (shape ? Math.max(0.2, 0.3 * (shape.attack + shape.decay + shape.release)) : 0.2);
  const span = drag.current?.span ?? (shape
    ? niceSpan(shape.kind === 'pad'
      ? Math.max(0.1, sampleLen * 1.05, shape.on ? (shape.attack + shape.hold + shape.decay) * 1.15 : 0)
      : (shape.attack + shape.decay + plateau + shape.release) * 1.1)
    : 1);

  const gw = Math.max(10, w - PAD * 2), gh = Math.max(10, h - PAD - BOTTOM);
  const X = (t: number) => PAD + (t / span) * gw;
  const Y = (level: number) => PAD + (1 - level) * gh;
  const T = (x: number) => ((x - PAD) / gw) * span;
  const L = (y: number) => Math.min(1, Math.max(0, 1 - (y - PAD) / gh));

  // A drum sound's waveform: the loudest sample in each column.
  const peaks = useMemo(() => {
    if (!buffer || gw < 20) return null;
    const d = buffer.getChannelData(0);
    const cols = Math.round(gw);
    const out = new Float32Array(cols);
    for (let c = 0; c < cols; c++) {
      const i0 = Math.floor(((c / cols) * span * rate) * buffer.sampleRate);
      const i1 = Math.min(d.length, Math.floor((((c + 1) / cols) * span * rate) * buffer.sampleRate));
      let m = 0;
      for (let i = i0; i < i1; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
      out[c] = m;
    }
    let max = 0;
    for (const v of out) max = Math.max(max, v);
    if (max > 0) for (let c = 0; c < cols; c++) out[c] /= max;
    return out;
  }, [buffer, gw, span, rate]);

  if (!shape) return <div className="shaper-empty">Pick a channel or drum sound to shape.</div>;

  const audition = () => {
    if (!engine || engine.isPlaying) return;
    if (pad !== null) engine.previewPad(pad, 0.9);
    else {
      noteOnLive(60, 0.8);
      setTimeout(() => noteOffLive(60), Math.min(1500, (shape.attack + shape.decay) * 1000 + 250));
    }
  };

  const down = (handle: Handle) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { handle, span, plateau, key: `shape-${++gesture}`, start: shape };
    setActive(handle);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const r = box.current!.getBoundingClientRect();
    const t = Math.max(0, T(e.clientX - r.left));
    const lvl = L(e.clientY - r.top);
    const s = shapeOf(project, target) ?? d.start;
    const min = 0.001;
    switch (d.handle) {
      case 'attack': setShape(target, s.kind === 'pad' ? { attack: Math.min(0.5, t), on: true } : { attack: Math.max(min, t) }, d.key); break;
      case 'decay': setShape(target, { decay: Math.max(0.005, t - s.attack), sustain: lvl }, d.key); break;
      case 'sustain': setShape(target, { sustain: lvl }, d.key); break;
      case 'release': setShape(target, { release: Math.max(0.005, t - s.attack - s.decay - d.plateau) }, d.key); break;
      case 'hold': setShape(target, { hold: Math.max(0, t - s.attack), on: true }, d.key); break;
      case 'pdecay': setShape(target, { decay: Math.max(0.005, t - s.attack - s.hold), on: true }, d.key); break;
    }
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    setActive(null);
    audition();
  };

  // The curve.
  const pts: [number, number][] = [];
  let points: { handle: Handle; t: number; level: number; label: string }[] = [];
  if (shape.kind === 'adsr') {
    const { attack: a, decay: d, sustain: s, release: rl } = shape;
    const N = 48;
    for (let i = 0; i <= N; i++) { const t = (a + d) * (i / N); pts.push([t, adsrHeldAt(t, a, d, s)]); }
    pts.push([a + d + plateau, adsrHeldAt(a + d + plateau, a, d, s)]);
    const relStart = a + d + plateau, from = adsrHeldAt(relStart, a, d, s);
    for (let i = 1; i <= N; i++) { const x = rl * (i / N); pts.push([relStart + x, from * Math.exp((-x / rl) * 4)]); }
    points = [
      { handle: 'attack', t: a, level: 1, label: 'Attack' },
      { handle: 'decay', t: a + d, level: adsrHeldAt(a + d, a, d, s), label: 'Decay / sustain' },
      { handle: 'sustain', t: relStart, level: from, label: 'Sustain' },
      { handle: 'release', t: relStart + rl, level: 0, label: 'Release' },
    ];
  } else {
    const { attack: a, hold: hd, decay: d } = shape;
    const end = shape.on ? a + hd + d : Math.max(sampleLen, 0.05);
    const N = 120;
    for (let i = 0; i <= N; i++) { const t = end * (i / N); pts.push([t, shape.on ? padEnvAt(t, a, hd, d) : 1]); }
    if (!shape.on) pts.push([end, 0]);
    points = [
      { handle: 'attack', t: a, level: 1, label: 'Attack' },
      { handle: 'hold', t: a + hd, level: 1, label: 'Hold' },
      { handle: 'pdecay', t: a + hd + d, level: 0, label: 'Decay' },
    ];
  }
  const line = pts.map(([t, l], i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(l).toFixed(1)}`).join(' ');
  const fill = `${line} L${X(pts[pts.length - 1][0]).toFixed(1)},${Y(0)} L${X(0)},${Y(0)} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * span);

  return (
    <div className="shaper-graph" ref={box} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="envelope-graph">
      {w > 0 && (
        <svg width={w} height={h}>
          {[0.25, 0.5, 0.75].map((l) => <line key={l} x1={PAD} x2={PAD + gw} y1={Y(l)} y2={Y(l)} className="g-grid" />)}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={X(t)} x2={X(t)} y1={PAD} y2={PAD + gh} className="g-grid" />
              <text x={X(t)} y={h - 4} className="g-label" textAnchor={t === 0 ? 'start' : t === span ? 'end' : 'middle'}>{fmtTime(t)}</text>
            </g>
          ))}
          {peaks && Array.from(peaks, (v, c) => {
            const t = ((c + 0.5) / peaks.length) * span;
            const env = shape.kind === 'pad' && shape.on ? padEnvAt(t, shape.attack, shape.hold, shape.decay) : 1;
            const mid = PAD + gh / 2;
            return (
              <g key={c}>
                <line x1={PAD + c + 0.5} x2={PAD + c + 0.5} y1={mid - (v * gh) / 2} y2={mid + (v * gh) / 2} className="g-wave" />
                {shape.kind === 'pad' && shape.on && <line x1={PAD + c + 0.5} x2={PAD + c + 0.5} y1={mid - (v * env * gh) / 2} y2={mid + (v * env * gh) / 2} className="g-wave-on" />}
              </g>
            );
          })}
          <path d={fill} className={`g-fill${shape.kind === 'pad' && !shape.on ? ' off' : ''}`} />
          <path d={line} className={`g-line${shape.kind === 'pad' && !shape.on ? ' off' : ''}`} />
          {shape.kind === 'adsr' && <line x1={X(shape.attack + shape.decay + plateau)} x2={X(shape.attack + shape.decay + plateau)} y1={PAD} y2={PAD + gh} className="g-release" />}
          {points.map((p) => (
            <g key={p.handle}>
              <circle cx={X(p.t)} cy={Y(p.level)} r={14} className="g-hit" onPointerDown={down(p.handle)}>
                <title>{p.label}: drag to change</title>
              </circle>
              <circle cx={X(p.t)} cy={Y(p.level)} r={active === p.handle ? 7 : 5.5} className={`g-point${active === p.handle ? ' on' : ''}`} pointerEvents="none" data-handle={p.handle} />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
