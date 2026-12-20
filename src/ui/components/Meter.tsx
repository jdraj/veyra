import { useRef } from 'react';
import { useFrame } from './useFrame';

/**
 * A vertical or horizontal peak meter on a -48..+3 dBFS scale.
 * `read` returns a linear peak value; above -3 dBFS turns coral, above 0 holds a clip light.
 */
export function Meter({ read, width = 6, height = 60, horizontal = false }: { read: () => number; width?: number; height?: number; horizontal?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const clipUntil = useRef(0);
  useFrame((t) => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== width * dpr) { c.width = width * dpr; c.height = height * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const peak = read();
    const db = peak > 0 ? 20 * Math.log10(peak) : -100;
    if (db > 0) clipUntil.current = t + 1500;
    const frac = Math.max(0, Math.min(1, (db + 48) / 51));
    const warnFrac = 45 / 51;
    g.clearRect(0, 0, width, height);
    g.fillStyle = '#0f0f13';
    g.fillRect(0, 0, width, height);
    const len = horizontal ? width : height;
    const fill = frac * len;
    const warn = warnFrac * len;
    const draw = (from: number, to: number, color: string) => {
      if (to <= from) return;
      g.fillStyle = color;
      if (horizontal) g.fillRect(from, 0, to - from, height);
      else g.fillRect(0, height - to, width, to - from);
    };
    draw(0, Math.min(fill, warn), '#8b5cf6');
    draw(warn, fill, '#ff9a3d');
    if (t < clipUntil.current) draw(len - 3, len, '#ff9a3d');
  });
  return <canvas ref={ref} className="meter" style={{ width, height }} aria-hidden />;
}
