import { useEffect, useRef, useState } from 'react';
import { clearPadInPattern, duplicateDrumSound, removePadFromRack, copyClip, deleteClip, duplicateClip, loadPadSample, makeClipUnique, pasteClip, resetPadSound } from '../actions';
import { addChannelMenuAt } from '../sequencer/ChannelRack';
import { Glyph, Icon, Logo } from '../components/icons';
import { CREDITS } from './credits';
import { bridge } from '../platform';
import { AUTOSAVE_FILE_MINUTES, engine, history, newProject, openProject, openRecentProject, saveProject, session, setSession, useHistoryMeta, useSession } from '../state';
import { deleteChannel, duplicateChannel, openPianoRoll, openViolet } from '../channels';
import { isInstrument, padOfKey } from '../../project/model';

/**
 * The menu bar along the top (File, Edit, View, Help), with undo and redo
 * beside it. Every entry runs the same action as its shortcut or button.
 */

interface Entry {
  label: string;
  keys?: string;
  run?: () => void;
  disabled?: boolean;
  checked?: boolean;
  /** A second level that opens to the side on hover. */
  sub?: Entry[];
  title?: string;
}
type Item = Entry | 'sep';
interface Menu { id: string; label: string; items: () => Item[] }

export function MenuBar() {
  const meta = useHistoryMeta();
  const s = useSession();
  const [open, setOpen] = useState<string | null>(null);
  // Recent project files, read fresh each time the File menu opens.
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { if (open === 'file' && bridge?.recentProjects) void bridge.recentProjects().then(setRecent); }, [open]);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', key); };
  }, [open]);

  const dock = (d: typeof s.dock) => () => setSession({ dock: d });
  /** Rename, duplicate and delete for the selected channel; load, reset and clear for a drum sound. */
  const channelItems = (): Item[] => {
    const p = history.get();
    const pad = padOfKey(s.selectedChannel);
    if (pad !== null) {
      return [
        { label: 'Load sample onto this drum sound...', run: () => loadPadSample(pad) },
        { label: 'Reset drum sound to the starter sound', run: () => resetPadSound(pad) },
        { label: 'Duplicate drum sound', run: () => duplicateDrumSound(pad) },
        { label: 'Clear drum sound in this pattern', run: () => clearPadInPattern(pad) },
        { label: 'Remove drum sound from the rack', run: () => removePadFromRack(pad) },
      ];
    }
    const ch = p.channels.find((c) => c.id === s.selectedChannel);
    const ok = !!ch && isInstrument(ch);
    return [
      { label: 'Rename channel', keys: 'F2', run: () => setSession({ renamingChannel: s.selectedChannel, dock: 'rack' }), disabled: !ok },
      { label: 'Duplicate channel', run: () => duplicateChannel(s.selectedChannel), disabled: !ok },
      { label: 'Delete channel', run: () => deleteChannel(s.selectedChannel), disabled: !ok },
    ];
  };
  const menus: Menu[] = [
    {
      id: 'file', label: 'File', items: () => [
        { label: 'New project', keys: 'Ctrl+N', run: newProject },
        { label: 'Open...', keys: 'Ctrl+O', run: () => void openProject() },
        ...(bridge ? [{
          label: 'Open recent', disabled: !recent.length,
          sub: recent.map((f) => ({ label: f.split(/[\\/]/).pop()!.replace(/\.veyra$/i, ''), title: f, run: () => void openRecentProject(f) })),
        }] : []),
        'sep',
        { label: 'Save', keys: 'Ctrl+S', run: () => void saveProject(false) },
        { label: 'Save as...', keys: 'Ctrl+Shift+S', run: () => void saveProject(true) },
        ...(bridge ? [{ label: `Autosave (every ${AUTOSAVE_FILE_MINUTES} mins)`, run: () => setSession({ autosaveFile: !s.autosaveFile }), checked: s.autosaveFile }] : []),
        'sep',
        {
          label: 'Export audio', keys: 'Ctrl+E', sub: [
            { label: 'WAV (lossless)...', run: () => setSession({ exportOpen: true, exportFormat: 'wav' }) },
            { label: 'MP3 (smaller file)...', run: () => setSession({ exportOpen: true, exportFormat: 'mp3' }) },
          ],
        },
        ...(bridge ? ['sep' as const, { label: 'Exit', keys: 'Alt+F4', run: () => window.close() }] : []),
      ],
    },
    {
      id: 'edit', label: 'Edit', items: () => [
        { label: meta.canUndo ? `Undo ${meta.undoLabel?.toLowerCase() ?? ''}` : 'Undo', keys: 'Ctrl+Z', run: () => history.undo(), disabled: !meta.canUndo },
        { label: meta.canRedo ? `Redo ${meta.redoLabel?.toLowerCase() ?? ''}` : 'Redo', keys: 'Ctrl+Y', run: () => history.redo(), disabled: !meta.canRedo },
        'sep',
        { label: 'Copy clip', keys: 'Ctrl+C', run: () => { if (session.selectedClip) copyClip(session.selectedClip); }, disabled: !s.selectedClip },
        { label: 'Paste clip', keys: 'Ctrl+V', run: pasteClip },
        { label: 'Duplicate clip', keys: 'Ctrl+D', run: () => { if (session.selectedClip) duplicateClip(session.selectedClip); }, disabled: !s.selectedClip },
        { label: 'Delete clip', keys: 'Del', run: () => { if (session.selectedClip) deleteClip(session.selectedClip); }, disabled: !s.selectedClip },
        { label: 'Make clip unique', run: () => { if (session.selectedClip) makeClipUnique(session.selectedClip); }, disabled: !s.selectedClip },
        'sep',
        ...channelItems(),
        'sep',
        { label: 'Add channel...', run: () => { const r = bar.current!.getBoundingClientRect(); addChannelMenuAt(r.left + 60, r.bottom + 4); } },
      ],
    },
    {
      id: 'view', label: 'View', items: () => [
        { label: 'Piano roll', keys: 'F7', run: () => (s.pianoOpen ? setSession({ pianoOpen: false }) : openPianoRoll()), checked: s.pianoOpen },
        { label: 'AI assistant', keys: 'F4', run: () => setSession({ aiOpen: !s.aiOpen }), checked: s.aiOpen },
        { label: 'Sound shaper', keys: 'F8', run: () => setSession({ shaperOpen: !s.shaperOpen }), checked: s.shaperOpen },
        { label: 'Violet synth', keys: 'F10', run: () => (s.violetOpen ? setSession({ violetOpen: false }) : openViolet()), checked: s.violetOpen },
        'sep',
        { label: 'Channel rack', keys: 'F6', run: dock('rack'), checked: s.dock === 'rack' },
        { label: 'Instruments', run: dock('instruments'), checked: s.dock === 'instruments' },
        { label: 'Mixer', keys: 'F9', run: dock('mixer'), checked: s.dock === 'mixer' },
        { label: 'MIDI', run: dock('midi'), checked: s.dock === 'midi' },
        'sep',
        { label: 'Metronome', keys: 'M', run: () => setSession({ metronome: !session.metronome }), checked: s.metronome },
        { label: 'Stop all sound', keys: 'Esc', run: () => engine?.panic() },
      ],
    },
    {
      id: 'help', label: 'Help', items: () => [
        { label: 'Command bar (find any action)', keys: 'Ctrl+K', run: () => setSession({ commandOpen: true }) },
        { label: 'Keyboard shortcuts', keys: 'F1', run: () => setSession({ help: 'shortcuts' }) },
        ...(bridge?.updates ? [{ label: 'Check for updates', run: () => void bridge!.updates.check() }] : []),
        'sep',
        { label: 'About Veyra', run: () => setSession({ help: 'about' }) },
      ],
    },
  ];

  return (
    <nav className="menubar" ref={bar} aria-label="Menu bar">
      <span className="menubar-logo"><Logo size={16} /><b>Veyra</b></span>
      {menus.map((m) => (
        <div key={m.id} className="menubar-menu">
          <button
            className={`menubar-btn${open === m.id ? ' open' : ''}`}
            aria-haspopup="menu"
            aria-expanded={open === m.id}
            onPointerDown={(e) => { e.preventDefault(); setOpen(open === m.id ? null : m.id); }}
            onPointerEnter={() => { if (open && open !== m.id) setOpen(m.id); }}
            data-testid={`menu-${m.id}`}
          >{m.label}</button>
          {open === m.id && (
            <div className="menubar-drop" role="menu">
              {m.items().map((it, i) => it === 'sep'
                ? <div key={`sep-${i}`} className="menu-sep" />
                : (
                  <MenuEntry key={it.label} it={it} close={() => setOpen(null)} />
                ))}
            </div>
          )}
        </div>
      ))}
      <div className="menubar-sep" />
      <button className="icon-btn" title={meta.canUndo ? `Undo ${meta.undoLabel?.toLowerCase()} (Ctrl+Z)` : 'Nothing to undo'} aria-label="Undo" disabled={!meta.canUndo} onClick={() => history.undo()}><Icon.undo /></button>
      <button className="icon-btn" title={meta.canRedo ? `Redo ${meta.redoLabel?.toLowerCase()} (Ctrl+Y)` : 'Nothing to redo'} aria-label="Redo" disabled={!meta.canRedo} onClick={() => history.redo()}><Icon.redo /></button>
      <span className="menubar-title">{s.filePath ? s.filePath.split(/[\\/]/).pop() : 'Untitled'}{meta.dirty ? ' *' : ''}</span>
    </nav>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['R', 'Record'],
  ['L', 'Loop on/off'],
  ['M', 'Metronome on/off'],
  ['Ctrl+K', 'Command bar: type to find any action'],
  ['F4', 'AI assistant'],
  ['F7', 'Piano roll'],
  ['F8', 'Sound shaper: envelope, EQ and effects'],
  ['F10', 'Violet, the synth with knobs'],
  ['F6 / F9', 'Channel rack / Mixer'],
  ['F2', 'Rename the selected channel'],
  ['Right-click', 'Delete: a clip, a channel, a drum sound, a step (right-drag erases a run of steps)'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['Ctrl+N / O / S', 'New / open / save'],
  ['Ctrl+E', 'Export audio'],
  ['Ctrl+C / V / D', 'Copy / paste / duplicate the selected clip (copies go to the next bar on the right)'],
  ['Delete', 'Delete the selected clip or notes'],
  ['Esc', 'Stop all sound, cancel MIDI learn'],
  ['Piano roll: Ctrl+A', 'Select every note'],
  ['Piano roll: Ctrl-drag', 'Draw a box to select notes'],
  ['Piano roll: Ctrl+C / V', 'Copy / paste notes (pasted notes stay selected to drag)'],
  ['Piano roll: Ctrl+D', 'Duplicate the selected notes after themselves'],
  ['Piano roll: arrows', 'Move notes up/down (Shift: an octave)'],
  ['Piano roll: Alt+scroll', 'Note velocity'],
];

/** Help dialogs: keyboard shortcuts and About. */
export function HelpDialog() {
  const s = useSession();
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => { if (bridge) void bridge.version().then(setVersion); }, []);
  if (!s.help) return null;
  const close = () => setSession({ help: null });
  return (
    <div className="modal-back" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal" role="dialog" aria-label={s.help === 'about' ? 'About Veyra' : 'Keyboard shortcuts'} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
        {s.help === 'about' ? (
          <>
            <div className="about-head"><Logo size={36} /><div><h2>Veyra</h2><p className="note">Flow of Sound. {version ? `Version ${version}.` : ''}</p></div></div>
            <p className="note" style={{ fontSize: 12 }}>
              A music studio for making beats, melodies and full songs. Every built-in sound, instrument and pattern is free to use in your music.
            </p>
            <h3 className="credits-title">Recorded sounds</h3>
            <ul className="credits note">
              {CREDITS.map((c) => <li key={c.what}><b>{c.what}</b>: {c.who}. {c.licence}</li>)}
            </ul>
            <p className="note">Recordings were trimmed, tuned and evened out for Veyra. Everything else was made for Veyra.</p>
          </>
        ) : (
          <>
            <h2><Glyph name="help" size={16} /> Keyboard shortcuts</h2>
            <table className="table shortcuts"><tbody>
              {SHORTCUTS.map(([k, what]) => <tr key={k}><td className="strong num">{k}</td><td>{what}</td></tr>)}
            </tbody></table>
          </>
        )}
        <div className="actions"><button className="btn on" autoFocus onClick={close}>Close</button></div>
      </div>
    </div>
  );
}

