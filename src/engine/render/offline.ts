import { Engine } from '../engine';
import type { LoadedKit } from '../samples';
import type { Project } from '../../project/model';
import type { PlayMode } from '../sequencer/patterns';

/**
 * Render the project faster than real time with the same engine code used for
 * live playback. Used for WAV export and by the timing tests.
 */
export interface OfflineOptions {
  /** Total length of the file, including any tail. */
  seconds: number;
  /** Stop starting new notes after this many seconds (the rest is reverb/delay tail). Defaults to `seconds`. */
  musicSeconds?: number;
  sampleRate?: number;
  metronome?: boolean;
  kit: LoadedKit;
  startTick?: number;
  mode?: PlayMode;
  channels?: number;
  onProgress?: (fraction: number) => void;
}

export async function renderOffline(project: Project, opts: OfflineOptions): Promise<AudioBuffer> {
  const sr = opts.sampleRate ?? 48000;
  const ctx = new OfflineAudioContext(opts.channels ?? 2, Math.max(1, Math.ceil(opts.seconds * sr)), sr);
  const engine = new Engine(ctx, project, opts.kit, false);
  engine.setMetronome(!!opts.metronome, 1);
  if (opts.mode) engine.patterns.mode = opts.mode;
  await engine.loadInstruments();
  // The first parameter values need to be in place at time 0, not smoothed in.
  engine.scheduler.start(opts.startTick ?? 0, 0);
  engine.startAudioClipsAt(opts.startTick ?? 0, 0);
  engine.scheduler.pump(opts.musicSeconds ?? opts.seconds);
  engine.scheduler.stop();
  await engine.flush();
  if (opts.onProgress) {
    const step = Math.max(0.5, opts.seconds / 40);
    for (let t = step; t < opts.seconds; t += step) {
      const at = t;
      void ctx.suspend(at).then(() => { opts.onProgress!(at / opts.seconds); void ctx.resume(); });
    }
  }
  const buf = await ctx.startRendering();
  opts.onProgress?.(1);
  return buf;
}
