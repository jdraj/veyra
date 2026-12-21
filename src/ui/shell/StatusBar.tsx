import { Updates } from './Updates';
import { midi, engine, setSession, toast, useHistoryMeta, useMidiVersion, useProject, useSession } from '../state';
import { openMenu } from '../components/ContextMenu';

function latencyMenu(e: React.MouseEvent, current: 'low' | 'standard') {
  const pick = (v: 'low' | 'standard') => () => {
    if (v === current) return;
    setSession({ audioBuffer: v });
    toast('Restart Veyra to use the new audio buffer size.');
  };
  openMenu(e.clientX, e.clientY - 70, [
    { label: `${current === 'low' ? '✓ ' : ''}Lowest latency (default)`, action: pick('low') },
    { label: `${current === 'standard' ? '✓ ' : ''}Standard (use if you hear crackles)`, action: pick('standard') },
  ], 'Audio buffer');
}

export function StatusBar() {
  const project = useProject();
  const meta = useHistoryMeta();
  const session = useSession();
  useMidiVersion();
  const devices = [...midi.devices.values()].filter((d) => d.connected);
  const ctx = engine?.ctx as AudioContext | undefined;
  return (
    <footer className="statusbar">
      <span>{project.name}{meta.dirty ? ' (unsaved)' : ''}</span>
      {session.lastAutosave && (
        <span title={`Autosaved to ${session.filePath ?? 'the project file'}. Turn it off in the File menu.`}>
          Autosaved {new Date(session.lastAutosave).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      )}
      <Updates />
      <span className="spacer" />
      <span title="MIDI devices">
        <span className={`dot${devices.length ? ' ok' : ''}`} /> {devices.length ? devices.map((d) => d.name).join(', ') : 'No MIDI device'}
      </span>
      {session.audioError ? (
        <span>Audio error: {session.audioError}</span>
      ) : ctx ? (
        <button
          className="btn small ghost"
          onClick={(e) => latencyMenu(e, session.audioBuffer)}
          title={`Buffer ${Math.round((ctx.baseLatency || 0) * 1000)} ms + Windows and device ${Math.round((ctx.outputLatency || 0) * 1000)} ms. Click to change the buffer size.`}
          data-testid="latency"
        >
          {(ctx.sampleRate / 1000).toFixed(1)} kHz, output latency {Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000)} ms
        </button>
      ) : (
        <span>Audio off</span>
      )}
    </footer>
  );
}
