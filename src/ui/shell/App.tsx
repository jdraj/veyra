import { useEffect, useRef, useState } from 'react';
import { Timeline } from '../arrangement/Timeline';
import { SoundBrowser } from '../browser/SoundBrowser';
import { ContextMenuHost } from '../components/ContextMenu';
import { Logo } from '../components/icons';
import { InstrumentsPanel } from '../instruments/InstrumentsPanel';
import { MidiPanel } from '../midi/MidiPanel';
import { AudioPanel } from '../audio/AudioPanel';
import { ChannelRack } from '../sequencer/ChannelRack';
import { PianoRollWindow } from '../pianoroll/PianoRollWindow';
import { SoundShaper } from '../shaper/SoundShaper';
import { VioletWindow } from '../violet/VioletWindow';
import { AiPanel } from '../ai/AiPanel';
import { Mixer } from '../mixer/Mixer';
import { ExportDialog } from '../export/ExportDialog';
import { copyClip, deleteClip, duplicateClip, pasteClip, setRecording } from '../actions';
import { bridge } from '../platform';
import { checkAutosave, engine, history, midi, newProject, session as live, openProject, restoreAutosave, saveProject, setSession, startAudio, update, useSession, useToasts } from '../state';
import { Toolbar } from '../transport/Toolbar';
import { StatusBar } from './StatusBar';
import { HelpDialog, MenuBar } from './MenuBar';
import { UpdateSaveDialog } from './Updates';
import { DragGhost } from '../components/drag';
import { AskDialogHost } from '../components/AskDialog';
import { AiGlow } from '../ai/AiGlow';
import { TooltipHost } from '../components/Tooltip';
import { CommandBar } from './CommandBar';
import { openPianoRoll, openViolet } from '../channels';

const DOCK_KEY = 'veyra.dockHeight';
const DOCK_DEFAULT = 300;

