import { app, ipcMain, safeStorage } from 'electron';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { isExhausted, localTime, markExhausted, nextPacificMidnight, readQuota, type QuotaHit } from './geminiQuota';
import { checkOpenAiKey, explainOpenAi, OPENAI_MODELS, openAiReply } from './openai';

/**
 * The AI assistant's connection to Anthropic, Google and OpenAI (openai.ts),
 * with the person's own API keys.
 *
 * A key only ever lives here, in the main process: it is encrypted with
 * Windows' own protected storage (Electron safeStorage, DPAPI) in the app's
 * data folder, and is never sent to the window, written to a project file or
 * logged. The window asks for one model reply at a time (`ai:send`); it runs
 * the tool steps itself, because the tools change the project it holds.
 */

const MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
/** These models can hand a declined request to another model instead of stopping. */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);

const GEMINI_MODELS = new Set(['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-pro-latest']);

type Provider = 'anthropic' | 'gemini' | 'openai';
const PROVIDERS: Record<Provider, { name: string; file: string; explain: (e: unknown) => string }> = {
  anthropic: { name: 'Anthropic', file: 'ai-key.bin', explain },
  gemini: { name: 'Gemini', file: 'ai-key-gemini.bin', explain: explainGemini },
  openai: { name: 'OpenAI', file: 'ai-key-openai.bin', explain: explainOpenAi },
};
const providerOf = (model: string): Provider => (GEMINI_MODELS.has(model) ? 'gemini' : OPENAI_MODELS.has(model) ? 'openai' : 'anthropic');
const toProvider = (which: unknown): Provider => (which === 'gemini' || which === 'openai' ? which : 'anthropic');
const keyFile = (p: Provider): string => path.join(app.getPath('userData'), PROVIDERS[p].file);

const cachedKey: Partial<Record<Provider, string | null>> = {};
let current: AbortController | null = null;

async function readKey(p: Provider): Promise<string | null> {
  if (cachedKey[p] !== undefined) return cachedKey[p]!;
  try {
    const data = await readFile(keyFile(p));
    cachedKey[p] = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(data) : null;
  } catch {
    cachedKey[p] = null;
  }
  return cachedKey[p]!;
}

function client(key: string): Anthropic {
  // A reply that takes longer than this is stuck, not thinking: better to say so than keep the person waiting.
  return new Anthropic({ apiKey: key, maxRetries: 1, timeout: 60_000 });
}

