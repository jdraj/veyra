import { STARTER_PAD_ORDER } from '../../project/model';
import { engine, kit, useSession } from '../state';

/** The sound library. Phase 1 shows the starter kit; click a sound to hear it. */
export function SoundBrowser() {
  useSession();
  const sounds = kit ? [...kit.sounds.values()] : [];
  return (
    <aside className="browser" aria-label="Sound library">
      <div className="panel-title">Sounds</div>
      <div className="list">
        <div className="folder">{kit?.manifest.name ?? 'Starter kit'}</div>
        {sounds.length === 0 && <div className="hint">Loading sounds...</div>}
        {sounds
          .sort((a, b) => STARTER_PAD_ORDER.indexOf(a.id) - STARTER_PAD_ORDER.indexOf(b.id))
          .map((s) => {
            const pad = STARTER_PAD_ORDER.indexOf(s.id);
            return (
              <button key={s.id} className="item" onClick={() => engine?.previewSound(s.id)} title={`Preview ${s.name}`}>
                <span>{s.name}</span>
                {pad >= 0 && <span className="meta">Pad {pad + 1}</span>}
              </button>
            );
          })}
      </div>
      <div className="hint" style={{ marginTop: 'auto' }}>Click a sound to preview it. Importing your own samples comes with the step sequencer.</div>
    </aside>
  );
}
