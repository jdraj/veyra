import { useEffect, useState } from 'react';
import { bridge, type UpdateStatus } from '../platform';

/** Version and updates, in the status bar. You decide when to download and when to restart. */
export function Updates() {
  const [version, setVersion] = useState<string | null>(null);
  const [status, setStatus] = useState<UpdateStatus>({ state: 'unsupported' });

  useEffect(() => {
    if (!bridge?.updates) return;
    void bridge.version().then(setVersion);
    void bridge.updates.status().then(setStatus);
    return bridge.updates.onStatus(setStatus);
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
          <button className="btn small on" onClick={() => void bridge!.updates.install()} title="Veyra closes, installs the update and reopens. You'll be asked to save first if needed.">Restart to update</button>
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
