import { Updates } from './Updates';
import { midi, engine, useHistoryMeta, useMidiVersion, useProject, useSession } from '../state';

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
      <Updates />
      <span className="spacer" />
      <span title="MIDI devices">
        <span className={`dot${devices.length ? ' ok' : ''}`} /> {devices.length ? devices.map((d) => d.name).join(', ') : 'No MIDI device'}
      </span>
      <span title="Audio output">
        {session.audioError
          ? `Audio error: ${session.audioError}`
          : ctx
            ? `${(ctx.sampleRate / 1000).toFixed(1)} kHz, output latency ${Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000)} ms`
            : 'Audio off'}
      </span>
    </footer>
  );
}
