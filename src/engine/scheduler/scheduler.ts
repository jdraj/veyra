import { secondsPerTick } from '../transport/timing';

/**
 * The lookahead scheduler.
 *
 * Browsers can't run code at an exact moment, but the audio clock can start a
 * sound at an exact sample. So every few milliseconds we look a short window
 * ahead (default 120 ms) and hand every note that falls inside it to the audio
 * system with its precise start time. A late timer callback then only delays
 * *when we schedule*, never *when you hear it*.
 *
 * The scheduler is plain logic with no Web Audio dependency, which lets the
 * same code drive live playback, offline WAV rendering and unit tests.
 */

export interface SchedEvent {
  tick: number;
  source: string;
  data?: unknown;
}

export interface EventSource {
  id: string;
  /** Push every event with from <= tick < to into `out`. */
  collect(fromTick: number, toTick: number, out: SchedEvent[]): void;
}

export interface LoopRegion {
  enabled: boolean;
  start: number;
  end: number;
}

export interface SchedulerHost {
  now(): number;
  tempo(): number;
  loop(): LoopRegion;
  sources(): EventSource[];
  dispatch(event: SchedEvent, time: number): void;
}

interface Anchor { time: number; tick: number; spt: number }

export class Scheduler {
  lookahead = 0.12;
  private playing = false;
  private cursorTick = 0;
  private segment: Anchor = { time: 0, tick: 0, spt: 1 };
  private anchors: Anchor[] = [];
  private readonly scratch: SchedEvent[] = [];

  constructor(private readonly host: SchedulerHost) {}

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Begin playback so that `tick` sounds exactly at audio time `time`. */
  start(tick: number, time: number): void {
    this.playing = true;
    this.anchors = [];
    this.setSegment(time, tick, secondsPerTick(this.host.tempo()));
    this.pump();
  }

  stop(): void {
    this.playing = false;
  }

  /** Schedule everything up to `horizon` seconds (defaults to now + lookahead). */
  pump(horizon = this.host.now() + this.lookahead): void {
    if (!this.playing) return;
    let guard = 0;
    while (this.cursorTime < horizon && guard++ < 10000) {
      const spt = secondsPerTick(this.host.tempo());
      if (this.segment.spt !== spt) this.setSegment(this.cursorTime, this.cursorTick, spt);

      const loop = this.host.loop();
      const looping = loop.enabled && loop.end > loop.start;
      if (looping && this.cursorTick >= loop.end) {
        // Loop switched on (or moved) behind the playhead: jump back in.
        this.setSegment(this.cursorTime, loop.start, spt);
      }

      let endTick = this.cursorTick + Math.max(1, Math.ceil((horizon - this.cursorTime) / spt));
      let wrap = false;
      if (looping && endTick >= loop.end) {
        endTick = loop.end;
        wrap = true;
      }

      this.scratch.length = 0;
      for (const src of this.host.sources()) src.collect(this.cursorTick, endTick, this.scratch);
      this.scratch.sort((a, b) => a.tick - b.tick);
      for (const ev of this.scratch) this.host.dispatch(ev, this.timeOf(ev.tick));

      const endTime = this.timeOf(endTick);
      this.cursorTick = endTick;
      if (wrap) this.setSegment(endTime, loop.start, spt);
    }
  }

  /**
   * Times are always computed from the start of the current segment (since the
   * last tempo change or loop wrap), never by adding up small steps, so no
   * rounding error builds up over a long session.
   */
  private timeOf(tick: number): number {
    return this.segment.time + (tick - this.segment.tick) * this.segment.spt;
  }

  private get cursorTime(): number {
    return this.timeOf(this.cursorTick);
  }

  private setSegment(time: number, tick: number, spt: number): void {
    this.segment = { time, tick, spt };
    this.cursorTick = tick;
    this.addAnchor(time, tick, spt);
  }

  /** The tick that is audible at audio time `time` (used for the playhead). */
  positionAt(time: number): number {
    const a = this.anchors;
    if (a.length === 0) return 0;
    let i = a.length - 1;
    while (i > 0 && a[i].time > time) i--;
    const anchor = a[i];
    return Math.max(anchor.tick, anchor.tick + (time - anchor.time) / anchor.spt);
  }

  private addAnchor(time: number, tick: number, spt: number): void {
    this.anchors.push({ time, tick, spt });
    // Keep a short history: the playhead only ever looks slightly behind "now".
    const now = this.host.now();
    while (this.anchors.length > 2 && this.anchors[1].time < now - 2) this.anchors.shift();
  }
}
