import { useEffect, useState } from 'react';
import { bridge, type UpdateStatus } from '../platform';
import { installUpdate, setSession, toast } from '../state';

/** Version and updates, in the status bar. You decide when to download and when to restart. */
export function Updates() {
  const [version, setVersion] = useState<string | null>(null);
  const [status, setStatus] = useState<UpdateStatus>({ state: 'unsupported' });

  useEffect(() => {
    if (!bridge?.updates) return;
    void bridge.version().then(setVersion);
    void bridge.updates.status().then(setStatus);
    return bridge.updates.onStatus((s) => {
      // Veyra checks by itself every few hours: say so when it finds something.
      if (s.state === 'available') toast(`Veyra ${s.version} is available. Download it from the bottom right when you're ready.`);
      setStatus(s);
    });
  }, []);

  if (!bridge?.updates) return null;
  const v = version ? `Veyra ${version}` : 'Veyra';

  switch (status.state) {
    case 'unsupported':
      return <span title="Updates work in the installed app">{v} (dev)</span>;
    case 'checking':
      return <span>{v} · checking for updates...</span>;
    case 'available':
      return (
        <span className="update">
          {v} · <b>Update {status.version} available</b>
          <button className="btn small on" onClick={() => void bridge!.updates.download()}>Download</button>
        </span>
      );
    case 'downloading':
      return <span>{v} · downloading update {status.percent}%</span>;
    case 'ready':
      return (
        <span className="update">
          {v} · <b>Update {status.version} ready</b>
          <button className="btn small on" onClick={() => void installUpdate()} title="Veyra saves your project (or asks), closes, installs the update and reopens." data-testid="update-restart">Restart to update</button>
        </span>
      );
    case 'error':
      return (
        <span className="update" title={status.message}>
          {v} · update check failed
          <button className="btn small" onClick={() => void bridge!.updates.check()}>Try again</button>
        </span>
      );
    default:
      return (
        <span className="update">
          {v}{status.state === 'none' ? ' · up to date' : ''}
          <button className="btn small ghost" onClick={() => void bridge!.updates.check()}>Check for updates</button>
        </span>
      );
  }
}

/** Asked before an update restarts Veyra, when the project has unsaved changes and no file to save to. */
export function UpdateSaveDialog() {
  return (
    <div className="modal-back">
      <div className="modal" role="dialog" aria-label="Save before updating" data-testid="update-save-dialog">
        <h2>Save before updating?</h2>
        <p className="note" style={{ fontSize: 12 }}>
          Veyra closes to install the update. Your project has changes that aren't saved yet.
        </p>
        <div className="actions">
          <button className="btn" onClick={() => setSession({ updatePrompt: false })}>Cancel</button>
          <button className="btn" onClick={() => void installUpdate('discard')} title="A recovery copy is kept and offered back when Veyra reopens">Update without saving</button>
          <button className="btn on" onClick={() => void installUpdate('save')}>Save and update</button>
        </div>
      </div>
    </div>
  );
}