/** One menu line; one with `sub` opens a second level beside it on hover (or click). */
function MenuEntry({ it, close }: { it: Entry; close: () => void }) {
  const [subOpen, setSubOpen] = useState(false);
  const timer = useRef<number>(0);
  const hover = (on: boolean) => {
    if (it.disabled) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSubOpen(on), on ? 60 : 180);
  };
  const row = (
    <button
      role="menuitem"
      aria-haspopup={it.sub ? 'menu' : undefined}
      aria-expanded={it.sub ? subOpen : undefined}
      disabled={it.disabled}
      className={subOpen ? 'open' : undefined}
      onClick={() => { if (it.sub) { setSubOpen(true); return; } close(); it.run?.(); }}
    >
      <span className="check">{it.checked ? '✓' : ''}</span>
      <span className="label">{it.label}</span>
      {it.keys && <span className="keys">{it.keys}</span>}
      {it.sub && <span className="sub-arrow"><Icon.chevron /></span>}
    </button>
  );
  if (!it.sub) return row;
  return (
    <div className="menu-sub" onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}>
      {row}
      {subOpen && (
        <div className="menubar-drop sub" role="menu">
          {it.sub.map((x) => (
            <button key={x.title ?? x.label} role="menuitem" title={x.title} disabled={x.disabled} onClick={() => { close(); x.run?.(); }}>
              <span className="check" />
              <span className="label">{x.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
