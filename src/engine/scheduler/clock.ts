/**
 * A steady tick for the scheduler. Timers on the page get throttled or delayed
 * by rendering; a timer inside a Web Worker keeps ticking. The worker is built
 * from a Blob so it also loads when the app runs from local files in Electron.
 */
const WORKER_SOURCE = `
let id = null;
onmessage = (e) => {
  if (e.data.cmd === 'start') { clearInterval(id); id = setInterval(() => postMessage('tick'), e.data.interval); }
  else if (e.data.cmd === 'stop') { clearInterval(id); id = null; }
};`;

export class WorkerClock {
  private worker: Worker | null = null;
  private fallback: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly onTick: () => void, private readonly intervalMs = 20) {}

  start(): void {
    try {
      if (!this.worker) {
        const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
        this.worker = new Worker(url);
        this.worker.onmessage = () => this.onTick();
      }
      this.worker.postMessage({ cmd: 'start', interval: this.intervalMs });
    } catch {
      // Workers unavailable: fall back to a page timer (less steady, still correct).
      if (!this.fallback) this.fallback = setInterval(this.onTick, this.intervalMs);
    }
  }

  stop(): void {
    this.worker?.postMessage({ cmd: 'stop' });
    if (this.fallback) clearInterval(this.fallback);
    this.fallback = null;
  }

  dispose(): void {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
  }
}
