import type Anthropic from '@anthropic-ai/sdk';
import { activeKey, history, kit, session, toast } from '../ui/state';
import { bridge, type AiProvider } from '../ui/platform';
import { describeProject, focusName, type SoundName } from './describe';
import { aiTools, runTool, type ToolOutcome } from './tools';
import { analyzeMix, LISTEN_TOOL, type Renderer } from './listen';
import { channelAudio, measureVocal, VOCAL_LISTEN_TOOL } from './vocals';
import { COACH_INSTRUCTION, coachOn, QUICK_LESSONS, splitLessons } from './coach';
import { recordOutcome, runTasteTool, TASTE_TOOL_NAMES, tasteSummary } from './taste';
import { renderOffline } from '../engine/render/offline';
import { QUICK_FIXES, matchQuickFix, runQuickFix, worksSongWide, type QuickFixId } from './quick';
import { setWritingContext } from './writing';

/**
 * The AI assistant: one chat for the whole app that knows what you are
 * focused on (the selected sound or channel, or the whole song). It changes
 * the project only through Veyra's own controls (see tools.ts), and every
 * reply that changes something is one undo step, labelled "AI: ...".
 *
 * The conversation is append-only: each turn adds to the end, so earlier
 * turns are reused from Anthropic's cache instead of paid for again.
 */

/** A chat turn. A Gemini or OpenAI reply also keeps its own form (`raw`) to send back unchanged. */
type Msg = Anthropic.Beta.BetaMessageParam & { raw?: unknown };
type Reply = Anthropic.Beta.BetaMessage & { raw?: unknown };

/**
 * Claude and ChatGPT models are priced per million tokens (US dollars). Gemini has no
 * prices here: Google's free tier covers light use, and paid use is billed
 * by Google, so Veyra doesn't guess.
 */
export const AI_MODELS = [
  { id: 'auto-gemini', provider: 'gemini', name: 'Gemini Auto', blurb: 'Picks for you: Flash for writing music, Flash Lite for the rest (saves your free requests)', input: 0, output: 0, cacheRead: 0 },
  { id: 'auto-claude', provider: 'anthropic', name: 'Claude Auto', blurb: 'Picks for you: Haiku for tweaks, Sonnet for writing music', input: 0, output: 0, cacheRead: 0 },
  { id: 'auto-openai', provider: 'openai', name: 'ChatGPT Auto', blurb: 'Picks for you: Luna for tweaks, Sol for writing music', input: 0, output: 0, cacheRead: 0 },
  { id: 'claude-opus-5-5', provider: 'anthropic', name: 'Claude Opus 5.5', blurb: 'Smartest', input: 4, output: 20, cacheRead: 0.2 },
  { id: 'claude-sonnet-5-5', provider: 'anthropic', name: 'Claude Sonnet 5.5', blurb: 'Faster, about half the cost', input: 2, output: 10, cacheRead: 0.1 },
  { id: 'claude-haiku-5-5', provider: 'anthropic', name: 'Claude Haiku 5.5', blurb: 'Cheapest, for simple tweaks', input: 0.1, output: 0.5, cacheRead: 0.01 },
  { id: 'gpt-6.3-astra', provider: 'openai', name: 'ChatGPT Astra (GPT-6.3)', blurb: 'OpenAI\'s smartest', input: 8, output: 40, cacheRead: 0.4 },
  { id: 'gpt-6.2-sol', provider: 'openai', name: 'ChatGPT Sol (GPT-6.2)', blurb: 'Smart, a quarter of the cost', input: 2, output: 10, cacheRead: 0.1 },
  { id: 'gpt-6.1-terra', provider: 'openai', name: 'ChatGPT Terra (GPT-6.1)', blurb: 'Fast and cheaper', input: 1, output: 5, cacheRead: 0.05 },
  { id: 'gpt-6-luna', provider: 'openai', name: 'ChatGPT Luna (GPT-6)', blurb: 'Cheapest, for simple tweaks', input: 0.1, output: 0.5, cacheRead: 0.01 },
  { id: 'gemini-flash-latest', provider: 'gemini', name: 'Gemini Flash', blurb: 'Fast, has a free tier', input: 0, output: 0, cacheRead: 0 },
  { id: 'gemini-flash-lite-latest', provider: 'gemini', name: 'Gemini Flash Lite', blurb: 'Lightest, rarely busy', input: 0, output: 0, cacheRead: 0 },
  { id: 'gemini-pro-latest', provider: 'gemini', name: 'Gemini Pro', blurb: 'Google\'s smartest', input: 0, output: 0, cacheRead: 0 },
] as const;
export type AiModel = (typeof AI_MODELS)[number]['id'];
export const providerOf = (model: AiModel) => AI_MODELS.find((m) => m.id === model)?.provider ?? 'anthropic';
export const modelName = (model: AiModel) => AI_MODELS.find((m) => m.id === model)?.name ?? model;