/** A plain-language message for anything that went wrong talking to Anthropic. */
function explain(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'Anthropic refused the API key. Check it in AI settings, or paste a new one.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to use that model. Try another model in AI settings.';
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests for your Anthropic account right now. Wait a minute and try again.';
  if (e instanceof Anthropic.BadRequestError) {
    const m = e.message ?? '';
    if (/credit|balance|billing/i.test(m)) return 'Your Anthropic account is out of credit. Add credit at console.anthropic.com, then try again.';
    return `Anthropic could not use the request: ${m}`;
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return 'Anthropic took too long to answer. Try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach Anthropic. Check your internet connection.';
  if (e instanceof Anthropic.APIUserAbortError) return 'Stopped.';
  if (e instanceof Anthropic.APIError) return `Anthropic error ${e.status ?? ''}: ${e.message}`.trim();
  return e instanceof Error ? e.message : String(e);
}

export interface AiRequest {
  model: string;
  system: string;
  /** Claude's message format. A Gemini or OpenAI reply's own content rides along as `raw`, to send back unchanged. */
  messages: (Anthropic.Beta.BetaMessageParam & { raw?: unknown })[];
  tools: Anthropic.Beta.BetaToolUnion[];
  /** Fast replies: the model thinks less before answering (the default). */
  fast?: boolean;
}

const status = async () => {
  const anthropic = !!(await readKey('anthropic'));
  const gemini = !!(await readKey('gemini'));
  const openai = !!(await readKey('openai'));
  return { hasKey: anthropic || gemini || openai, keys: { anthropic, gemini, openai }, canEncrypt: safeStorage.isEncryptionAvailable() };
};

export function registerAi(): void {
  ipcMain.handle('ai:status', status);

  /** Check a key with its provider (a free model lookup), then keep it encrypted. */
  ipcMain.handle('ai:setKey', async (_e, raw: unknown, which: unknown) => {
    const provider = toProvider(which);
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!key) return { ok: false, error: 'Paste your API key first.' };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows could not encrypt the key on this computer, so Veyra will not store it.' };
    try {
      if (provider === 'gemini') await checkGeminiKey(key);
      else if (provider === 'openai') await checkOpenAiKey(key);
      else await client(key).models.retrieve('claude-haiku-5-5');
    } catch (e) {
      return { ok: false, error: PROVIDERS[provider].explain(e) };
    }
    await writeFile(keyFile(provider), safeStorage.encryptString(key));
    cachedKey[provider] = key;
    return { ok: true };
  });

  ipcMain.handle('ai:removeKey', async (_e, which: unknown) => {
    const provider = toProvider(which);
    await rm(keyFile(provider), { force: true });
    cachedKey[provider] = null;
    return { ok: true };
  });

  ipcMain.handle('ai:cancel', () => { current?.abort(); });

  /** One model reply. The window sends what to say; the key is added here. */
  ipcMain.handle('ai:send', async (e, req: AiRequest) => {
    // Text is passed to the window as it arrives, so a reply shows word by word.
    const onText = (t: string) => { if (t && !e.sender.isDestroyed()) e.sender.send('ai:delta', t); };
    if (!req || (!MODELS.has(req.model) && !GEMINI_MODELS.has(req.model) && !OPENAI_MODELS.has(req.model))) return { ok: false, error: 'Unknown model.' };
    const provider = providerOf(req.model);
    const key = await readKey(provider);
    if (!key) return { ok: false, error: `Add your ${PROVIDERS[provider].name} API key in AI settings first.` };
    current?.abort();
    const ctrl = new AbortController();
    current = ctrl;
    try {
      if (provider === 'gemini') return { ok: true, message: await geminiReply(key, req, ctrl.signal, onText) };
      if (provider === 'openai') return { ok: true, message: await openAiReply(key, req, ctrl.signal, onText) };
      const fallback = FALLBACK_MODELS.has(req.model);
      const stream = client(key).beta.messages.stream({
        model: req.model,
        max_tokens: 16000,
        system: req.system,
        // Strip another company's own copy of its turns, in case the chat switched models.
        messages: req.messages.map(({ raw: _raw, ...m }) => m as Anthropic.Beta.BetaMessageParam),
        tools: req.tools,
        tool_choice: { type: 'auto' },
        // Effort is how long Claude thinks first; low is quick and plenty for mixing moves.
        output_config: { effort: req.fast === false ? 'medium' : 'low' },
        // Reuse the instructions, tools and earlier turns between requests (much cheaper).
        cache_control: { type: 'ephemeral' },
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      }, { signal: ctrl.signal });
      stream.on('text', (delta) => onText(delta));
      const message = await stream.finalMessage();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, error: PROVIDERS[provider].explain(e) };
    } finally {
      if (current === ctrl) current = null;
    }
  });
}

// ---------- Gemini (Google AI Studio key), over its REST API ----------

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
/** One Gemini request gives up after this long (it then counts as busy and the next model is tried). */
const REQUEST_TIMEOUT_MS = 40_000;

class GeminiError extends Error {
  /** For a 429: which limit ran out. */
  readonly quota?: QuotaHit;
  constructor(readonly status: number, message: string, detail?: unknown) {
    super(message);
    if (status === 429) this.quota = readQuota(detail, message);
  }
}

async function gemini(key: string, pathAndQuery: string, body?: unknown, signal?: AbortSignal): Promise<any> {
  const res = await fetch(`${GEMINI_API}/${pathAndQuery}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-goog-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new GeminiError(res.status, json?.error?.message ?? res.statusText, json?.error);
  return json;
}

const checkGeminiKey = (key: string) => gemini(key, 'models/gemini-flash-latest');

function explainGemini(e: unknown): string {
  if (e instanceof GeminiError) {
    if (e.status === 400 && /api key/i.test(e.message)) return 'Google refused the API key. Check it in AI settings, or paste a new one.';
    if (e.status === 401 || e.status === 403) return 'Google refused the API key, or it is not allowed to use this model.';
    if (e.status === 503 || (e.status >= 500 && e.status < 600)) return 'Google\'s Gemini servers are overloaded right now (common on the free tier at busy times). Veyra waited and retried, and tried the lighter Gemini models too. Try again in a few minutes, or switch to a Claude model in AI settings.';
    if (e.status === 429 && e.quota?.kind === 'day') return `Your Gemini key has used today's free requests (Flash and Flash Lite each have their own daily allowance, and Veyra tried both). They reset at ${localTime(nextPacificMidnight())} your time (midnight in California). Until then, the quick fix buttons still work, or use a Claude key, or turn on billing for the key in Google AI Studio.`;
    if (e.status === 429) return 'Gemini\'s free tier allows only a few requests a minute, and they ran out even after Veyra waited and tried the lighter model. Wait a minute before the next request; a Check mix or Vocal chain uses two or three requests.';
    if (e.status === 404) return 'Google does not offer that Gemini model to this key. Try the other one in AI settings.';
    return `Gemini error ${e.status}: ${e.message}`;
  }
  if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError')) return e.name === 'AbortError' ? 'Stopped.' : 'Gemini took too long to answer. Try again.';
  if (e instanceof TypeError) return 'Could not reach Google. Check your internet connection.';
  return e instanceof Error ? e.message : String(e);
}

