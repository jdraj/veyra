import { useLayoutEffect, useState, type RefObject } from 'react';

/** The size of an element, kept up to date as it is resized. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function fmtTime(s: number): string {
  if (s < 1) return `${Math.round(s * 1000)} ms`;
  return `${s.toFixed(s < 10 ? 2 : 1)} s`;
}

export function fmtHz(f: number): string {
  return f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`;
}

export function fmtDb(db: number): string {
  const v = Math.round(db * 10) / 10;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
}

/** A tidy time span for a graph's time axis, at least `t`. */
export function niceSpan(t: number): number {
  const steps = [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
  return steps.find((x) => x >= t) ?? Math.ceil(t);
}

/** The gain (0..1) of a drum sound's envelope at time t, matching the sampler (decay over 5 time constants). */
export function padEnvAt(t: number, a: number, h: number, d: number): number {
  if (t < a) return a > 0 ? t / a : 1;
  if (t < a + h) return 1;
  const x = t - a - h;
  return x >= d ? 0 : Math.exp((-x / d) * 5);
}

/** The level (0..1) of an instrument's ADSR while the note is held, matching the engine (decay over 4 time constants). */
export function adsrHeldAt(t: number, a: number, d: number, s: number): number {
  if (t < a) return t / a;
  return s + (1 - s) * Math.exp((-(t - a) / Math.max(0.001, d)) * 4);
}
