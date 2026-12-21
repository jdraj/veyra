import type Anthropic from '@anthropic-ai/sdk';
import { activeKey, history, kit, toast } from '../ui/state';
import { bridge } from '../ui/platform';
import { describeProject, focusName, type SoundName } from './describe';
import { aiTools, runTool, type ToolOutcome } from './tools';

/**
 * The AI assistant: one chat for the whole app that knows what you are
 * focused on (the selected sound or channel, or the whole song). It changes
 * the project only through Veyra's own controls (see tools.ts), and every
 * reply that changes something is one undo step, labelled "AI: ...".
 *
 * The conversation is append-only: each turn adds to the end, so earlier
 * turns are reused from Anthropic's cache instead of paid for again.
 */

/** A chat turn. A Gemini reply also keeps its own form (`raw`) to send back unchanged. */
type Msg = Anthropic.Beta.BetaMessageParam & { raw?: unknown };
type Reply = Anthropic.Beta.BetaMessage & { raw?: unknown };

/**
 * Claude models are priced per million tokens (US dollars). Gemini has no
 * prices here: Google's free tier covers light use, and paid use is billed
 * by Google, so Veyra doesn't guess.
 */
export const AI_MODELS = [
  { id: 'claude-opus-5-5', provider: 'anthropic', name: 'Claude Opus 5.5', blurb: 'Smartest', input: 4, output: 20, cacheRead: 0.2 },
  { id: 'claude-sonnet-5-5', provider: 'anthropic', name: 'Claude Sonnet 5.5', blurb: 'Faster, about half the cost', input: 2, output: 10, cacheRead: 0.1 },
  { id: 'claude-haiku-5-5', provider: 'anthropic', name: 'Claude Haiku 5.5', blurb: 'Cheapest, for simple tweaks', input: 0.1, output: 0.5, cacheRead: 0.01 },
  { id: 'gemini-flash-latest', provider: 'gemini', name: 'Gemini Flash', blurb: 'Fast, has a free tier', input: 0, output: 0, cacheRead: 0 },
  { id: 'gemini-flash-lite-latest', provider: 'gemini', name: 'Gemini Flash Lite', blurb: 'Lightest, rarely busy', input: 0, output: 0, cacheRead: 0 },
  { id: 'gemini-pro-latest', provider: 'gemini', name: 'Gemini Pro', blurb: 'Google\'s smartest', input: 0, output: 0, cacheRead: 0 },
] as const;
export type AiModel = (typeof AI_MODELS)[number]['id'];
export const providerOf = (model: AiModel) => AI_MODELS.find((m) => m.id === model)?.provider ?? 'anthropic';

/** US dollars for one reply's token use (estimate: list prices, cache writes at 1.25x). Gemini: 0, not estimated. */
export function replyCost(model: AiModel, u: Partial<Anthropic.Beta.BetaUsage>): number {
  const m = AI_MODELS.find((x) => x.id === model) ?? AI_MODELS[0];
  const per = (n: number | null | undefined, price: number) => ((n ?? 0) / 1e6) * price;
  return per(u.input_tokens, m.input) + per(u.cache_creation_input_tokens, m.input * 1.25) + per(u.cache_read_input_tokens, m.cacheRead) + per(u.output_tokens, m.output);
}

const SYSTEM = `You are the AI assistant inside Veyra, a music production app (a DAW) on the user's Windows PC. You help shape sounds and the mix using Veyra's own controls, through the tools you have: EQ, envelopes, drum sound tuning, insert effects (and the effects pack), the mixer, instrument tone, tempo and the shared reverb and delay.

How to work:
- Each user message starts with the current project summary and the focus. The focus is the sound or channel the user has selected; "Whole song" means the whole project. Work on the focus unless the user names something else or the problem clearly sits elsewhere (for example, a muddy bass is often fixed by cutting the kick or pads too). Say so when you change something outside the focus.
- Never change notes, drum steps, patterns or the arrangement. You have no tools for them. If the user asks for that, say it is coming in a later version and suggest what they could play or program.
- Make musical, moderate changes that match what was asked, the way an experienced producer would. Prefer a few well-chosen moves over many small ones. Don't change things nobody asked about.
- You cannot hear the audio. You reason from the settings. Be honest about that when it matters, and ask the user to listen and tell you how it sounds.
- If a request is unclear, make your best reasonable change and say what you assumed, rather than asking first. The user can undo everything you did in one step.
- After making changes, reply in plain language in 1 to 4 short sentences: what you changed (with the key numbers) and why. No headings, no tables. If you only answer a question, keep it just as short.`;

export interface ChatItem {
  role: 'user' | 'assistant' | 'error';
  text: string;
  /** What the assistant changed while answering this. */
  changes?: string[];
}

export interface AiState {
  items: ChatItem[];
  busy: boolean;
  /** Estimated US dollars spent in this chat. */
  cost: number;
  /** Changes made so far while the assistant is working. */
  live: string[] | null;
  /** The last reply's changes are on top of the undo history, waiting for Keep or Undo. */
  pending: { key: string; count: number } | null;
}

let state: AiState = { items: [], busy: false, cost: 0, live: null, pending: null };
let conversation: Msg[] = [];
/** Which company's model the conversation so far was with. Switching starts its memory afresh (the chat on screen stays). */
let conversationProvider: string | null = null;
let stopped = false;
const listeners = new Set<() => void>();