/** Claude-format chat in, Gemini request out. Gemini's own turns are sent back exactly as it wrote them. */
function toGeminiContents(messages: AiRequest['messages']): unknown[] {
  const names = new Map<string, string>(); // tool call id -> tool name
  const out: unknown[] = [];
  for (const m of messages) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content as any[]);
    for (const b of blocks) if (b.type === 'tool_use') names.set(b.id, b.name);
    if (m.role === 'assistant') {
      out.push(m.raw ?? {
        role: 'model',
        parts: blocks.flatMap((b): unknown[] => (b.type === 'text' ? [{ text: b.text }] : b.type === 'tool_use' ? [{ functionCall: { name: b.name, args: b.input } }] : [])),
      });
      continue;
    }
    out.push({
      role: 'user',
      parts: blocks.flatMap((b): unknown[] => {
        if (b.type === 'text') return [{ text: b.text }];
        if (b.type === 'tool_result') {
          const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c: any) => c.text ?? '').join('\n');
          const name = names.get(b.tool_use_id) ?? 'tool';
          const id = b.tool_use_id.startsWith('gm_') ? undefined : b.tool_use_id;
          return [{ functionResponse: { name, ...(id ? { id } : {}), response: b.is_error ? { error: text } : { result: text } } }];
        }
        return [];
      }),
    });
  }
  return out;
}

/** One Gemini reply, shaped like a Claude message so the window's tool loop works the same. */
async function geminiReply(key: string, req: AiRequest, signal: AbortSignal, onText: (t: string) => void) {
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: toGeminiContents(req.messages),
    tools: [{
      functionDeclarations: req.tools.map((t: any) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })),
    }],
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    // Gemini's newer models think hard before answering unless told otherwise, which is most of the wait.
    generationConfig: { maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: req.fast === false ? 'MEDIUM' : 'LOW' } },
  };
  const { json, model, why } = await geminiWithRetry(key, req.model, body, signal, onText);
  const notice = model !== req.model ? `${GEMINI_NAMES[req.model] ?? req.model} ${why ?? 'was busy'}, so ${GEMINI_NAMES[model] ?? model} answered.` : undefined;
  const cand = json?.candidates?.[0];
  const raw = cand?.content ?? { role: 'model', parts: [] };
  const content: any[] = [];
  let n = 0;
  for (const part of raw.parts ?? []) {
    if (part.thought) continue;
    if (typeof part.text === 'string' && part.text) content.push({ type: 'text', text: part.text });
    if (part.functionCall) content.push({ type: 'tool_use', id: part.functionCall.id ?? `gm_${Date.now()}_${n++}`, name: part.functionCall.name, input: part.functionCall.args ?? {} });
  }
  const reason = cand?.finishReason;
  const blocked = !cand || reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' || reason === 'BLOCKLIST' || json?.promptFeedback?.blockReason;
  const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : blocked ? 'refusal' : reason === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn';
  const u = json?.usageMetadata ?? {};
  return {
    role: 'assistant',
    content,
    stop_reason,
    usage: { input_tokens: u.promptTokenCount ?? 0, output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) },
    raw: { role: 'model', parts: raw.parts ?? [] },
    ...(notice ? { notice } : {}),
  };
}

const GEMINI_NAMES: Record<string, string> = {
  'gemini-pro-latest': 'Gemini Pro', 'gemini-flash-latest': 'Gemini Flash', 'gemini-flash-lite-latest': 'Gemini Flash Lite',
};
/** Where to go when a model is overloaded: from the busiest to the lightest. */
const GEMINI_FALLBACK: Record<string, string> = { 'gemini-pro-latest': 'gemini-flash-latest', 'gemini-flash-latest': 'gemini-flash-lite-latest' };
/** "High demand" (503) and brief server errors pass if you wait a moment; this waits up to about 10 s per model. */
const BUSY_WAITS_MS = [1000, 2500];
const isBusy = (e: unknown) => e instanceof GeminiError && (e.status === 503 || e.status === 500 || e.status === 502 || e.status === 504);

