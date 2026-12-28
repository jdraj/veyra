import { useMemo, useRef, useState } from 'react';
import { INSTRUMENTS, MORE_BEATS, STARTER_BEATS } from '../../packs/builtin';
import { STARTER_SETS } from '../../packs/sets';
import { allPlaying } from '../../project/audible';
import { addBeatSet, clearPattern, duplicatePattern, newPattern, setPlayMode, setRecording } from '../actions';
import { addChannel, addInstrument, addStarterSet, openPianoRoll, openViolet, toggleMuteAll } from '../channels';
import { Glyph } from '../components/icons';
import { bridge } from '../platform';
import { engine, history, newProject, openProject, saveProject, session, setSession, update } from '../state';

/**
 * The command bar (Ctrl+K): type a few letters of anything Veyra can do and
 * press Enter. Arrow keys move, Esc closes. Matches every word you type, in
 * any order, against the name and the group.
 */

interface Command { label: string; group: string; keys?: string; run: () => void }

function commands(): Command[] {
  const s = session;
  const view = (label: string, keys: string | undefined, run: () => void): Command => ({ label, group: 'View', keys, run });
  return [
    { label: 'Play / pause', group: 'Transport', keys: 'Space', run: () => engine?.togglePlay() },
    { label: 'Stop', group: 'Transport', run: () => engine?.stop() },
    { label: s.recording ? 'Stop recording' : 'Record', group: 'Transport', keys: 'R', run: () => setRecording(!s.recording) },
    { label: 'Loop on / off', group: 'Transport', keys: 'L', run: () => update('Toggle loop', (p) => { p.loop.enabled = !p.loop.enabled; }) },
    { label: 'Metronome on / off', group: 'Transport', keys: 'M', run: () => setSession({ metronome: !s.metronome }) },
    { label: 'Pattern mode (loop this pattern)', group: 'Transport', run: () => setPlayMode('pattern') },
    { label: 'Song mode (play the timeline)', group: 'Transport', run: () => setPlayMode('song') },
    { label: allPlaying(history.get()) ? 'Mute all channels' : 'Play all channels (clear mutes and solos)', group: 'Mute and solo', run: toggleMuteAll },
    { label: 'New project', group: 'File', keys: 'Ctrl+N', run: () => void newProject() },
    { label: 'Open project...', group: 'File', keys: 'Ctrl+O', run: () => void openProject() },
    { label: 'Save', group: 'File', keys: 'Ctrl+S', run: () => void saveProject(false) },
    { label: 'Save as...', group: 'File', run: () => void saveProject(true) },
    { label: 'Export WAV...', group: 'File', run: () => setSession({ exportOpen: true, exportFormat: 'wav' }) },
    { label: 'Export MP3...', group: 'File', run: () => setSession({ exportOpen: true, exportFormat: 'mp3' }) },
    ...(bridge ? [{ label: s.autosaveFile ? 'Turn autosave off' : 'Turn autosave on', group: 'File', run: () => setSession({ autosaveFile: !s.autosaveFile }) }] : []),
    { label: 'Undo', group: 'Edit', keys: 'Ctrl+Z', run: () => history.undo() },
    { label: 'Redo', group: 'Edit', keys: 'Ctrl+Y', run: () => history.redo() },
    { label: 'New pattern', group: 'Pattern', run: newPattern },
    { label: 'Duplicate pattern', group: 'Pattern', run: duplicatePattern },
    { label: 'Clear pattern (drum steps)', group: 'Pattern', run: clearPattern },
    view('AI assistant', 'F4', () => setSession({ aiOpen: true })),
    view('Piano roll', 'F7', () => openPianoRoll()),
    view('Sound shaper (envelope, EQ, effects)', 'F8', () => setSession({ shaperOpen: true })),
    view('Violet synth', 'F10', () => openViolet()),
    view('Channel rack', 'F6', () => setSession({ dock: 'rack' })),
    view('Instruments (pads)', undefined, () => setSession({ dock: 'instruments' })),
    view('Mixer', 'F9', () => setSession({ dock: 'mixer' })),
    view('MIDI settings', undefined, () => setSession({ dock: 'midi' })),
    view('Keyboard shortcuts', 'F1', () => setSession({ help: 'shortcuts' })),
    view('Stop all sound', 'Esc', () => engine?.panic()),
    { label: 'Violet (synth with knobs)', group: 'Add channel', run: () => { if (addChannel({ kind: 'violet' })) setSession({ violetOpen: true }); } },
    { label: 'Synth (empty)', group: 'Add channel', run: () => { addChannel({ kind: 'synth' }); } },
    ...INSTRUMENTS.map((i) => ({ label: i.name, group: 'Add channel', run: () => addInstrument(i) })),
    ...STARTER_SETS.map((x) => ({ label: x.name, group: 'Starter set', run: () => addStarterSet(x) })),
    ...[...STARTER_BEATS.beats, ...MORE_BEATS.beats].map((b) => ({ label: b.name, group: 'Beat set', run: () => addBeatSet(b) })),
    ...(bridge?.updates ? [{ label: 'Check for updates', group: 'Help', run: () => void bridge!.updates.check() }] : []),
  ];
}

export function CommandBar() {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const all = useMemo(commands, []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = all.filter((c) => words.every((w) => `${c.label} ${c.group}`.toLowerCase().includes(w))).slice(0, 40);
  const at = Math.min(index, Math.max(0, found.length - 1));
  const close = () => setSession({ commandOpen: false });
  const run = (c: Command | undefined) => { if (!c) return; close(); c.run(); };
  const move = (d: number) => {
    const n = (at + d + found.length) % Math.max(1, found.length);
    setIndex(n);
    list.current?.children[n]?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <div className="modal-back cmd-back" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="cmd" role="dialog" aria-label="Command bar" data-testid="command-bar">
        <div className="cmd-input">
          <Glyph name="search" size={14} />
          <input
            autoFocus
            value={query}
            placeholder="Type a command: export mp3, mixer, add piano, trap beat..."
            aria-label="Command"
            onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
              else if (e.key === 'Enter') { e.preventDefault(); run(found[at]); }
              else if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); close(); }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmd-list" ref={list} role="listbox">
          {found.map((c, i) => (
            <button
              key={`${c.group}:${c.label}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              onPointerMove={() => setIndex(i)}
              onClick={() => run(c)}
            >
              <span className="cmd-label">{c.label}</span>
              <span className="cmd-group">{c.group}</span>
              {c.keys && <kbd>{c.keys}</kbd>}
            </button>
          ))}
          {!found.length && <div className="cmd-empty">Nothing matches "{query}".</div>}
        </div>
      </div>
    </div>
  );
}
