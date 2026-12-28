import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FloatWindow } from '../components/FloatWindow';
import { Glyph } from '../components/icons';
import { bridge, type AiKeyStatus, type AiProvider } from '../platform';
import { activeKey, kit, setSession, toast, useProject, useSession } from '../state';
import { focusName } from '../../ai/describe';
import { vocalFocus, vocalPrompt } from '../../ai/vocals';
import { setCoach, useCoach } from '../../ai/coach';
import { clearTaste, removeNote, removeOutcome, setLearning, useTaste, addNote } from '../../ai/taste';
import { AI_MODELS, aiAvailable, aiStore, askAi, autoModel, modelName, MIX_CHECK_PROMPT, clearChat, keepAi, providerOf, quickFix, stopAi, undoAi, type AiModel } from '../../ai/assistant';
import { QUICK_FIXES, SONG_FIXES, SONG_ONLY } from '../../ai/quick';

/** v2: everyone starts on Auto once, the quickest choice (stage 1 of the AI roadmap). */
const MODEL_KEY = 'veyra.aiModel.v2';
const FAST_KEY = 'veyra.aiFast';
const loadModel = (): AiModel => {
  const m = localStorage.getItem(MODEL_KEY);
  return (AI_MODELS.find((x) => x.id === m)?.id ?? 'auto-gemini');
};
/** The chosen model if its key is saved, otherwise the first model that has one. */
const usable = (model: AiModel, st: AiKeyStatus | null): AiModel => {
  if (!st || st.keys[providerOf(model)]) return model;
  return AI_MODELS.find((m) => st.keys[m.provider])?.id ?? model;
};
const soundName = (id: string) => kit?.sounds.get(id)?.name;

/** Put text on the clipboard (with a fallback for pages the clipboard API refuses). */
function copyText(text: string): void {
  const fallback = () => {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  };
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast('Copied'), () => { fallback(); toast('Copied'); });
}
const money = (usd: number) => (usd < 0.01 ? 'under 1 cent' : usd < 1 ? `about ${Math.round(usd * 100)} cents` : `about $${usd.toFixed(2)}`);

/**
 * The AI assistant window (F4). One chat for the whole app: the focus chip
 * follows the selected sound or channel, or covers the whole song.
 */
