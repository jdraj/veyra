import { useEffect, useState } from 'react';
import { getTarget } from '../../project/targets';
import { midi, setSession, useMidiVersion, useSession } from '../state';

const STATUS_TEXT = {
  starting: 'Looking for MIDI devices...',
  ready: '',
  unsupported: 'MIDI is not available here. Run Veyra as the desktop app, or use Chrome or Edge.',
  denied: 'Veyra was not allowed to use MIDI. Allow MIDI access and restart Veyra.',
  error: 'MIDI could not start on this computer. Restart Veyra; if it keeps happening, close other music apps and try again.',
};

export function MidiPanel() {
  useMidiVersion();
  const session = useSession();
  const outputs = [...midi.outputs.values()].filter((o) => o.connected);
  const clockMissing = session.clockOut && !outputs.some((o) => o.name === session.clockOut);
  const [, setNow] = useState(0);
  // Re-render a few times a second so the activity lights fade.
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 150);
    return () => clearInterval(id);
  }, []);
  const devices = [...midi.devices.values()].filter((d) => d.connected);
  const learning = midi.learnTarget ? getTarget(midi.learnTarget) : null;

  const rows: { control: string; target: string; source: string; learned: boolean }[] = [];
  for (const d of devices) {
    for (const m of d.profile.defaultMappings) {
      if (midi.mappings.all.some((x) => x.target === m.target)) continue;
      rows.push({ control: `${m.label} (CC ${m.controller})`, target: m.target, source: d.profile.name, learned: false });
    }
  }
  for (const m of midi.mappings.all) {
    rows.push({ control: `CC ${m.controller}, ch ${m.channel}`, target: m.target, source: m.deviceName ?? 'Any device', learned: true });
  }

  return (
    <div>
      {learning && (
        <div className="learn-banner">
          <span>MIDI Learn: move a knob on your controller to control <b>{learning.label}</b>.</span>
          <button className="btn small" onClick={() => midi.cancelLearn()}>Cancel</button>
        </div>
      )}
      <div className="midi-grid">
        <section>
          <div className="bank-label">Devices</div>
          {STATUS_TEXT[midi.status] && <div className="empty">{STATUS_TEXT[midi.status]}{midi.errorMessage ? ` (${midi.errorMessage})` : ''}</div>}
          {midi.status === 'ready' && devices.length === 0 && (
            <div className="empty">No MIDI devices connected. Plug in your MPK mini with its USB cable; it will appear here straight away. No driver is needed.</div>
          )}
          {devices.length > 0 && (
            <table className="table">
              <thead><tr><th /><th>Device</th><th>Profile</th></tr></thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id} data-testid="midi-device">
                    <td style={{ width: 16 }}><span className={`dot${performance.now() - d.lastActivity < 200 ? ' ok' : ''}`} title="Activity" /></td>
                    <td className="strong">{d.name}</td>
                    <td>{d.profile.id === 'generic' ? 'Generic (use MIDI Learn)' : d.profile.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="empty" style={{ marginTop: 8 }}>
            Pads on channel 10 play the drums, keys play the synth, and the joystick bends pitch and opens the filter.
            Right-click any knob in Veyra and choose MIDI Learn to control it from your hardware.
          </div>

          <div className="bank-label" style={{ marginTop: 14 }}>MIDI clock out</div>
          <div className="clock-row">
            <select
              aria-label="Send MIDI clock to"
              value={session.clockOut ?? ''}
              onChange={(e) => setSession({ clockOut: e.target.value || null })}
              data-testid="clock-out"
            >
              <option value="">Off</option>
              {outputs.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
              {clockMissing && <option value={session.clockOut!}>{session.clockOut} (not connected)</option>}
            </select>
          </div>
          <div className="empty" style={{ marginTop: 6 }}>
            Sends Veyra's tempo, start and stop to your controller while playing, so its arpeggiator follows the beat.
            On the MPK mini MK3, set the arpeggiator clock to External in the MPK mini MK3 Program Editor.
          </div>
        </section>

        <section>
          <div className="bank-label">Knob mappings</div>
          {rows.length === 0 ? (
            <div className="empty">No mappings yet. Connect a controller or use MIDI Learn.</div>
          ) : (
            <table className="table">
              <thead><tr><th>Control</th><th>Controls</th><th>From</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.target}-${r.control}`}>
                    <td className="strong">{r.control}</td>
                    <td>{getTarget(r.target)?.label ?? r.target}</td>
                    <td>{r.learned ? 'MIDI Learn' : r.source}</td>
                    <td style={{ textAlign: 'right' }}>
                      {r.learned && <button className="btn small ghost" onClick={() => midi.mappings.remove(r.target)} title="Remove this mapping">Remove</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {midi.mappings.all.length > 0 && (
            <button className="btn small" style={{ marginTop: 8 }} onClick={() => midi.mappings.clear()}>Reset learned mappings</button>
          )}
        </section>

        <section>
          <div className="bank-label">Monitor</div>
          <div className="monitor" data-testid="midi-monitor">
            {midi.monitor.length === 0 ? <div className="empty">Play something on your controller to see its messages here.</div> : midi.monitor.map((m, i) => <div key={`${m.at}-${i}`}>{m.text}</div>)}
          </div>
        </section>
      </div>
    </div>
  );
}