async function geminiWithRetry(key: string, first: string, body: unknown, signal: AbortSignal, onText: (t: string) => void): Promise<{ json: any; model: string; why?: string }> {
  let model = first;
  let why: string | undefined;
  let sent = false;
  const tell = (t: string) => { sent = true; onText(t); };
  // Don't spend a request on a model whose free daily allowance is already used up.
  while (isExhausted(model) && GEMINI_FALLBACK[model]) { model = GEMINI_FALLBACK[model]; why = 'had used its free requests for today'; }
  if (isExhausted(model)) throw new GeminiError(429, 'daily limit', { details: [{ violations: [{ quotaId: 'PerDay' }] }] });
  for (;;) {
    let waitedForMinute = false;
    for (let attempt = 0; ; attempt++) {
      try {
        return { json: await geminiStream(key, model, body, signal, tell), model, why };
      } catch (e) {
        // Part of the answer is already on screen: asking again would repeat it.
        if (sent) throw e;
        // An older model that doesn't take a thinking level: ask again without one.
        if (e instanceof GeminiError && e.status === 400 && /thinking/i.test(e.message) && (body as any).generationConfig?.thinkingConfig) {
          delete (body as any).generationConfig.thinkingConfig;
          continue;
        }
        if (signal.aborted) throw e;
        if (e instanceof GeminiError && e.status === 429) {
          const q = e.quota!;
          if (q.kind === 'day') markExhausted(model);
          // A per-minute limit that clears soon: wait for it once, on the same model.
          else if (!waitedForMinute && (q.retryAfter ?? 15) <= 30) {
            waitedForMinute = true;
            await new Promise((r) => setTimeout(r, Math.min(30, (q.retryAfter ?? 15) + 0.5) * 1000));
            if (signal.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
            continue;
          }
          // Each model has its own allowance: the lighter one may still have some.
          const next = GEMINI_FALLBACK[model];
          if (!next || isExhausted(next)) throw e;
          model = next;
          why = q.kind === 'day' ? 'had used its free requests for today' : 'hit its per-minute limit';
          break;
        }
        const timedOut = e instanceof Error && e.name === 'TimeoutError';
        if (!isBusy(e) && !timedOut) throw e;
        if (timedOut) attempt = BUSY_WAITS_MS.length; // waited long enough already: go straight to a lighter model
        if (attempt >= BUSY_WAITS_MS.length) {
          const next = GEMINI_FALLBACK[model];
          if (!next) throw timedOut ? e : new GeminiError(503, 'busy');
          model = next;
          why = 'was busy';
          break;
        }
        await new Promise((r) => setTimeout(r, BUSY_WAITS_MS[attempt] * (0.8 + Math.random() * 0.4)));
        if (signal.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
      }
    }
  }
}

/**
 * One Gemini reply, streamed (server-sent events), put back together into the
 * same shape a plain request returns. Gives up if nothing arrives for a while.
 */
async function geminiStream(key: string, model: string, body: unknown, signal: AbortSignal, onText: (t: string) => void): Promise<any> {
  const idle = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poke = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(Object.assign(new Error('Gemini took too long to answer.'), { name: 'TimeoutError' })), REQUEST_TIMEOUT_MS); };
  poke();
  try {
    const res = await fetch(`${GEMINI_API}/models/${model}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, idle.signal]),
    });
    if (!res.ok || !res.body) {
      const json: any = await res.json().catch(() => ({}));
      const err = Array.isArray(json) ? json[0]?.error : json?.error;
      throw new GeminiError(res.status, err?.message ?? res.statusText, err);
    }
    const parts: any[] = [];
    let finishReason: string | undefined;
    let usageMetadata: unknown;
    let promptFeedback: unknown;
    const take = (chunk: any) => {
      if (chunk?.error) throw new GeminiError(chunk.error.code ?? 500, chunk.error.message ?? 'Gemini error', chunk.error);
      const cand = chunk?.candidates?.[0];
      for (const part of cand?.content?.parts ?? []) {
        const last = parts.at(-1);
        // Text arrives in pieces: join pieces of the same kind into one part, keeping any signature.
        if (typeof part.text === 'string' && last && typeof last.text === 'string' && !!last.thought === !!part.thought && !last.functionCall && !part.functionCall) {
          last.text += part.text;
          if (part.thoughtSignature) last.thoughtSignature = part.thoughtSignature;
        } else {
          parts.push({ ...part });
        }
        if (typeof part.text === 'string' && !part.thought) onText(part.text);
      }
      if (cand?.finishReason) finishReason = cand.finishReason;
      if (chunk?.usageMetadata) usageMetadata = chunk.usageMetadata;
      if (chunk?.promptFeedback) promptFeedback = chunk.promptFeedback;
    };
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      poke();
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let cut: number;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const event = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (data) take(JSON.parse(data));
      }
    }
    const rest = buf.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (rest) take(JSON.parse(rest));
    const got = parts.length > 0 || !!finishReason;
    return { candidates: got ? [{ content: { role: 'model', parts }, finishReason }] : [], usageMetadata, promptFeedback };
  } catch (e) {
    // A stall reads as the idle timer's own error, so it is retried like a busy server.
    if (idle.signal.aborted && !signal.aborted) throw idle.signal.reason;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