export function AiPanel() {
  const project = useProject();
  const s = useSession();
  const ai = useSyncExternalStore(aiStore.subscribe, aiStore.get);
  const [scope, setScope] = useState<'focus' | 'song'>('focus');
  const [model, setModel] = useState<AiModel>(loadModel);
  const [text, setText] = useState('');
  const [keyState, setKeyState] = useState<AiKeyStatus | null>(null);
  const [settings, setSettings] = useState(false);
  const [tasteOpen, setTasteOpen] = useState(false);
  const coach = useCoach();
  const [fast, setFast] = useState(() => localStorage.getItem(FAST_KEY) !== 'off');
  const list = useRef<HTMLDivElement>(null);
  const elapsed = useElapsed(ai.startedAt);

  const desktop = !!bridge?.ai;
  useEffect(() => {
    if (desktop) void bridge!.ai.status().then((st) => { setKeyState(st); setModel((m) => usable(m, st)); if (!st.hasKey) setSettings(true); });
  }, [desktop]);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [ai.items.length, ai.busy, ai.live?.length]);
  useEffect(() => { try { localStorage.setItem(MODEL_KEY, model); } catch { /* ignore */ } }, [model]);
  useEffect(() => { try { localStorage.setItem(FAST_KEY, fast ? 'on' : 'off'); } catch { /* ignore */ } }, [fast]);

  const target = activeKey(project, s.selectedChannel);
  const focus = scope === 'song' ? null : target;
  const focusLabel = focusName(project, target, soundName);
  const vocal = vocalFocus(project, s.armedTrack, s.selectedClip);
  const ready = aiAvailable() && (!desktop || !!keyState?.keys[providerOf(model)]);
  const submit = () => {
    if (!text.trim() || ai.busy) return;
    void askAi(text, focus, model, { fast });
    setText('');
  };

  return (
    <FloatWindow
      store="veyra.aiWindow.v1"
      defaultBox={() => ({ x: 24, y: 90, w: 420, h: 520 })}
      minW={340}
      minH={320}
      label="AI assistant"
      icon="sparkle"
      onClose={() => setSession({ aiOpen: false })}
      onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('select,textarea,input')) setSession({ aiOpen: false }); }}
      testId="ai-window"
      title={<>
        <div className="seg ai-scope" role="group" aria-label="What the assistant works on">
          <button className={scope === 'focus' ? 'on' : ''} aria-pressed={scope === 'focus'} onClick={() => setScope('focus')} title="Work on the selected sound or channel (click a name in the channel rack to change it)" data-testid="ai-focus">
            Focus: {focusLabel}
          </button>
          <button className={scope === 'song' ? 'on' : ''} aria-pressed={scope === 'song'} onClick={() => setScope('song')}>Whole song</button>
        </div>
        <button className={`ai-key-btn${settings ? ' on' : ''}`} aria-label="AI settings: API key and model" title={keyState?.hasKey ? 'API key and model' : 'Add an API key'} onClick={() => setSettings((v) => !v)} disabled={!desktop} data-testid="ai-key-btn">
          <Glyph name="key" size={14} />
        </button>
        <button className={`ai-key-btn${coach ? ' on' : ''}`} aria-pressed={coach} title={coach ? 'Coach mode is on: every change comes with a short lesson on why. Click to turn off.' : 'Coach mode: explain the theory and mixing ideas behind each change'} onClick={() => setCoach(!coach)} data-testid="ai-coach-btn">
          <span>Coach</span>
        </button>
        <button className={`ai-key-btn${tasteOpen ? ' on' : ''}`} title="What the AI has learned about your taste (kept on this PC)" onClick={() => setTasteOpen((v) => !v)} data-testid="ai-taste-btn">
          <span>Taste</span>
        </button>
      </>}
    >
      <div className="ai">
        {!aiAvailable() ? (
          <div className="ai-note">The AI assistant works in the Veyra desktop app, where your API key can be stored safely.</div>
        ) : tasteOpen ? (
          <TastePanel />
        ) : settings && desktop ? (
          <AiSettings state={keyState} model={model} setModel={setModel} fast={fast} setFast={setFast} onChange={(st, added) => {
            setKeyState(st);
            // A key just added is the one to use: switch to that company's Auto choice.
            const next = added && providerOf(model) !== added ? autoModel(added) : usable(model, st);
            setModel(next);
            if (added) { setSettings(false); toast(`Key saved. Now using ${modelName(next)}.`); }
          }} />
        ) : (
          <>
            <div className="ai-list" ref={list} aria-live="polite" data-testid="ai-messages">
              {!ai.items.length && !ai.busy && (
                <div className="ai-note">
                  Ask for a change in your own words, like <i>"make the kick punchier"</i>, <i>"the pad is too bright"</i> or <i>"give the lead some space"</i>.
                  It shapes sounds with Veyra's own controls (EQ, envelope, effects, mixer), and writes beats, melodies and chords only when you ask, like <i>"a country beat with a guitar part"</i>. Everything it does is one undo step.
                </div>
              )}
              {ai.items.map((m, i) => (
                <div key={i} className={`ai-msg ${m.role}`}>
                  {m.text}
                  {!!m.changes?.length && <ul className="ai-changes">{m.changes.map((c) => <li key={c}>{c}</li>)}</ul>}
                  {!!m.lessons?.length && (
                    <div className="ai-lessons" data-testid="ai-lessons">
                      <div className="ai-lessons-title">Why</div>
                      <ul>{m.lessons.map((l) => <li key={l}>{l}</li>)}</ul>
                    </div>
                  )}
                  <button className="ai-copy" title="Copy this message" aria-label="Copy message" onClick={() => copyText([m.text, ...(m.changes ?? []).map((c) => `- ${c}`), ...(m.lessons ?? []).map((l) => `Why: ${l}`)].join('\n'))}>Copy</button>
                </div>
              ))}
              {ai.busy && (
                <div className={`ai-msg assistant working${ai.draft ? ' streaming' : ''}`} data-testid="ai-working">
                  {ai.activity ? <span className="ai-activity" data-testid="ai-activity">{ai.activity}</span> : ai.draft ? <span data-testid="ai-draft">{ai.draft}</span> : 'Working on it...'}
                  <div className="ai-timer" data-testid="ai-timer">{ai.answering ?? ''} · {elapsed}s{ai.step > 1 ? `, step ${ai.step}` : ''}</div>
                  {elapsed >= 15 && !ai.draft && <div className="ai-slow">{providerOf(model) === 'gemini' ? 'Gemini is slow right now (busy servers are common on the free tier).' : 'This is taking longer than usual.'} You can Stop and try a quick fix below, or a lighter model in AI settings.</div>}
                  {!!ai.live?.length && <ul className="ai-changes">{ai.live.map((c) => <li key={c}>{c}</li>)}</ul>}
                </div>
              )}
            </div>
            {ai.pending && (
              <div className="ai-pending" data-testid="ai-pending">
                <span>Listen, then keep it or undo it all.</span>
                <button className="btn small" onClick={undoAi} data-testid="ai-undo">Undo</button>
                <button className="btn small on" onClick={keepAi} data-testid="ai-keep">Keep</button>
              </div>
            )}
            <div className="ai-quick" role="group" aria-label="Quick fixes (instant, no AI needed)" data-testid="ai-quick">
              <button className="chip accent" disabled={ai.busy || !ready} onClick={() => void askAi(MIX_CHECK_PROMPT, null, model, { fast })} data-testid="ai-mix-check"
                title="Check mix: Veyra renders and measures the whole mix on this PC (loudness, balance, clashing parts) and the AI fixes the biggest problems. Only the numbers are sent, never the audio.">Check mix</button>
              {vocal && (
                <button className="chip accent" disabled={ai.busy || !ready} onClick={() => void askAi(vocalPrompt(vocal), null, model, { fast })} data-testid="ai-vocal-chain"
                  title={`Vocal chain: Veyra measures the recording on ${vocal.name} on this PC (noise, mud, s sounds, how even it is) and the AI builds an EQ, compressor and effects chain that fits the song. Only the numbers are sent, never the audio.`}>Vocal chain</button>
              )}
              {QUICK_FIXES.filter((f) => (focus !== null ? !SONG_ONLY.includes(f.id) : SONG_FIXES.includes(f.id))).map((f) => (
                <button key={f.id} className="chip" disabled={ai.busy} onClick={() => quickFix(f.id, focus)} title={`${f.label}: instant, done by Veyra itself without the AI`}>{f.label}</button>
              ))}
            </div>
            <div className="ai-input">
              <textarea
                value={text}
                placeholder={ready ? (focus ? `Ask about ${focusLabel}...` : 'Ask about the whole song...') : 'Use a quick fix above, or press the key button to add an API key'}
                disabled={!aiAvailable()}
                rows={2}
                aria-label="Message to the AI assistant"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
                data-testid="ai-input"
              />
              {ai.busy
                ? <button className="btn" onClick={stopAi}>Stop</button>
                : <button className="btn on" onClick={submit} disabled={!aiAvailable() || !text.trim()} data-testid="ai-send">Send</button>}
            </div>
            <div className="ai-foot">
              {providerOf(model) === 'gemini'
                ? <span title="Gemini use is free within Google's free tier limits; paid use shows in Google AI Studio.">Gemini: cost shown in Google AI Studio</span>
                : <span title={providerOf(model) === 'openai' ? "An estimate from OpenAI's list prices. The Usage page at platform.openai.com shows the exact amount." : "An estimate from Anthropic's list prices. Your Anthropic console shows the exact amount."}>This chat: {money(ai.cost)}</span>}
              <button className="link" onClick={clearChat} disabled={ai.busy || !ai.items.length}>New chat</button>
            </div>
          </>
        )}
      </div>
    </FloatWindow>
  );
}

