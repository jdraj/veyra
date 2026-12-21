import { useMemo, useRef, useState } from 'react';
import type { EqSettings } from '../../project/model';
import { eqResponseDb } from '../../engine/mixer/eqCurve';
import { eqOf, ownerChannelId, setEq } from '../shaping';
import { engine, useProject } from '../state';
import { useFrame } from '../components/useFrame';
import { fmtDb, fmtHz, useSize } from './graph';

/**
 * The EQ as a curve: drag a point left/right to move its frequency and
 * up/down to boost or cut. Scroll on the middle point to make it wider or
 * narrower; double-click a point to flatten it. Behind the curve is what the
 * channel is playing right now, so you can see where the bass of a kick is.
 */

const PAD = 16;
const BOTTOM = 18;
const FMIN = 20, FMAX = 20000, RANGE = 15;
const FREQ_LINES = [50, 100, 200, 500, 1000, 2000, 5000, 10000];

type Band = 'low' | 'mid' | 'high';
const BANDS: { band: Band; freq: keyof EqSettings; min: number; max: number; label: string }[] = [
  { band: 'low', freq: 'lowFreq', min: 30, max: 500, label: 'Low' },
  { band: 'mid', freq: 'midFreq', min: 200, max: 5000, label: 'Mid' },
  { band: 'high', freq: 'highFreq', min: 2000, max: 16000, label: 'High' },
];

let gesture = 0;

export function EqGraph({ target }: { target: string }) {
  const project = useProject();
  const eq = eqOf(project, target);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w, h } = useSize(box);
  const drag = useRef<{ band: Band; key: string } | null>(null);
  const [active, setActive] = useState<Band | null>(null);
  const spectrum = useRef<Float32Array<ArrayBuffer> | null>(null);

  const gw = Math.max(10, w - PAD * 2), gh = Math.max(10, h - PAD - BOTTOM);
  const X = (f: number) => PAD + (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * gw;
  const F = (x: number) => FMIN * Math.pow(FMAX / FMIN, Math.min(1, Math.max(0, (x - PAD) / gw)));
  const Y = (db: number) => PAD + ((RANGE - db) / (2 * RANGE)) * gh;
  const D = (y: number) => RANGE - ((y - PAD) / gh) * 2 * RANGE;

  const freqs = useMemo(() => {
    const n = Math.max(2, Math.round(gw / 3));
    return Float32Array.from({ length: n + 1 }, (_, i) => FMIN * Math.pow(FMAX / FMIN, i / n));
  }, [gw]);
  const curve = useMemo(() => eqResponseDb(eq, freqs), [eq, freqs]);

  // What the channel is playing, drawn live behind the curve.
  const owner = ownerChannelId(target);
  useFrame(() => {
    const c = canvas.current;
    if (!c || !engine || w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const bins = engine.spectrumBins;
    if (!spectrum.current || spectrum.current.length !== bins) spectrum.current = new Float32Array(bins);
    if (!engine.spectrum(owner, spectrum.current)) return;
    const nyq = engine.ctx.sampleRate / 2;
    g.beginPath();
    g.moveTo(PAD, PAD + gh);
    for (let x = PAD; x <= PAD + gw; x += 2) {
      const bin = Math.min(bins - 1, Math.round((F(x) / nyq) * bins));
      const db = spectrum.current[bin];
      const v = Number.isFinite(db) ? Math.min(1, Math.max(0, (db + 100) / 80)) : 0;
      g.lineTo(x, PAD + gh - v * gh);
    }
    g.lineTo(PAD + gw, PAD + gh);
    g.closePath();
    g.fillStyle = 'rgba(244,244,247,0.07)';
    g.fill();
  });

  const down = (band: Band) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { band, key: `eq-${++gesture}` };
    setActive(band);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const r = box.current!.getBoundingClientRect();
    const spec = BANDS.find((b) => b.band === d.band)!;
    const f = Math.min(spec.max, Math.max(spec.min, F(e.clientX - r.left)));
    const db = Math.min(12, Math.max(-12, D(e.clientY - r.top)));
    setEq(target, { [d.band]: Math.round(db * 10) / 10, [spec.freq]: Math.round(f) }, d.key);
  };
  const up = () => { drag.current = null; setActive(null); };
  const onWheel = (e: React.WheelEvent) => {
    const q = Math.min(8, Math.max(0.3, eq.midQ * (e.deltaY > 0 ? 0.88 : 1.14)));
    setEq(target, { midQ: Math.round(q * 100) / 100 }, `eq-q-${target}`);
  };

  const line = Array.from(curve, (db, i) => `${i ? 'L' : 'M'}${X(freqs[i]).toFixed(1)},${Y(db).toFixed(1)}`).join(' ');
  const fill = `${line} L${X(FMAX)},${Y(0)} L${X(FMIN)},${Y(0)} Z`;

  return (
    <div className="shaper-graph" ref={box} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="eq-graph">
      <canvas ref={canvas} className="g-spectrum" style={{ width: w, height: h }} />
      {w > 0 && (
        <svg width={w} height={h}>
          {[-12, -6, 6, 12].map((db) => <line key={db} x1={PAD} x2={PAD + gw} y1={Y(db)} y2={Y(db)} className="g-grid" />)}
          <line x1={PAD} x2={PAD + gw} y1={Y(0)} y2={Y(0)} className="g-zero" />
          {[12, -12].map((db) => <text key={db} x={PAD + 2} y={Y(db) - 3} className="g-label">{db > 0 ? '+' : ''}{db} dB</text>)}
          {FREQ_LINES.map((f) => (
            <g key={f}>
              <line x1={X(f)} x2={X(f)} y1={PAD} y2={PAD + gh} className="g-grid" />
              <text x={X(f)} y={h - 4} className="g-label" textAnchor="middle">{fmtHz(f)}</text>
            </g>
          ))}
          <path d={fill} className="g-fill" />
          <path d={line} className="g-line" />
          {BANDS.map((b) => {
            const f = eq[b.freq] as number, db = eq[b.band];
            return (
              <g key={b.band}>
                <circle
                  cx={X(f)} cy={Y(db)} r={14} className="g-hit"
                  onPointerDown={down(b.band)}
                  onDoubleClick={() => setEq(target, { [b.band]: 0 })}
                  onWheel={b.band === 'mid' ? onWheel : undefined}
                >
                  <title>{`${b.label}: ${fmtHz(f)}, ${fmtDb(db)}. Drag to change, double-click to flatten${b.band === 'mid' ? ', scroll for width' : ''}.`}</title>
                </circle>
                <circle cx={X(f)} cy={Y(db)} r={active === b.band ? 7 : 5.5} className={`g-point${active === b.band ? ' on' : ''}`} pointerEvents="none" data-band={b.band} />
                <text x={X(f)} y={Y(db) - 11} className="g-point-label" textAnchor="middle">{b.label}</text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
