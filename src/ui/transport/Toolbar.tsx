import { useEffect, useRef, useState } from 'react';
import { formatPosition, formatTime, SNAP_OPTIONS, clampTempo, secondsPerTick, type Snap } from '../../engine/transport/timing';
import { Glyph, Icon } from '../components/icons';
import { Knob } from '../components/Knob';
import { Meter } from '../components/Meter';
import { useFrame } from '../components/useFrame';
import { setPlayMode, setRecording } from '../actions';
import { engine, kit, saveProject, setSession, update, useActiveKey, useProject, useSession, useTransportPlaying } from '../state';
import { openPianoRoll, openViolet } from '../channels';
import { AiButton } from '../ai/AiGlow';
import { padOfKey } from '../../project/model';

const SNAP_LABELS: Record<Snap, string> = { bar: 'Bar', beat: 'Beat', '1/8': '1/8', '1/16': '1/16', off: 'Off' };

export function Toolbar() {
  const project = useProject();
  const session = useSession();
  const playing = useTransportPlaying();

  return (
    <header className="toolbar">
      <div className="group">
        <button className="btn ghost" title="Save project (Ctrl+S). Shift-click: Save as" aria-label="Save" onClick={(e) => void saveProject(e.shiftKey)}><Icon.save /></button>
        <button className="btn ghost" title="Export audio as WAV or MP3 (Ctrl+E)" aria-label="Export audio" onClick={() => setSession({ exportOpen: true })}><Icon.export /></button>
      </div>
      <div className="sep" />

      <div className="seg" role="group" aria-label="Play mode" title="Pattern: loop the selected pattern. Song: play the timeline.">
        <button className={session.playMode === 'pattern' ? 'on' : ''} aria-pressed={session.playMode === 'pattern'} onClick={() => setPlayMode('pattern')} style={{ height: 30 }}><Glyph name="pattern" size={14} />Pattern</button>
        <button className={session.playMode === 'song' ? 'on' : ''} aria-pressed={session.playMode === 'song'} onClick={() => setPlayMode('song')} style={{ height: 30 }}><Glyph name="song" size={14} />Song</button>
      </div>

      <div className="group">
        <button className={`btn${playing ? ' on' : ''}`} title={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'} onClick={() => engine?.togglePlay()} disabled={!engine}>{playing ? <Icon.pause /> : <Icon.play />}</button>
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
        className="metro-volume"
        style={{ width: 56, accentColor: 'var(--accent)' }}
        onChange={(e) => setSession({ metronomeVolume: Number(e.target.value) })}
      />

      <div className="field" title="Snap: where the playhead and loop edges land on the timeline">
        <label>Snap</label>
        <select aria-label="Snap" value={project.snap} onChange={(e) => update('Change snap', (p) => { p.snap = e.target.value as Snap; })}>
          {SNAP_OPTIONS.map((s) => <option key={s} value={s}>{SNAP_LABELS[s]}</option>)}
        </select>
      </div>

      <PianoRollButton />
      <button
        className={`btn icon-only${session.shaperOpen ? ' on' : ''}`}
        title="Sound shaper (F8): envelope, EQ and effects for the selected channel"
        aria-label="Sound shaper"
        aria-pressed={session.shaperOpen}
        onClick={() => setSession({ shaperOpen: !session.shaperOpen })}
        data-testid="shaper-button"
      >
        <Glyph name="shaper" size={15} />
      </button>
      <button
        className={`btn icon-only${session.violetOpen ? ' on' : ''}`}
        title="Violet (F10): the synth with knobs you can turn while it plays"
        aria-label="Violet synth"
        aria-pressed={session.violetOpen}
        onClick={() => (session.violetOpen ? setSession({ violetOpen: false }) : openViolet())}
        data-testid="violet-button"
      >
        <Glyph name="violet" size={15} />
      </button>
      <AiButton />

      <div className="spacer" />

      <div className="group" style={{ gap: 8 }}>
        <span className="master-label" style={{ color: 'var(--text-3)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Master</span>
        <span className="master-meter"><Meter read={() => engine?.meters().master ?? 0} width={90} height={6} horizontal /></span>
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
    <div className="position" title="Time (minutes:seconds), and position (bar.beat.sixteenth)" data-testid="position">
      <div className="time" ref={time}>0:00.000</div>
      <div className="bars" ref={bars}>1.1.1</div>
    </div>
  );
}

function PianoRollButton() {
  const project = useProject();
  const session = useSession();
  const key = useActiveKey();
  const pad = padOfKey(key);
  const drums = project.channels.find((c) => c.kind === 'drums');
  const name = pad !== null
    ? kit?.sounds.get(drums?.kind === 'drums' ? drums.pads[pad].soundId : '')?.name ?? `Pad ${pad + 1}`
    : project.channels.find((c) => c.id === key)?.name ?? '';
  return (
    <button
      className={`btn roll-btn${session.pianoOpen ? ' on' : ''}`}
      title={`Piano roll for ${name} (F7). Select another channel in the channel rack to switch.`}
      aria-label="Piano roll"
      aria-pressed={session.pianoOpen}
      onClick={() => (session.pianoOpen ? setSession({ pianoOpen: false }) : openPianoRoll())}
      data-testid="piano-roll-button"
    >
      <Glyph name="piano" size={15} />
      <span className="roll-btn-name">{name}</span>
    </button>
  );
}

/**
 * Tempo: drag the number up or down (Shift for fine steps), scroll over it,
 * or click it and type a value.
 */
function TempoField({ tempo }: { tempo: number }) {
  const [text, setText] = useState(String(tempo));
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<{ y: number; v: number; moved: boolean } | null>(null);
  useEffect(() => { if (!editing) setText(String(tempo)); }, [tempo, editing]);

  const set = (v: number) => update('Change tempo', (p) => { p.tempo = clampTempo(Math.round(v * 100) / 100); }, { mergeKey: 'tempo' });
  const commit = () => {
    setEditing(false);
    const v = Number(text);
    if (Number.isFinite(v) && v > 0) set(v);
    else setText(String(tempo));
  };
  const startDrag = (e: React.PointerEvent) => {
    if (editing || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, v: tempo, moved: false };
  };
  const moveDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = d.y - e.clientY;
    if (!d.moved && Math.abs(dy) < 3) return;
    d.moved = true;
    document.body.classList.add('tempo-drag');
    // 1 BPM per 3 pixels; Shift for 0.1 BPM steps.
    set(e.shiftKey ? d.v + Math.round(dy / 3) / 10 : Math.round(d.v + dy / 3));
  };
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    document.body.classList.remove('tempo-drag');
    // A click without dragging: type a value.
    if (d && !d.moved) { setEditing(true); requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); }); }
  };

  return (
    <div className="field tempo" title="Tempo in BPM. Drag up/down (Shift: fine), scroll, or click to type">
      <label>BPM</label>
      <input
        ref={input}
        aria-label="Tempo"
        className={`num${editing ? '' : ' draggable'}`}
        value={text}
        readOnly={!editing}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onFocus={(e) => { if (!drag.current) { setEditing(true); e.target.select(); } }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') { setText(String(tempo)); setEditing(false); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'ArrowUp') { e.preventDefault(); set(tempo + (e.shiftKey ? 0.01 : 1)); }
          if (e.key === 'ArrowDown') { e.preventDefault(); set(tempo - (e.shiftKey ? 0.01 : 1)); }
        }}
        onWheel={(e) => set(tempo - Math.sign(e.deltaY) * (e.shiftKey ? 0.01 : 1))}
        style={{ width: 56 }}
        data-testid="tempo"
      />
    </div>
  );
}