const PROVIDERS: { id: AiProvider; name: string; where: string; placeholder: string; billing: string }[] = [
  {
    id: 'gemini', name: 'Google Gemini', placeholder: 'AIza...',
    where: 'Create a free key at aistudio.google.com (Get API key). It has a free tier with a few requests a minute; no card needed.',
    billing: 'The free tier costs nothing. Google may use free-tier requests to improve its products; turning on billing in AI Studio stops that and raises the limits.',
  },
  {
    id: 'anthropic', name: 'Anthropic (Claude)', placeholder: 'sk-ant-...',
    where: 'Create a key at console.anthropic.com (API keys) and set a monthly spend limit there. API use is billed separately from a Claude Pro plan.',
    billing: 'You pay Anthropic for what you use. A typical tweak costs a few cents with Opus, less with Sonnet or Haiku.',
  },
  {
    id: 'openai', name: 'OpenAI (ChatGPT)', placeholder: 'sk-...',
    where: 'Create a key at platform.openai.com (API keys) and add credit under Billing there ($5 minimum). API use is billed separately from ChatGPT: a Plus plan doesn\'t cover it.',
    billing: 'You pay OpenAI for what you use. Sound tweaks with Luna cost well under a cent; writing music with Sol costs more.',
  },
];

function AiSettings({ state, model, setModel, fast, setFast, onChange }: {
  state: AiKeyStatus | null;
  model: AiModel;
  setModel: (m: AiModel) => void;
  fast: boolean;
  setFast: (v: boolean) => void;
  onChange: (s: AiKeyStatus, added: AiProvider | null) => void;
}) {
  return (
    <div className="ai-settings">
      {PROVIDERS.map((p) => <KeyRow key={p.id} provider={p} saved={!!state?.keys[p.id]} onChange={onChange} />)}
      <p className="ai-small">
        Keys are encrypted by Windows and kept only on this PC. They never go into project files, autosaves or exports. Requests go straight from
        this PC to the company whose model you pick (Google, Anthropic or OpenAI). They contain your project's settings (names, knob values, effects) and your message, never audio.
      </p>
      <h4>Model</h4>
      <select value={model} onChange={(e) => setModel(e.target.value as AiModel)} aria-label="AI model">
        {AI_MODELS.map((m) => (
          <option key={m.id} value={m.id} disabled={!!state && !state.keys[m.provider]}>
            {m.name}: {m.blurb}{m.input > 0 ? ` ($${m.input} / $${m.output} per million tokens)` : ''}{state && !state.keys[m.provider] ? ' (add its key first)' : ''}
          </option>
        ))}
      </select>
      <label className="ai-fast">
        <input type="checkbox" checked={fast} onChange={(e) => setFast(e.target.checked)} data-testid="ai-fast" />
        <span><b>Fast replies</b>: the model thinks less before answering. Much quicker, and plenty for mixing moves. Turn off for tricky requests.</span>
      </label>
      <p className="ai-small">Auto picks a quick model for tweaks and a stronger one for writing music. Common moves (brighter, punchier, more space...) also have quick fix buttons that work instantly without any AI.</p>
    </div>
  );
}