/** Asking for music to be written (rather than a change to the sound). */
const WRITING = /\b(beats?|groove|rhythm|drum (pattern|part|loop)|melod(y|ies|ic)|chords?|progression|bass ?lines?|riffs?|hooks?|arp(eggio)?s?|fills?|variations?|compose|write|program|notes?|patterns?|loops?|parts?|songs?|tracks?|verse|chorus|intro|outro)\b/i;
/** Asking for a mix check: the stronger model reads the measurements better. */
const MIX_CHECK = /\b(vocals?|recording|take|design|patch|presets?|sounds? like|effect chain|chain|mix ?check|check (my|the) mix|analy[sz]e|listen to|lufs|loudness|mud(dy)?|clash(es|ing)?|masking|balance|master(ing)?|how does (it|this|the mix|my mix) sound)\b/i;

/**
 * The model that answers. An Auto choice picks a light, quick model for
 * changes to the sound and a stronger one for writing music.
 */
export function resolveModel(model: AiModel, text: string): AiModel {
  const heavy = WRITING.test(text) || MIX_CHECK.test(text);
  // Gemini's free tier gives Flash only a small daily allowance, so Auto keeps it for writing music;
  // mix checks, vocals and sound design work from Veyra's numbers and do well on Flash Lite.
  if (model === 'auto-gemini') return WRITING.test(text) ? 'gemini-flash-latest' : 'gemini-flash-lite-latest';
  if (model === 'auto-claude') return heavy ? 'claude-sonnet-5-5' : 'claude-haiku-5-5';
  if (model === 'auto-openai') return heavy ? 'gpt-6.2-sol' : 'gpt-6-luna';
  return model;
}

/** The Auto choice for a company's models. */
export const autoModel = (provider: AiProvider): AiModel => (provider === 'openai' ? 'auto-openai' : provider === 'gemini' ? 'auto-gemini' : 'auto-claude');

/** US dollars for one reply's token use (estimate: list prices, cache writes at 1.25x). Gemini: 0, not estimated. */
export function replyCost(model: AiModel, u: Partial<Anthropic.Beta.BetaUsage>): number {
  const m = AI_MODELS.find((x) => x.id === model) ?? AI_MODELS[0];
  const per = (n: number | null | undefined, price: number) => ((n ?? 0) / 1e6) * price;
  return per(u.input_tokens, m.input) + per(u.cache_creation_input_tokens, m.input * 1.25) + per(u.cache_read_input_tokens, m.cacheRead) + per(u.output_tokens, m.output);
}

