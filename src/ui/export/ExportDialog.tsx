import { useState } from 'react';
import { renderOffline } from '../../engine/render/offline';
import { encodeWav, peakDb, type BitDepth } from '../../engine/render/wav';
import { exportRange, rangeSeconds, tailSeconds, type ExportWhat } from '../../project/exportRange';
import { currentPattern } from '../../project/model';
import { formatTime } from '../../engine/transport/timing';
import { bridge, downloadFile } from '../platform';
import { history, kit, setSession, toast, useProject } from '../state';

/**
 * Export to WAV. Rendering uses the same engine as playback, faster than real
 * time, so the file sounds exactly like what you hear (minus the metronome).
 */
export function ExportDialog() {
  const project = useProject();
  const [what, setWhat] = useState<ExportWhat>(project.clips.length ? 'song' : 'pattern');
  const [loops, setLoops] = useState(4);
  const [rate, setRate] = useState(44100);
  const [bits, setBits] = useState<BitDepth>(24);
  const [progress, setProgress] = useState<number | null>(null);

  const range = exportRange(project, what, loops);
  const close = () => { if (progress === null) setSession({ exportOpen: false }); };
  const fileName = `${project.name.replace(/[\\/:*?"<>|]+/g, '-') || 'Untitled'}${what === 'pattern' ? ` - ${currentPattern(project).name}` : ''}.wav`;

  const run = async () => {
    if (!range || !kit) return;
    const p = structuredClone(history.get());
    p.loop.enabled = false; // the song plays straight through
    const music = rangeSeconds(p, range);
    setProgress(0);
    try {
      const buf = await renderOffline(p, {
        seconds: music + tailSeconds(p), musicSeconds: music, sampleRate: rate, kit, mode: what === 'pattern' ? 'pattern' : 'song',
        onProgress: (f) => setProgress(f),
      });
      const chans = [buf.getChannelData(0), buf.getChannelData(1)];
      const len = trimmedLength(chans, rate, music);
      const wav = encodeWav(chans.map((c) => c.subarray(0, len)), rate, bits);
      const peak = peakDb(chans);
      if (bridge) {
        const res = await bridge.saveAudio(wav, fileName);
        if (res) toast(`Exported ${res.path.split(/[\\/]/).pop()} (peak ${peak.toFixed(1)} dB)`);
      } else {
        downloadFile(fileName, wav, 'audio/wav');
        toast(`Exported ${fileName} (peak ${peak.toFixed(1)} dB)`);
      }
      setProgress(null);
      setSession({ exportOpen: false });
    } catch (err) {
      setProgress(null);
      toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  return (
    <div className="modal-back" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <div className="modal" role="dialog" aria-label="Export audio" data-testid="export-dialog">
        <h2>Export audio</h2>
        <div className="opt">
          <label htmlFor="exp-what">What</label>
          <select id="exp-what" value={what} onChange={(e) => setWhat(e.target.value as ExportWhat)}>
            <option value="song">The song (all clips on the timeline)</option>
            <option value="pattern">The current pattern, looped</option>
          </select>
        </div>
        {what === 'pattern' && (
          <div className="opt">
            <label htmlFor="exp-loops">Loops</label>
            <select id="exp-loops" value={loops} onChange={(e) => setLoops(Number(e.target.value))}>
              {[1, 2, 4, 8, 16].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        )}
        <div className="opt">
          <label htmlFor="exp-rate">Sample rate</label>
          <select id="exp-rate" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
            <option value={44100}>44.1 kHz (music, streaming)</option>
            <option value={48000}>48 kHz (video)</option>
          </select>
        </div>
        <div className="opt">
          <label htmlFor="exp-bits">Bit depth</label>
          <select id="exp-bits" value={bits} onChange={(e) => setBits(Number(e.target.value) as BitDepth)}>
            <option value={24}>24-bit (best for mixing and mastering)</option>
            <option value={16}>16-bit (CD, smaller file)</option>
          </select>
        </div>
        <p className="note">
          {range
            ? `${formatTime(rangeSeconds(project, range))} of music plus up to ${tailSeconds(project).toFixed(1)} s for reverb and delay to fade. The metronome is never included.`
            : 'There are no clips on the timeline yet. Place some, or export the current pattern instead.'}
        </p>
        {progress !== null && <div className="progress" aria-label="Export progress"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>}
        <div className="actions">
          <button className="btn" onClick={close} disabled={progress !== null}>Cancel</button>
          <button className="btn on" onClick={() => void run()} disabled={!range || progress !== null} data-testid="export-run">
            {progress !== null ? `Rendering ${Math.round(progress * 100)}%` : 'Export WAV'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Where to cut the silent end of the tail (below -90 dB), keeping at least the music itself. */
function trimmedLength(chans: Float32Array[], rate: number, music: number): number {
  const min = Math.ceil(music * rate);
  let last = min;
  for (const d of chans) for (let i = d.length - 1; i >= min; i--) { if (Math.abs(d[i]) > 3e-5) { last = Math.max(last, i + 1); break; } }
  return Math.min(chans[0].length, last + Math.round(rate * 0.05));
}
