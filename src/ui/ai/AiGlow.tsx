import { useSyncExternalStore } from 'react';
import { aiStore } from '../../ai/assistant';
import { setSession, useSession } from '../state';
import { Glyph } from '../components/icons';

/**
 * While the assistant works, a soft moving gradient glows around the edge of
 * the window (like a phone's voice assistant waking up), so you can see it is
 * busy even with its window closed. It never blocks a click.
 */
export function AiGlow() {
  const busy = useSyncExternalStore(aiStore.subscribe, () => aiStore.get().busy);
  return <div className={`ai-glow${busy ? ' on' : ''}`} aria-hidden data-testid="ai-glow" data-on={busy ? 'true' : 'false'} />;
}

/** The toolbar's AI button: one click opens or closes the assistant (F4). */
export function AiButton() {
  const s = useSession();
  const busy = useSyncExternalStore(aiStore.subscribe, () => aiStore.get().busy);
  return (
    <button
      className={`btn ai-btn${s.aiOpen ? ' on' : ''}${busy ? ' busy' : ''}`}
      title={busy ? 'The AI assistant is working (F4)' : 'AI assistant (F4): ask for changes in your own words'}
      aria-label="AI assistant"
      aria-pressed={s.aiOpen}
      onClick={() => setSession({ aiOpen: !s.aiOpen })}
      data-testid="ai-button"
    >
      <Glyph name="sparkle" size={14} />
      <span>AI</span>
    </button>
  );
}