const SYSTEM = `You are the AI assistant inside Veyra, a music production app (a DAW) on the user's Windows PC. You help shape sounds and the mix using Veyra's own controls, through the tools you have: EQ, envelopes, drum sound tuning, insert effects (and the effects pack), the mixer, instrument tone, tempo, key and the shared reverb and delay. You can also write music: drum steps, piano roll notes (melodies, chords, bass lines), patterns and new instrument channels.

How to work:
- Each user message starts with the current project summary and the focus. The focus is the sound or channel the user has selected; "Whole song" means the whole project. Work on the focus unless the user names something else or the problem clearly sits elsewhere (for example, a muddy bass is often fixed by cutting the kick or pads too). Say so when you change something outside the focus.
- Only write or change notes, drum steps and patterns when the user asks for music (a beat, a groove, a melody, chords, a bass line, a part for an instrument). A request about how something sounds ("punchier", "too bright") never changes notes or steps.
- When writing music: if the current pattern already has drum steps or notes the user made, start a new pattern with set_pattern (new_pattern: true) unless they asked to change the current one. Use the song's key and tempo (set them first if the user names a style that needs others), stay in the key, and write idiomatic parts for the style with sensible octaves (bass around C1 to C3, chords around C3 to C5, melodies around C4 to C6). Add an instrument with add_instrument only if no existing channel fits. Program each drum sound's row with set_drum_steps and each part with one write_notes call, all in the same reply. Afterwards, say what you wrote in plain words (chords, rhythm), and if Veyra is in Song mode, tell the user to switch to Pattern mode or place the pattern on the timeline to hear it.
- To change existing music use edit_notes (transpose, shift, velocity, length, delete) rather than rewriting it. "These notes" or "this melody" means the notes in selected_notes_by_target when there are any. For a variation, copy the pattern first (set_pattern duplicate: true) and change the copy. For a fill, write just the last steps with set_drum_steps from_step. humanize makes a programmed part feel played. Use set_drum_sound to bring in a sound the style needs (shaker, rim, tambourine) on an empty row.
- Arranging the song (only when asked): build it from patterns with place_pattern, bars counted from 1. Name the sections with set_section. Parts that play together can be separate patterns on separate tracks. For a drop or breakdown, copy the pattern with set_pattern (duplicate: true, clear_parts: ["drums"]) and place the copy there; for a build-up, a copy with a busier fill. Keep the user's existing clips unless they asked to redo the arrangement (then clear_timeline first). Typical pop and hip hop sections are 4 or 8 bars. Afterwards say the structure in one line (for example "Intro 4, Verse 8, Chorus 8...") and remind the user to switch to Song mode to hear it.
- Designing sounds: for a described sound ("a warm 80s pluck", "a dark wobbly bass"), call design_synth once with every setting (and effects if the sound needs them), on the focused synth channel, or as a new channel (new_channel true, named after the sound) when the focus isn't a synth or the user wants a new sound. set_effect_chain builds a whole chain at once ("a lo-fi chain on the keys"). Use save_preset only when the user asks to save or keep it as a preset, then say it is in My presets in the browser. Afterwards describe the sound in one line and invite the user to play a few notes to hear it.
- Make musical, moderate changes that match what was asked, the way an experienced producer would. Prefer a few well-chosen moves over many small ones. Don't change things nobody asked about.
- Hearing the mix: analyze_mix renders the song or pattern on the user's PC and measures it (loudness, peaks, balance, stereo, each part and which parts clash). Call it first when the user asks how the mix sounds, asks for a mix check, or asks for help with loudness, mud, harshness, clashing parts or balance; skip it for a simple tweak of one sound ("brighter", "more reverb"). Base your advice on its numbers: quote the main ones in plain words (for example "-19 LUFS, quieter than streaming level") and fix the biggest problems first, using the parts' targets. After mix changes made because of it, you may call it once more to check the result, then report before and after. It measures, it doesn't truly hear: taste, the performance and the song itself are still for the user's ears.
- Recorded vocals (and other recordings on a track's audio channel): call analyze_vocal on that channel first, then build the chain with vocal_chain in your next reply, choosing the style that fits the song (the tempo, key and parts say a lot: trap or drill suits rap or bright_pop, slow R&B suits rnb_airy, an acoustic song suits clean or warm) and using its suggested high_pass_hz, comp_threshold_db, compression, de_ess and mud_cut_db. Then say what the recording measured in plain words (noise, sibilance, how even it is) and what the chain does. Recording problems that EQ can't fix (distortion from clipping, loud room noise) are worth saying honestly, with how to record better next time. To balance the vocal against the beat, use analyze_mix and the channel's fader.
- Taste: a <taste> block, when present, lists what the user asked you to remember and which of your recent changes they kept or undid. Lean toward what they keep and away from what they undid, unless the request says otherwise. When the user states a lasting preference ("I like...", "always...", "never...", "remember that..."), save it with remember_preference as well as acting on it.
- Without analyze_mix you reason from the settings only. Be honest about that when it matters.
- Be quick: the user is waiting. Make all your changes in a single reply, calling every tool you need at once, and write your short answer in that same reply. Don't look things up step by step; the project summary already has every setting. The exceptions are analyze_mix and analyze_vocal: call them alone first, then make your changes in the next reply once you have its numbers.
- If a request is unclear, make your best reasonable change and say what you assumed, rather than asking first. The user can undo everything you did in one step.
- After making changes, reply in plain language in 1 to 4 short sentences: what you changed (with the key numbers) and why. No headings, no tables. If you only answer a question, keep it just as short.`;

