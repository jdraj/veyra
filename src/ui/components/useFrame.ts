import { useEffect, useRef } from 'react';

/** One shared animation loop for meters and the playhead, so they draw in step. */
const callbacks = new Set<(t: number) => void>();
let running = false;
function loop(t: number) {
  for (const cb of callbacks) cb(t);
  if (callbacks.size) requestAnimationFrame(loop);
  else running = false;
}

export function useFrame(cb: (t: number) => void): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    const fn = (t: number) => ref.current(t);
    callbacks.add(fn);
    if (!running) { running = true; requestAnimationFrame(loop); }
    return () => { callbacks.delete(fn); };
  }, []);
}
