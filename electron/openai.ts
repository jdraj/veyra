/**
 * The AI assistant's connection to OpenAI (the ChatGPT models), over its
 * Responses API. The window's chat stays in Claude's message format; this
 * translates it on the way out and shapes the reply like a Claude message on
 * the way back, so the assistant's tool loop works the same for every company.
 *
 * Nothing here touches Electron, so it can be tested on its own.
 */

const OPENAI_API = 'https://api.openai.com/v1';
export const OPENAI_MODELS = new Set(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
/** Looking this up is free, and shows whether a key works. */
const CHECK_MODEL = 'gpt-6-luna';

/** Gives up when nothing at all has arrived for this long. */
const IDLE_TIMEOUT_MS = 60_000;
/** Waits before asking a busy server again, when it doesn't say how long. */
const BUSY_WAITS_MS = [1000, 3000];
/** A longer wait than this isn't worth sitting through: say so instead. */
const MAX_WAIT_MS = 30_000;
/** Thinking counts towards this too; OpenAI suggests leaving at least this much room. */
const MAX_OUTPUT_TOKENS = 25_000;

/** Limits that waiting won't clear: no credit, or a spending limit reached. */
const SPENT = new Set(['credit_balance_exhausted', 'insufficient_quota', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded']);

export class OpenAiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfterMs: number | null = null, readonly mayRetry = true) {
    super(message);
  }
}

interface ChatMessage { role: string; content?: unknown; raw?: unknown }
interface ChatRequest { model: string; system: string; messages: ChatMessage[]; tools: unknown[]; fast?: boolean }
/** A reply's own items (thinking included, encrypted), kept to send back unchanged to the model that wrote them. */
interface RawTurn { model: string; items: unknown[] }

const resultText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c?.text ?? '').join('\n') : '';

/**
 * Claude-format chat in, Responses API input out. `replay` sends a model's
 * earlier turns back exactly as it wrote them. Another model's turns (Auto
 * switches between two) are rebuilt from their text and tool calls instead,
 * because encrypted thinking belongs to the model that made it.
 */
export function toOpenAiInput(messages: ChatMessage[], model: string, replay = true): unknown[] {
  const out: unknown[] = [];
  for (const m of messages) {
    const raw = m.raw as RawTurn | undefined;
    if (replay && m.role === 'assistant' && raw?.model === model && Array.isArray(raw.items)) {
      out.push(...raw.items);
      continue;
    }
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : ((m.content ?? []) as any[]);
    for (const b of blocks) {
      if (b.type === 'text') out.push({ role: m.role, content: b.text });
      else if (b.type === 'tool_use') out.push({ type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
      else if (b.type === 'tool_result') {
        const text = resultText(b.content);
        out.push({ type: 'function_call_output', call_id: b.tool_use_id, output: b.is_error ? `Error: ${text}` : text });
      }
    }
  }
  return out;
}

function toBody(req: ChatRequest, replay: boolean) {
  return {
    model: req.model,
    instructions: req.system,
    input: toOpenAiInput(req.messages, req.model, replay),
    // Not strict: strict mode requires every setting on every call, and Veyra's tools have optional ones.
    tools: req.tools.map((t: any) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false })),
    reasoning: { effort: req.fast === false ? 'medium' : 'low' },
    max_output_tokens: MAX_OUTPUT_TOKENS,
    // OpenAI keeps replies for at least 30 days unless told not to.
    store: false,
    stream: true,
  };
}

/** A finished response, shaped like a Claude message. */
export function fromOpenAiResponse(response: any, model: string) {
  const items: any[] = response?.output ?? [];
  const content: any[] = [];
  let refused = response?.incomplete_details?.reason === 'content_filter';
  for (const item of items) {
    if (item.type === 'message') {
      for (const part of item.content ?? []) {
        if (part.type === 'output_text' && part.text) content.push({ type: 'text', text: part.text });
        if (part.type === 'refusal') refused = true;
      }
    } else if (item.type === 'function_call') {
      let input: unknown = {};
      try { input = JSON.parse(item.arguments || '{}'); } catch { /* the tool reports what is missing */ }
      content.push({ type: 'tool_use', id: item.call_id, name: item.name, input });
    }
  }
  const cutOff = response?.status === 'incomplete';
  const stop_reason = refused ? 'refusal' : cutOff ? 'max_tokens' : content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  const u = response?.usage ?? {};
  const cached = u.input_tokens_details?.cached_tokens ?? 0;
  const written = u.input_tokens_details?.cache_write_tokens ?? 0;
  return {
    role: 'assistant',
    content,
    stop_reason,
    // OpenAI's input count includes the cached part; Claude's format counts them apart.
    usage: {
      input_tokens: Math.max(0, (u.input_tokens ?? 0) - cached - written),
      cache_read_input_tokens: cached,
      cache_creation_input_tokens: written,
      output_tokens: u.output_tokens ?? 0,
    },
    raw: { model, items } satisfies RawTurn,
  };
}