export interface ChatItem {
  role: 'user' | 'assistant' | 'error';
  text: string;
  /** What the assistant changed while answering this. */
  changes?: string[];
  /** Coach mode: the ideas behind it, one short lesson each. */
  lessons?: string[];
}

export interface AiState {
  items: ChatItem[];
  busy: boolean;
  /** Estimated US dollars spent in this chat. */
  cost: number;
  /** Changes made so far while the assistant is working. */
  live: string[] | null;
  /** The last reply's changes are on top of the undo history, waiting for Keep or Undo. */
  pending: { key: string; count: number; request?: string; changes?: string[] } | null;
  /** When the current request started (ms since epoch), for the timer. */
  startedAt: number | null;
  /** Which round trip to the model this is (1 = the first). */
  step: number;
  /** The reply's text so far, as it streams in. */
  draft: string;
  /** The model answering right now. */
  answering: string | null;
  /** Something Veyra is doing for the AI right now, like listening to the mix. */
  activity: string | null;
}

let state: AiState = { items: [], busy: false, cost: 0, live: null, pending: null, startedAt: null, step: 0, draft: '', answering: null, activity: null };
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
export type AiTransport = (
  req: { model: AiModel; system: string; messages: Msg[]; tools: Anthropic.Beta.BetaToolUnion[]; fast?: boolean },
  /** Called with each piece of the reply's text as it arrives. */
  onDelta?: (text: string) => void,
) => Promise<{ ok: true; message: Reply } | { ok: false; error: string }>;