function set(patch: Partial<AiState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export const aiStore = {
  get: (): AiState => state,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

/** Sends one request to the model. Tests swap in a fake. */
export type AiTransport = (req: { model: AiModel; system: string; messages: Msg[]; tools: Anthropic.Beta.BetaToolUnion[] }) => Promise<{ ok: true; message: Reply } | { ok: false; error: string }>;

let transport: AiTransport | null = null;
export function setAiTransport(t: AiTransport | null): void { transport = t; }
function send(): AiTransport | null {
  if (transport) return transport;
  const ai = bridge?.ai;
  return ai ? (req) => ai.send(req) as ReturnType<AiTransport> : null;
}
export const aiAvailable = (): boolean => !!send();

const soundName: SoundName = (id) => kit?.sounds.get(id)?.name ?? (id.startsWith('user:') ? id.slice(5) : undefined);
const MAX_STEPS = 12;

export function clearChat(): void {
  if (state.busy) return;
  conversation = [];
  set({ items: [], pending: null });
}

export function stopAi(): void {
  stopped = true;
  void bridge?.ai?.cancel();
}

/** Ask the assistant something. `focus` is a target id, or null for the whole song. */
export async function askAi(text: string, focus: string | null, model: AiModel): Promise<void> {
  const q = text.trim();
  const sendReq = send();
  if (!q || state.busy || !sendReq) return;
  stopped = false;
  if (conversationProvider !== providerOf(model)) conversation = [];
  conversationProvider = providerOf(model);
  const p0 = history.get();
  const target = focus === null ? null : activeKey(p0, focus);
  const focusLine = target ? `Focus: ${focusName(p0, target, soundName)} (target "${target}")` : 'Focus: Whole song';
  conversation.push({
    role: 'user',
    content: [{ type: 'text', text: `<project>${JSON.stringify(describeProject(p0, soundName))}</project>\n${focusLine}\n\n${q}` }],
  });
  const key = `ai:${Date.now()}`;
  const changes: string[] = [];
  let answer = '';
  let error: string | null = null;
  set({ busy: true, items: [...state.items, { role: 'user', text: q }], live: [], pending: null });

  const tools = aiTools();
  const nameOf = (t: string) => focusName(history.get(), t, soundName);
  try {
    for (let step = 0; ; step++) {
      if (step >= MAX_STEPS) throw new Error('The assistant took too many steps and was stopped. Its changes so far are kept.');
      const res = await sendReq({ model, system: SYSTEM, messages: conversation, tools });
      if (stopped) throw new Error('Stopped.');
      if (!res.ok) throw new Error(res.error);
      const reply = res.message;
      set({ cost: state.cost + replyCost(model, reply.usage) });
      const notice = (reply as { notice?: string }).notice;
      if (notice) toast(notice);
      // Keep the whole reply (thinking included) so the next request continues it exactly.
      conversation.push({ role: 'assistant', content: reply.content as unknown as Anthropic.Beta.BetaContentBlockParam[], ...(reply.raw ? { raw: reply.raw } : {}) });
      const said = reply.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (said) answer = said;
      if (reply.stop_reason === 'refusal') throw new Error('The model declined this request. Try asking in a different way.');
      if (reply.stop_reason === 'max_tokens') throw new Error('The reply was cut off. Try a smaller request.');
      const calls = reply.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      if (reply.stop_reason !== 'tool_use' || !calls.length) break;
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        let out: ToolOutcome = { text: '', isError: false };
        history.apply('AI: changes', (d) => { out = runTool(d, call.name, call.input, soundName, nameOf); }, { mergeKey: key, mergeAlways: true });
        if (out.change && !changes.includes(out.change)) changes.push(out.change);
        results.push({ type: 'tool_result', tool_use_id: call.id, content: out.text, ...(out.isError ? { is_error: true } : {}) });
      }
      conversation.push({ role: 'user', content: results });
      set({ live: [...changes] });
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    // A conversation cut off mid-way can't be continued; the next question starts from the last full answer.
    if (hasOpenToolCall() || conversation.at(-1)?.role === 'user') conversation = trimToLastAnswer();
  }
  const items = [...state.items];
  if (answer || changes.length) items.push({ role: 'assistant', text: answer || 'Done.', changes });
  if (error) items.push({ role: 'error', text: error });
  const changed = history.lastMergeKey === key;
  if (changed) relabel(key, changes);
  set({ busy: false, live: null, items, pending: changed ? { key, count: changes.length } : null });
}

function hasOpenToolCall(): boolean {
  const last = conversation.at(-1);
  return !!last && last.role === 'assistant' && Array.isArray(last.content) && last.content.some((b) => (b as { type: string }).type === 'tool_use');
}

/** Drop an unfinished exchange back to the last complete answer. */
function trimToLastAnswer(): Msg[] {
  for (let i = conversation.length - 1; i >= 0; i--) {
    const m = conversation[i];
    if (m.role === 'assistant' && Array.isArray(m.content) && !m.content.some((b) => (b as { type: string }).type === 'tool_use')) return conversation.slice(0, i + 1);
  }
  return [];
}

/** Give the undo step a name that says what the AI did. */
function relabel(key: string, changes: string[]): void {
  const label = `AI: ${changes[0] ?? 'changes'}${changes.length > 1 ? ` and ${changes.length - 1} more` : ''}`;
  history.relabelLast(key, label);
}

/** Keep the last reply's changes. */
export function keepAi(): void { set({ pending: null }); }

/** Undo the last reply's changes in one go, if nothing else was changed since. */
export function undoAi(): void {
  const p = state.pending;
  if (p && history.lastMergeKey === p.key) {
    history.undo();
    toast('Undid the AI changes.');
  }
  set({ pending: null });
}

/** The pending bar goes away once anything else changes the project. */
history.subscribe(() => {
  if (state.pending && history.lastMergeKey !== state.pending.key) set({ pending: null });
});

// For the end-to-end tests: swap in a fake model.
if (typeof window !== 'undefined') (window as unknown as { __veyraAi?: unknown }).__veyraAi = { setAiTransport, store: aiStore };