export function App() {
  const session = useSession();
  const toasts = useToasts();
  // The divider between the timeline and the rack: drag it, double-click to reset; remembered between sessions.
  const [dockH, setDockH] = useState(() => Number(localStorage.getItem(DOCK_KEY)) || DOCK_DEFAULT);
  useEffect(() => { try { localStorage.setItem(DOCK_KEY, String(dockH)); } catch { /* ignore */ } }, [dockH]);
  const resizing = useRef<{ y: number; h: number } | null>(null);

  useEffect(() => {
    void midi.init();
    void checkAutosave();
    // The desktop app may start audio straight away; a browser needs a click first.
    if (bridge) void startAudio();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
      const mod = e.ctrlKey || e.metaKey;
      // Text you selected (an AI answer, say) copies as text, not as a clip.
      if (mod && ['c', 'x', 'a'].includes(e.key.toLowerCase()) && el.closest('.ai-list')) return;
      if (mod && e.key.toLowerCase() === 'c' && !window.getSelection()?.isCollapsed) return;
      // The piano roll has its own copy, paste and delete for notes.
      if (el.closest('.roll-scroll') && mod && ['c', 'v', 'd', 'x', 'a'].includes(e.key.toLowerCase())) return;
      const k = e.key.toLowerCase();
      if (e.key === 'F7') { e.preventDefault(); if (session.pianoOpen) setSession({ pianoOpen: false }); else openPianoRoll(); return; }
      if (e.key === 'F8') { e.preventDefault(); setSession({ shaperOpen: !session.shaperOpen }); return; }
      if (e.key === 'F10') { e.preventDefault(); if (live.violetOpen) setSession({ violetOpen: false }); else openViolet(); return; }
      if (e.key === 'F6') { e.preventDefault(); setSession({ dock: 'rack' }); return; }
      if (e.key === 'F9') { e.preventDefault(); setSession({ dock: 'mixer' }); setDockH((h) => Math.max(h, 400)); return; }
      if (e.key === 'F4') { e.preventDefault(); setSession({ aiOpen: !live.aiOpen }); return; }
      if (e.key === 'F2') {
        e.preventDefault();
        const id = live.selectedChannel;
        if (history.get().channels.some((c) => c.id === id && c.kind !== 'drums')) setSession({ renamingChannel: id, dock: 'rack' });
        return;
      }
      if (mod && k === 'k') { e.preventDefault(); setSession({ commandOpen: !live.commandOpen }); return; }
      if (e.key === 'F1') { e.preventDefault(); setSession({ help: 'shortcuts' }); return; }
      if (e.code === 'Space') { e.preventDefault(); engine?.togglePlay(); }
      else if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); history.undo(); }
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); history.redo(); }
      else if (mod && k === 's') { e.preventDefault(); void saveProject(e.shiftKey); }
      else if (mod && k === 'o') { e.preventDefault(); void openProject(); }
      else if (mod && k === 'n') { e.preventDefault(); newProject(); }
      else if (mod && k === 'e') { e.preventDefault(); setSession({ exportOpen: true }); }
      else if (mod && k === 'c' && session.selectedClip) { e.preventDefault(); copyClip(session.selectedClip); }
      else if (mod && k === 'v') { e.preventDefault(); pasteClip(); }
      else if (mod && k === 'd' && session.selectedClip) { e.preventDefault(); duplicateClip(session.selectedClip); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && session.selectedClip && !el.closest('.roll-scroll')) { e.preventDefault(); deleteClip(session.selectedClip); }
      else if (!mod && k === 'l') update('Toggle loop', (p) => { p.loop.enabled = !p.loop.enabled; });
      else if (!mod && k === 'm') setSession({ metronome: !session.metronome });
      else if (!mod && k === 'r') setRecording(!session.recording);
      else if (e.key === 'Escape') { midi.cancelLearn(); engine?.panic(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session.metronome, session.recording, session.selectedClip, session.pianoOpen, session.shaperOpen]);

  return (
    <div className="app" style={{ ['--dock-h' as string]: `${dockH}px` }}>
      <MenuBar />
      <Toolbar />
      <SoundBrowser />
      <Timeline />
      <div
        className="dock-resize"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); resizing.current = { y: e.clientY, h: dockH }; }}
        onPointerMove={(e) => { if (resizing.current) setDockH(Math.min(560, Math.max(160, resizing.current.h + resizing.current.y - e.clientY))); }}
        onPointerUp={() => { resizing.current = null; }}
        onDoubleClick={() => setDockH(DOCK_DEFAULT)}
        title="Drag to resize. Double-click to reset."
        data-testid="dock-resize"
        aria-hidden
      />
      <section className="dock">
        <div className="dock-tabs" role="tablist">
          <button role="tab" aria-selected={session.dock === 'rack'} className={`dock-tab${session.dock === 'rack' ? ' active' : ''}`} onClick={() => setSession({ dock: 'rack' })}>Channel Rack</button>
          <button role="tab" aria-selected={session.dock === 'instruments'} className={`dock-tab${session.dock === 'instruments' ? ' active' : ''}`} onClick={() => setSession({ dock: 'instruments' })}>Instruments</button>
          <button role="tab" aria-selected={session.dock === 'mixer'} className={`dock-tab${session.dock === 'mixer' ? ' active' : ''}`} onClick={() => { setSession({ dock: 'mixer' }); setDockH((h) => Math.max(h, 400)); }}>Mixer</button>
          <button role="tab" aria-selected={session.dock === 'midi'} className={`dock-tab${session.dock === 'midi' ? ' active' : ''}`} onClick={() => setSession({ dock: 'midi' })}>MIDI</button>
          <button role="tab" aria-selected={session.dock === 'audio'} className={`dock-tab${session.dock === 'audio' ? ' active' : ''}`} onClick={() => setSession({ dock: 'audio' })} data-testid="dock-audio">Audio</button>
        </div>
        <div className="dock-body">{session.dock === 'rack' ? <ChannelRack /> : session.dock === 'instruments' ? <InstrumentsPanel /> : session.dock === 'mixer' ? <Mixer /> : session.dock === 'audio' ? <AudioPanel /> : <MidiPanel />}</div>
      </section>
      <StatusBar />

      {session.pianoOpen && <PianoRollWindow />}
      {session.shaperOpen && <SoundShaper />}
      {session.violetOpen && <VioletWindow />}
      {session.aiOpen && <AiPanel />}
      <HelpDialog />
      <DragGhost />
      <ContextMenuHost />
      {session.exportOpen && <ExportDialog />}
      {session.updatePrompt && <UpdateSaveDialog />}
      <AskDialogHost />
      <AiGlow />
      <TooltipHost />
      {session.commandOpen && <CommandBar />}
      {session.restore && session.audioReady && (
        <div className="modal-back">
          <div className="modal" role="dialog" aria-label="Restore unsaved work" data-testid="restore-dialog">
            <h2>Restore unsaved work?</h2>
            <p className="note" style={{ fontSize: 12 }}>
              Veyra didn't close normally last time. It kept a copy of your project from {new Date(session.restore.savedAt).toLocaleString()}
              {session.restore.filePath ? ` (${session.restore.filePath.split(/[\\/]/).pop()})` : ''}.
            </p>
            <div className="actions">
              <button className="btn" onClick={() => restoreAutosave(false)}>Discard</button>
              <button className="btn on" onClick={() => restoreAutosave(true)} data-testid="restore-yes">Restore</button>
            </div>
          </div>
        </div>
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}
      </div>
      {!session.audioReady && (
        <div className="start-overlay">
          <div className="box">
            <Logo size={48} />
            <h1>Veyra</h1>
            <p>Flow of Sound.</p>
            {session.audioError ? (
              <p style={{ color: 'var(--coral)' }}>Audio could not start: {session.audioError}</p>
            ) : bridge ? (
              <p>Starting audio...</p>
            ) : (
              <button className="btn on" onClick={() => void startAudio()} data-testid="start-audio">Start audio</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
