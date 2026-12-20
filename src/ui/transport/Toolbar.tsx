import { useEffect, useRef, useState } from 'react';
import { formatPosition, formatTime, SNAP_OPTIONS, clampTempo, secondsPerTick, type Snap } from '../../engine/transport/timing';
import { Icon, Logo } from '../components/icons';
import { Knob } from '../components/Knob';
import { Meter } from '../components/Meter';
import { useFrame } from '../components/useFrame';
import { setPlayMode, setRecording } from '../actions';
import { engine, history, newProject, openProject, saveProject, setSession, update, useHistoryMeta, useProject, useSession, useTransportPlaying } from '../state';

const SNAP_LABELS: Record<Snap, string> = { bar: 'Bar', beat: 'Beat', '1/8': '1/8', '1/16': '1/16', off: 'Off' };

export function Toolbar() {
  const project = useProject();
  const meta = useHistoryMeta();
  const session = useSession();
  const playing = useTransportPlaying();

  return (
    <header className="toolbar">
      <div className="brand"><Logo /> Veyra</div>
      <div className="sep" />

      <div className="group">
        <button className="btn ghost" title="New project (Ctrl+N)" onClick={newProject}><Icon.file /></button>
        <button className="btn ghost" title="Open project (Ctrl+O)" onClick={() => void openProject()}><Icon.open /></button>
        <button className="btn ghost" title="Save project (Ctrl+S). Shift-click: Save as" onClick={(e) => void saveProject(e.shiftKey)}><Icon.save /></button>
        <button className="btn ghost" title="Export audio as WAV (Ctrl+E)" aria-label="Export audio" onClick={() => setSession({ exportOpen: true })}><Icon.export /></button>
      </div>
      <div className="sep" />

      <div className="seg" role="group" aria-label="Play mode" title="Pattern: loop the selected pattern. Song: play the timeline.">
        <button className={session.playMode === 'pattern' ? 'on' : ''} aria-pressed={session.playMode === 'pattern'} onClick={() => setPlayMode('pattern')} style={{ height: 30 }}>Pattern</button>
        <button className={session.playMode === 'song' ? 'on' : ''} aria-pressed={session.playMode === 'song'} onClick={() => setPlayMode('song')} style={{ height: 30 }}>Song</button>
      </div>

      <div className="group">
        <button className={`btn${playing ? ' on' : ''}`} title="Play / pause (Space)" aria-label="Play" aria-pressed={playing} onClick={() => engine?.togglePlay()} disabled={!engine}><Icon.play /></button>
        <button
          className={`btn rec${session.recording ? ' armed' : ''}`}
          title="Record (R): while playing, pad hits are written into the current pattern on the nearest step"
          aria-label="Record"
          aria-pressed={session.recording}
          onClick={() => setRecording(!session.recording)}
          disabled={!engine}
        ><Icon.record /></button>
        <button className="btn" title="Stop (returns to where playback started; press again to go to the start)" aria-label="Stop" onClick={() => engine?.stop()} disabled={!engine}><Icon.stop /></button>
        <button
          className={`btn${project.loop.enabled ? ' on' : ''}`}
          title="Loop the selected region (L)"
          aria-label="Loop"
          aria-pressed={project.loop.enabled}
          onClick={() => update(project.loop.enabled ? 'Loop off' : 'Loop on', (p) => { p.loop.enabled = !p.loop.enabled; })}
        ><Icon.loop /></button>
      </div>

      <PositionDisplay />

      <TempoField tempo={project.tempo} />

      <div className="field" title="Time signature">
        <label>Sig</label>
        <select
          aria-label="Beats per bar"
          value={project.timeSignature.numerator}
          onChange={(e) => update('Change time signature', (p) => { p.timeSignature.numerator = Number(e.target.value); })}
        >
          {Array.from({ length: 16 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span style={{ color: 'var(--text-3)' }}>/</span>
        <select
          aria-label="Beat unit"
          value={project.timeSignature.denominator}
          onChange={(e) => update('Change time signature', (p) => { p.timeSignature.denominator = Number(e.target.value); })}
        >
          {[2, 4, 8, 16].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>

      <button
        className={`btn${session.metronome ? ' on' : ''}`}
        title="Metronome (M). The click is never included in exports."
        aria-label="Metronome"
        aria-pressed={session.metronome}
        onClick={() => setSession({ metronome: !session.metronome })}
      ><Icon.metronome /></button>
      <input
        type="range" min={0} max={1} step={0.01} value={session.metronomeVolume}
        aria-label="Metronome volume" title="Metronome volume"
        style={{ width: 56, accentColor: 'var(--accent)' }}
        onChange={(e) => setSession({ metronomeVolume: Number(e.target.value) })}
      />

      <div className="field" title="Snap: where the playhead and loop edges land on the timeline">
        <label>Snap</label>
        <select aria-label="Snap" value={project.snap} onChange={(e) => update('Change snap', (p) => { p.snap = e.target.value as Snap; })}>
          {SNAP_OPTIONS.map((s) => <option key={s} value={s}>{SNAP_LABELS[s]}</option>)}
        </select>
      </div>

      <div className="group">
        <button className="btn ghost" title={meta.canUndo ? `Undo ${meta.undoLabel?.toLowerCase()} (Ctrl+Z)` : 'Nothing to undo'} aria-label="Undo" disabled={!meta.canUndo} onClick={() => history.undo()}><Icon.undo /></button>
        <button className="btn ghost" title={meta.canRedo ? `Redo ${meta.redoLabel?.toLowerCase()} (Ctrl+Y)` : 'Nothing to redo'} aria-label="Redo" disabled={!meta.canRedo} onClick={() => history.redo()}><Icon.redo /></button>
      </div>

      <div className="spacer" />

      <div className="group" style={{ gap: 8 }}>
        <span style={{ color: 'var(--text-3)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Master</span>
        <Meter read={() => engine?.meters().master ?? 0} width={90} height={6} horizontal />
        <Knob target="master.volume" label="Master" size={28} compact />
      </div>
    </header>
  );
}

function PositionDisplay() {
  const project = useProject();
  const bars = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLDivElement>(null);
  useFrame(() => {
    const tick = engine?.position ?? 0;
    if (bars.current) bars.current.textContent = formatPosition(tick, project.timeSignature);
    if (time.current) time.current.textContent = formatTime(tick * secondsPerTick(project.tempo));
  });
  return (
    <div className="position" title="Position: bar.beat.sixteenth, and minutes:seconds" data-testid="position">
      <div className="bars" ref={bars}>1.1.1</div>
      <div className="time" ref={time}>0:00.000</div>
    </div>
  );
}

function TempoField({ tempo }: { tempo: number }) {
  const [text, setText] = useState(String(tempo));
  const [editing, setEditing] = useState(false);
  const drag = useRef<{ y: number; v: number; moved: boolean } | null>(null);
  useEffect(() => { if (!editing) setText(String(tempo)); }, [tempo, editing]);

  const set = (v: number) => update('Change tempo', (p) => { p.tempo = clampTempo(v); }, { mergeKey: 'tempo' });
  const commit = () => {
    setEditing(false);
    const v = Number(text);
    if (Number.isFinite(v) && v > 0) set(v);
    else setText(String(tempo));
  };

  return (
    <div className="field" title="Tempo in BPM. Type a value, drag up/down, or scroll (Shift for 0.01 steps)">
      <label
        style={{ cursor: 'ns-resize' }}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); drag.current = { y: e.clientY, v: tempo, moved: false }; }}
        onPointerMove={(e) => { if (drag.current) { drag.current.moved = true; set(Math.round(drag.current.v + (drag.current.y - e.clientY) / 3)); } }}
        onPointerUp={() => { drag.current = null; }}
      >BPM</label>
      <input
        aria-label="Tempo"
        className="num"
        value={text}
        onFocus={(e) => { setEditing(true); e.target.select(); }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') { setText(String(tempo)); setEditing(false); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'ArrowUp') { e.preventDefault(); set(tempo + (e.shiftKey ? 0.01 : 1)); }
          if (e.key === 'ArrowDown') { e.preventDefault(); set(tempo - (e.shiftKey ? 0.01 : 1)); }
        }}
        onWheel={(e) => set(tempo - Math.sign(e.deltaY) * (e.shiftKey ? 0.01 : 1))}
        style={{ width: 52 }}
      />
    </div>
  );
}