/** Stage 7: what the AI has learned, on this PC. Every line can be deleted. */
function TastePanel() {
  const t = useTaste();
  const [text, setText] = useState('');
  const add = () => { if (addNote(text)) setText(''); };
  return (
    <div className="ai-settings" data-testid="ai-taste">
      <label className="ai-fast">
        <input type="checkbox" checked={t.learn} onChange={(e) => setLearning(e.target.checked)} data-testid="ai-taste-learn" />
        <span><b>Learn my taste</b>: Veyra notes which AI changes you keep or undo, and what you ask it to remember, and sends a short summary with each request so the AI leans your way. The notes stay on this PC.</span>
      </label>
      <h4>Remembered</h4>
      {t.notes.length ? (
        <ul className="taste-list">
          {t.notes.map((n) => <li key={n.id}><span>{n.text}</span><button className="link" onClick={() => removeNote(n.id)} aria-label={`Forget: ${n.text}`}>Forget</button></li>)}
        </ul>
      ) : <p className="ai-small">Nothing yet. Tell the AI things like "I like dark, short reverbs", or add one here.</p>}
      <div className="ai-key">
        <input value={text} placeholder="I like..." onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} aria-label="Something for the AI to remember" data-testid="ai-taste-input" />
        <button className="btn on" disabled={!text.trim()} onClick={add}>Remember</button>
      </div>
      <h4>Kept and undone</h4>
      {t.outcomes.length ? (
        <ul className="taste-list" data-testid="ai-taste-outcomes">
          {[...t.outcomes].reverse().map((o) => (
            <li key={o.at}>
              <span><b className={o.kept ? 'kept' : 'undone'}>{o.kept ? 'Kept' : 'Undid'}</b> "{o.request}": {o.changes.join('; ')}</span>
              <button className="link" onClick={() => removeOutcome(o.at)} aria-label="Forget this">Forget</button>
            </li>
          ))}
        </ul>
      ) : <p className="ai-small">Nothing yet. After an AI reply, press Keep or Undo.</p>}
      {(t.notes.length > 0 || t.outcomes.length > 0) && <button className="btn small ghost" onClick={clearTaste} data-testid="ai-taste-clear">Clear everything</button>}
    </div>
  );
}

/** Whole seconds since `start`, ticking while it is set. */
function useElapsed(start: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start === null) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [start]);
  return start === null ? 0 : Math.max(0, Math.floor((now - start) / 1000));
}

function KeyRow({ provider: p, saved, onChange }: { provider: (typeof PROVIDERS)[number]; saved: boolean; onChange: (s: AiKeyStatus, added: AiProvider | null) => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setMsg(null);
    const r = await bridge!.ai.setKey(key, p.id);
    setBusy(false);
    if (r.ok) { setKey(''); setMsg('Saved.'); onChange(await bridge!.ai.status(), p.id); } else setMsg(r.error ?? 'That did not work.');
  };
  const forget = async () => { await bridge!.ai.removeKey(p.id); onChange(await bridge!.ai.status(), null); setMsg('Key removed from this PC.'); };
  return (
    <div className="ai-provider" data-testid={`ai-key-${p.id}`}>
      <h4>{p.name} {saved && <span className="ai-saved">Key saved</span>}</h4>
      <p>{saved ? <>A key is saved on this PC. <button className="link" onClick={() => void forget()}>Remove it</button></> : p.where}</p>
      <div className="ai-key">
        <input type="password" value={key} placeholder={saved ? 'Paste a new key to replace it' : p.placeholder} onChange={(e) => setKey(e.target.value)} aria-label={`${p.name} API key`} autoComplete="off" spellCheck={false} />
        <button className="btn on" disabled={!key.trim() || busy} onClick={() => void save()}>{busy ? 'Checking...' : 'Check and save'}</button>
      </div>
      {msg && <p className="ai-msg-line">{msg}</p>}
      <p className="ai-small">{p.billing}</p>
    </div>
  );
}
