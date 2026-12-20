import { Engine } from '../engine';
import type { LoadedKit } from '../samples';
import type { Project } from '../../project/model';

/**
 * Render the project faster than real time with the same engine code used for
 * live playback. This is the basis for WAV export (phase 4) and is used today
 * by the timing tests.
 */
export interface OfflineOptions {
  seconds: number;
  sampleRate?: number;
  metronome?: boolean;
  kit: LoadedKit;
  startTick?: number;
}

export async function renderOffline(project: Project, opts: OfflineOptions): Promise<AudioBuffer> {
  const sr = opts.sampleRate ?? 48000;
  const ctx = new OfflineAudioContext(2, Math.ceil(opts.seconds * sr), sr);
  const engine = new Engine(ctx, project, opts.kit, false);
  engine.setMetronome(!!opts.metronome, 1);
  // The first parameter values need to be in place at time 0, not smoothed in.
  engine.scheduler.start(opts.startTick ?? 0, 0);
  engine.scheduler.pump(opts.seconds);
  engine.scheduler.stop();
  return ctx.startRendering();
}
