import { useEffect, useRef } from 'react';
import { audioClipTicks, trackOf, type AudioClip } from '../../project/model';
import { secondsPerTick } from '../../engine/transport/timing';
import { armTrack, closeInput, inputLevel, openInput, refreshDevices, setInputPrefs, useAudioInput } from '../audioRecording';
import { update, useProject, useSession } from '../state';

/** The Audio tab: microphone, monitoring, count-in, delay correction, and the selected recording's trim and fades. */
export function AudioPanel() {
  const st = useAudioInput();
  const session = useSession();
  const project = useProject();
  useEffect(() => { void refreshDevices(); }, []);
  const armed = session.armedTrack;
  const clip = project.audioClips.find((a) => a.id === session.selectedClip);

  return (
    <div className="midi-grid">
      <section>
        <div className="bank-label">Microphone</div>
        <div className="clock-row">
          <select
            aria-label="Input device"
            value={st.prefs.deviceId}
            onChange={(e) => setInputPrefs({ deviceId: e.target.value })}
            data-testid="input-device"
          >
            <option value="">System default</option>
            {st.devices.filter((d) => d.id && d.id !== 'default').map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
          {st.open
            ? <button className="btn small ghost" onClick={closeInput}>Turn off</button>
            : <button className="btn small" onClick={() => void openInput()} data-testid="input-open">Turn on</button>}
        </div>
        <LevelMeter on={st.open} />
        {st.error && <div className="empty error-text">{st.error}</div>}
        <div className="empty" style={{ marginTop: 6 }}>
          {armed !== null
            ? <>Armed: <b>{trackOf(project, armed).name}</b>. Press R (or the record button) to record onto it. Press R or Space to stop.</>
            : <>Click the round button on a timeline track to arm it, then press R to record onto it. Takes are saved in your sample library.</>}
        </div>
        {armed !== null && <button className="btn small ghost" style={{ marginTop: 6 }} onClick={() => void armTrack(null)}>Disarm</button>}
      </section>

      <section>
        <div className="bank-label">Recording</div>
        <label className="check-row">
          <input type="checkbox" checked={st.prefs.monitor} onChange={(e) => setInputPrefs({ monitor: e.target.checked })} data-testid="input-monitor" />
          Hear yourself (through the track's effects). Use headphones, or the speakers will feed back.
        </label>
        <label className="check-row">
          <input type="checkbox" checked={st.prefs.countIn} onChange={(e) => setInputPrefs({ countIn: e.target.checked })} data-testid="input-countin" />
          Count in one bar before recording
        </label>
        <label className="check-row">
          Delay correction
          <input
            type="number" min={-500} max={500} step={1} style={{ width: 64 }}
            value={st.prefs.offsetMs}
            onChange={(e) => setInputPrefs({ offsetMs: Math.max(-500, Math.min(500, Number(e.target.value) || 0)) })}
            data-testid="input-offset"
          /> ms
        </label>
        <div className="empty">
          Veyra already moves takes earlier by the delay Windows reports. If your takes still sound late, raise this; if early, lower it.
        </div>

        <div className="empty" style={{ marginTop: 10 }}>
          After recording, open the AI assistant (F4) and press <b>Vocal chain</b>: it measures the take and sets up EQ, compression and effects that suit the song.
        </div>

        {clip && (
          <>
            <div className="bank-label" style={{ marginTop: 14 }}>Selected sample</div>
            <ClipEdits id={clip.id} />
          </>
        )}
      </section>
    </div>
  );
}

function LevelMeter({ on }: { on: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    let raf = 0, peak = 0;
    const tick = () => {
      const l = inputLevel();
      peak = Math.max(l, peak * 0.92);
      if (bar.current) {
        bar.current.style.width = `${Math.min(100, Math.sqrt(peak) * 100)}%`;
        bar.current.classList.toggle('hot', peak > 0.89);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  return (
    <div className="input-meter" title="Input level. Aim for the bar to reach about two thirds when you sing loudest; red means too loud." data-testid="input-meter">
      <div ref={bar} className="input-meter-fill" style={{ width: 0 }} />
    </div>
  );
}

/** Trim the start and set fades of the selected sample on the timeline. */
function ClipEdits({ id }: { id: string }) {
  const project = useProject();
  const a = project.audioClips.find((x) => x.id === id);
  if (!a) return null;
  const set = (label: string, fn: (c: AudioClip) => void) => update(label, (p) => {
    const c = p.audioClips.find((x) => x.id === id);
    if (c) fn(c);
  }, { mergeKey: `clip-${id}-${label}` });
  const lenSec = audioClipTicks(a, project.tempo) * secondsPerTick(project.tempo);
  const row = (label: string, value: number, max: number, onChange: (v: number) => void, testid: string) => (
    <label className="check-row">
      <span style={{ width: 80 }}>{label}</span>
      <input type="range" min={0} max={max} step={0.01} value={Math.min(value, max)} onChange={(e) => onChange(Number(e.target.value))} data-testid={testid} />
      <span style={{ width: 48, textAlign: 'right' }}>{value.toFixed(2)} s</span>
    </label>
  );
  return (
    <div>
      {row('Trim start', a.trim ?? 0, Math.max(0, a.seconds - 0.1), (v) => set('Trim sample start', (c) => {
        // Trimming keeps the rest of the sample where it was on the timeline.
        const spt = secondsPerTick(project.tempo);
        const was = c.trim ?? 0;
        const moved = Math.round((v - was) / spt);
        if (c.start + moved < 0) return;
        c.start += moved;
        const t = was + moved * spt;
        if (t > 0.0005) c.trim = t; else delete c.trim;
        if (c.length !== undefined) c.length = Math.max(1, c.length - moved);
      }), 'clip-trim')}
      {row('Fade in', a.fadeIn ?? 0, Math.min(10, lenSec / 2), (v) => set('Fade in', (c) => { if (v > 0) c.fadeIn = v; else delete c.fadeIn; }), 'clip-fadein')}
      {row('Fade out', a.fadeOut ?? 0, Math.min(10, lenSec / 2), (v) => set('Fade out', (c) => { if (v > 0) c.fadeOut = v; else delete c.fadeOut; }), 'clip-fadeout')}
    </div>
  );
}