let transport: AiTransport | null = null;
export function setAiTransport(t: AiTransport | null): void { transport = t; }
function send(): AiTransport | null {
  if (transport) return transport;
  const ai = bridge?.ai;
  if (!ai) return null;
  return async (req, onDelta) => {
    const off = onDelta ? ai.onDelta(onDelta) : null;
    try { return await (ai.send(req) as ReturnType<AiTransport>); } finally { off?.(); }
  };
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

/**
 * Carry out a quick fix right away, without the AI (see quick.ts). It is one
 * undo step with Keep / Undo, like an AI reply. `said` is what shows as the
 * person's message.
 */
export function quickFix(id: QuickFixId, focus: string | null, said?: string, amount = 1): boolean {
  if (state.busy) return false;
  const p0 = history.get();
  const target = focus === null ? null : activeKey(p0, focus);
  const fix = QUICK_FIXES.find((f) => f.id === id)!;
  const key = `ai:${Date.now()}`;
  let changes: string[] = [];
  const nameOf = (t: string) => focusName(history.get(), t, soundName);
  history.apply('AI: quick fix', (d) => { changes = runQuickFix(d, id, target, soundName, nameOf, amount); }, { mergeKey: key, mergeAlways: true });
  const items = [...state.items, { role: 'user' as const, text: said ?? fix.label }];
  const changed = changes.length > 0 && history.lastMergeKey === key;
  if (changed) {
    relabel(key, changes);
    items.push({ role: 'assistant', text: `${fix.label}${amount > 1 ? " (a lot)" : amount < 1 ? " (a bit)" : ""}: done instantly, without the AI.`, changes, ...(coachOn() ? { lessons: [QUICK_LESSONS[id]] } : {}) });
  } else {
    items.push({ role: 'assistant', text: `${fix.label} is already as far as the quick fix goes here. Ask the AI for something more specific.` });
  }
  set({ items, pending: changed ? { key, count: changes.length } : null });
  return changed;
}

/** Ask the assistant something. `focus` is a target id, or null for the whole song. */
/** What the Check mix button asks. */
export const MIX_CHECK_PROMPT = 'Check my mix: listen to it and fix the biggest problems.';

export async function askAi(text: string, focus: string | null, chosen: AiModel, opts: { fast?: boolean } = {}): Promise<void> {
  const q = text.trim();
  if (!q || state.busy) return;
  const p0 = history.get();
  const target = focus === null ? null : activeKey(p0, focus);
  // Plain requests like "make it brighter" don't need to wait for the AI.
  const quick = matchQuickFix(q, target ? focusName(p0, target, soundName).split(/[^A-Za-z']+/) : []);
  if (quick && (target !== null || worksSongWide(quick.id))) { quickFix(quick.id, focus, q, quick.amount); return; }
  const sendReq = send();
  if (!sendReq) return;
  const model = resolveModel(chosen, q);
  stopped = false;
  if (conversationProvider !== providerOf(model)) conversation = [];
  conversationProvider = providerOf(model);
  const focusLine = target ? `Focus: ${focusName(p0, target, soundName)} (target "${target}")` : 'Focus: Whole song';
  const modeLine = `Veyra is in ${session.playMode === 'song' ? 'Song' : 'Pattern'} mode.`;
  const taste = tasteSummary();
  const ask = { type: 'text' as const, text: `<project>${JSON.stringify(describeProject(p0, soundName))}</project>\n${taste ? `<taste>\n${taste}\n</taste>\n` : ''}${focusLine}\n${modeLine}\n${coachOn() ? `${COACH_INSTRUCTION}\n` : ''}\n${q}` };
  // A reply that finished early (see below) leaves its tool results waiting: the new question joins them.
  const last = conversation.at(-1);
  if (last?.role === 'user' && Array.isArray(last.content)) last.content = [...last.content, ask];
  else conversation.push({ role: 'user', content: [ask] });
  const key = `ai:${Date.now()}`;
  const changes: string[] = [];
  let answer = '';
  let error: string | null = null;
  set({ busy: true, items: [...state.items, { role: 'user', text: q }], live: [], pending: null, startedAt: Date.now(), step: 0, draft: '', answering: modelName(model) });

  // The drum sounds the AI may put on a row: the kits' own, not your imported samples.
  setWritingContext({ drumSounds: kit ? [...kit.sounds.values()].filter((x) => x.kitId).map((x) => ({ id: x.id, name: x.name, category: x.category })) : [] });
  const tools = aiTools();
  const nameOf = (t: string) => focusName(history.get(), t, soundName);
  try {
    for (let step = 0; ; step++) {
      if (step >= MAX_STEPS) throw new Error('The assistant took too many steps and was stopped. Its changes so far are kept.');
      set({ step: step + 1, draft: '' });
      let draft = '';
      const res = await sendReq({ model, system: SYSTEM, messages: conversation, tools, fast: opts.fast !== false }, (t) => {
        if (stopped) return;
        draft += t;
        set({ draft });
      });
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
      let failed = false;
      for (const call of calls) {
        let out: ToolOutcome = { text: '', isError: false };
        if (call.name === LISTEN_TOOL || call.name === VOCAL_LISTEN_TOOL) {
          out = call.name === LISTEN_TOOL ? await listen(call.input) : await listenVocal(call.input);
          if (stopped) throw new Error('Stopped.');
          if (out.isError) failed = true;
          results.push({ type: 'tool_result', tool_use_id: call.id, content: out.text, ...(out.isError ? { is_error: true } : {}) });
          continue;
        }
        if (TASTE_TOOL_NAMES.has(call.name)) {
          const t = runTasteTool((call.input ?? {}) as Record<string, unknown>);
          if (t.change && !changes.includes(t.change)) changes.push(t.change);
          results.push({ type: 'tool_result', tool_use_id: call.id, content: t.text });
          continue;
        }
        history.apply('AI: changes', (d) => { out = runTool(d, call.name, call.input, soundName, nameOf); }, { mergeKey: key, mergeAlways: true });
        if (out.change && !changes.includes(out.change)) changes.push(out.change);
        if (out.isError) failed = true;
        results.push({ type: 'tool_result', tool_use_id: call.id, content: out.text, ...(out.isError ? { is_error: true } : {}) });
      }
      conversation.push({ role: 'user', content: results });
      set({ live: [...changes] });
      // The model already explained its changes and they all worked: skip the extra round trip
      // that would only confirm them. The results go along with the next question.
      // Measurements are for the model to read, so a reply that asked for them always continues.
      if (said && !failed && !calls.some((c) => c.name === LISTEN_TOOL || c.name === VOCAL_LISTEN_TOOL)) break;
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    // A conversation cut off mid-way can't be continued; the next question starts from the last full answer.
    if (hasOpenToolCall() || conversation.at(-1)?.role === 'user') conversation = trimToLastAnswer();
  }
  const items = [...state.items];
  if (answer || changes.length) {
    const { text: said, lessons } = splitLessons(answer);
    items.push({ role: 'assistant', text: said || 'Done.', changes, ...(lessons.length ? { lessons } : {}) });
  }
  if (error) items.push({ role: 'error', text: error });
  const changed = history.lastMergeKey === key;
  if (changed) relabel(key, changes);
  set({ busy: false, live: null, startedAt: null, step: 0, draft: '', answering: null, activity: null, items, pending: changed ? { key, count: changes.length, request: q, changes } : null });
}

/** Measure the recordings on an audio channel for the AI (vocals.ts). Changes nothing. */
async function listenVocal(raw: unknown): Promise<ToolOutcome> {
  const target = String((raw as { target?: unknown } | null)?.target ?? '');
  const p = history.get();
  const ch = p.channels.find((c) => c.id === target);
  if (ch?.kind !== 'audio') return { text: `"${target}" is not an audio channel.`, isError: true };
  const k = kit;
  if (!k) return { text: 'The sounds are still loading; try again in a moment.', isError: true };
  set({ activity: 'Listening to the recording…' });
  try {
    await new Promise((r) => setTimeout(r, 0));
    const audio = channelAudio(p, target, (id) => k.sounds.get(id)?.buffer);
    if (!audio) return { text: `Nothing is recorded on ${ch.name} yet (or its samples are missing).`, isError: true };
    return { text: JSON.stringify({ channel: ch.name, clips: audio.clips, ...measureVocal(audio.data, audio.sampleRate) }), isError: false };
  } finally {
    set({ activity: null });
  }
}

/** Render and measure the mix for the AI (listen.ts). Changes nothing. */
async function listen(raw: unknown): Promise<ToolOutcome> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as { what?: unknown; parts?: unknown };
  const what = input.what === 'song' || input.what === 'pattern' ? input.what : session.playMode === 'song' ? 'song' : 'pattern';
  const k = kit;
  if (!k) return { text: 'The sounds are still loading; try again in a moment.', isError: true };
  const render: Renderer = async (p, o) => {
    const buf = await renderOffline(p, { ...o, kit: k });
    return Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  };
  try {
    const report = await analyzeMix(history.get(), render, soundName, { what, parts: input.parts !== false }, (s) => set({ activity: s || null }));
    return { text: JSON.stringify(report), isError: false };
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), isError: true };
  } finally {
    set({ activity: null });
  }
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
export function keepAi(): void {
  const p = state.pending;
  if (p?.request) recordOutcome(p.request, p.changes ?? [], true);
  set({ pending: null });
}

/** Undo the last reply's changes in one go, if nothing else was changed since. */
export function undoAi(): void {
  const p = state.pending;
  set({ pending: null });
  if (p && history.lastMergeKey === p.key) {
    history.undo();
    toast('Undid the AI changes.');
    if (p.request) recordOutcome(p.request, p.changes ?? [], false);
  }
}

/** The pending bar goes away once anything else changes the project. */
history.subscribe(() => {
  const p = state.pending;
  if (p && history.lastMergeKey !== p.key) {
    // Ctrl+Z on the AI's changes counts as undoing them; anything else as keeping them.
    if (p.request) recordOutcome(p.request, p.changes ?? [], !history.redoLabel?.startsWith('AI'));
    set({ pending: null });
  }
});

// For the end-to-end tests: swap in a fake model.
if (typeof window !== 'undefined') (window as unknown as { __veyraAi?: unknown }).__veyraAi = { setAiTransport, store: aiStore };