function retryAfter(h: Headers): number | null {
  const ms = parseFloat(h.get('retry-after-ms') ?? '');
  if (Number.isFinite(ms)) return ms;
  const after = h.get('retry-after');
  if (!after) return null;
  const s = Number(after);
  if (Number.isFinite(s)) return s * 1000;
  const at = Date.parse(after);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

async function failure(res: Response): Promise<OpenAiError> {
  const json: any = await res.json().catch(() => ({}));
  const err = json?.error ?? {};
  return new OpenAiError(res.status, err.code ?? err.type ?? '', err.message ?? res.statusText, retryAfter(res.headers), res.headers.get('x-should-retry') !== 'false');
}

/** Check a key with a free model lookup. Throws if it doesn't work. */
export async function checkOpenAiKey(key: string): Promise<void> {
  const res = await fetch(`${OPENAI_API}/models/${CHECK_MODEL}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw await failure(res);
}

/** One streamed response. Text goes to `onText` as it arrives; the finished response is returned. */
async function streamOnce(key: string, body: unknown, signal: AbortSignal, onText: (t: string) => void): Promise<any> {
  const idle = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poke = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(Object.assign(new Error('OpenAI took too long to answer.'), { name: 'TimeoutError' })), IDLE_TIMEOUT_MS);
  };
  poke();
  try {
    const res = await fetch(`${OPENAI_API}/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, idle.signal]),
    });
    if (!res.ok || !res.body) throw await failure(res);
    const items: unknown[] = [];
    let finished: any = null;
    const take = (event: any) => {
      switch (event?.type) {
        case 'response.output_text.delta': onText(event.delta ?? ''); break;
        case 'response.output_item.done': items.push(event.item); break;
        case 'response.completed':
        case 'response.incomplete': finished = event.response; break;
        case 'response.failed': {
          const e = event.response?.error;
          throw new OpenAiError(500, e?.code ?? 'server_error', e?.message ?? 'The reply failed.');
        }
        case 'error': {
          const e = event.error ?? event;
          throw new OpenAiError(500, e.code ?? '', e.message ?? 'The reply failed.');
        }
      }
    };
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const drain = (block: string) => {
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') take(JSON.parse(data));
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      poke();
      // A line ending can be split across two pieces, so tidy the joined text rather than each piece.
      buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let cut: number;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        drain(block);
      }
    }
    if (buf.trim()) drain(buf);
    // Without its closing event a reply may be missing changes, so it doesn't count.
    if (!finished) throw new OpenAiError(502, 'cut_off', 'The connection closed before the reply was finished.');
    return finished.output?.length ? finished : { ...finished, output: items };
  } catch (e) {
    if (idle.signal.aborted && !signal.aborted) throw idle.signal.reason;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(t); reject(Object.assign(new Error('Stopped.'), { name: 'AbortError' })); };
    const t = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

/** One reply, asking again after a short wait if OpenAI is busy (never once text is on screen). */
export async function openAiReply(key: string, req: ChatRequest, signal: AbortSignal, onText: (t: string) => void) {
  let replay = true;
  let sent = false;
  const tell = (t: string) => { if (t) { sent = true; onText(t); } };
  for (let attempt = 0; ;) {
    try {
      return fromOpenAiResponse(await streamOnce(key, toBody(req, replay), signal, tell), req.model);
    } catch (e) {
      if (sent || signal.aborted || !(e instanceof OpenAiError)) throw e;
      if (replay && e.code === 'invalid_encrypted_content') { replay = false; continue; }
      const busy = e.status >= 500 || (e.status === 429 && !SPENT.has(e.code));
      const wait = e.retryAfterMs ?? BUSY_WAITS_MS[attempt] * (0.8 + Math.random() * 0.4);
      if (!busy || !e.mayRetry || SPENT.has(e.code) || attempt >= BUSY_WAITS_MS.length || wait > MAX_WAIT_MS) throw e;
      attempt++;
      await pause(wait, signal);
    }
  }
}

/** A plain-language message for anything that went wrong talking to OpenAI. */
export function explainOpenAi(e: unknown): string {
  if (e instanceof OpenAiError) {
    if (e.code === 'credit_balance_exhausted' || e.code === 'insufficient_quota') return 'Your OpenAI API account has no credit. A ChatGPT Plus plan doesn\'t include any: add credit under Billing at platform.openai.com, then try again.';
    if (SPENT.has(e.code)) return 'Your OpenAI account has reached a spending or usage limit. Raise it under Limits at platform.openai.com, or wait for it to reset.';
    if (e.status === 401) return 'OpenAI refused the API key. Check it in AI settings, or paste a new one.';
    if (e.status === 403 && /country|region|territory/i.test(`${e.code} ${e.message}`)) return 'OpenAI doesn\'t offer its API from your location.';
    if (e.status === 403) return 'This OpenAI key isn\'t allowed to do that. If it is a restricted key, give it access to Models and Responses at platform.openai.com.';
    if (e.status === 404 || e.code === 'model_not_found') return 'OpenAI doesn\'t offer that model to this key. Try another ChatGPT model in AI settings.';
    if (e.code === 'context_length_exceeded') return 'This chat has grown too long for the model. Press New chat and ask again.';
    if (e.status === 429) return 'Too many requests for your OpenAI account right now. Wait a minute and try again.';
    if (e.code === 'cut_off') return 'The connection to OpenAI dropped before the reply was finished. Try again.';
    if (e.status >= 500) return 'OpenAI\'s servers are having trouble right now. Try again in a few minutes, or switch to another model in AI settings.';
    return `OpenAI could not use the request: ${e.message}`;
  }
  if (e instanceof Error && e.name === 'AbortError') return 'Stopped.';
  if (e instanceof Error && e.name === 'TimeoutError') return 'OpenAI took too long to answer. Try again.';
  if (e instanceof TypeError) return 'Could not reach OpenAI. Check your internet connection.';
  return e instanceof Error ? e.message : String(e);
}
