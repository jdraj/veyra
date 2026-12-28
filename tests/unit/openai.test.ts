import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkOpenAiKey, explainOpenAi, fromOpenAiResponse, OpenAiError, openAiReply, toOpenAiInput } from '../../electron/openai';
import { AI_MODELS, autoModel, providerOf, replyCost, resolveModel } from '../../src/ai/assistant';
import { OPENAI_MODELS } from '../../electron/openai';

const reasoning = { type: 'reasoning', id: 'rs_1', encrypted_content: 'secret', summary: [] };
const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'set_eq', arguments: '{"target":"drums:0","low_db":4}' };
const text = (t: string) => ({ type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: t }] });
const response = (output: unknown[], extra = {}) => ({ status: 'completed', output, usage: { input_tokens: 1000, output_tokens: 50, input_tokens_details: { cached_tokens: 600, cache_write_tokens: 100 } }, ...extra });

/** A streamed reply, cut into small pieces to test that they are joined up again. */
function sse(events: unknown[], eol = '\n'): Response {
  const bytes = new TextEncoder().encode(events.map((e) => `event: x${eol}data: ${JSON.stringify(e)}${eol}${eol}`).join(''));
  return new Response(new ReadableStream({
    start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); },
  }), { status: 200 });
}
const refused = (status: number, code: string, headers: Record<string, string> = {}) => new Response(JSON.stringify({ error: { code, message: code } }), { status, headers });

const ask = { role: 'user', content: [{ type: 'text', text: 'more bass' }] };
const req = { model: 'gpt-6-luna', system: 'You are Veyra.', messages: [ask], tools: [{ name: 'set_eq', description: 'EQ', input_schema: { type: 'object' } }] };
const signal = () => new AbortController().signal;

const fetchMock = vi.fn<typeof fetch>();
const sentBody = (i: number) => JSON.parse(fetchMock.mock.calls[i][1]!.body as string);
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('ChatGPT: the chat going out', () => {
  const turn = fromOpenAiResponse(response([reasoning, text('More bass.'), call]), 'gpt-6-luna');
  const chat = [ask, turn, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'ok' }, { type: 'text', text: 'and the snare?' }] }];

  it('sends a model its own turns back unchanged, then the tool results', () => {
    expect(toOpenAiInput(chat, 'gpt-6-luna')).toEqual([
      { role: 'user', content: 'more bass' },
      reasoning, text('More bass.'), call,
      { type: 'function_call_output', call_id: 'call_1', output: 'ok' },
      { role: 'user', content: 'and the snare?' },
    ]);
  });

  it('rebuilds the turns of a different model without its private thinking', () => {
    expect(toOpenAiInput(chat, 'gpt-6.2-sol').slice(1, 3)).toEqual([
      { role: 'assistant', content: 'More bass.' },
      { type: 'function_call', call_id: 'call_1', name: 'set_eq', arguments: JSON.stringify({ target: 'drums:0', low_db: 4 }) },
    ]);
  });

  it('marks a failed tool result', () => {
    expect(toOpenAiInput([{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c', content: 'no such sound', is_error: true }] }], 'x'))
      .toEqual([{ type: 'function_call_output', call_id: 'c', output: 'Error: no such sound' }]);
  });
});

describe('ChatGPT: the reply coming back', () => {
  it('streams the text and returns the tool calls and token use', async () => {
    for (const eol of ['\n', '\r\n']) {
      fetchMock.mockResolvedValueOnce(sse([
        { type: 'response.output_text.delta', delta: 'More ' },
        { type: 'response.output_text.delta', delta: 'bass.' },
        { type: 'response.completed', response: response([reasoning, text('More bass.'), call]) },
      ], eol));
      let shown = '';
      const m = await openAiReply('sk-test', req, signal(), (t) => { shown += t; });
      expect(shown).toBe('More bass.');
      expect(m.stop_reason).toBe('tool_use');
      expect(m.content).toEqual([{ type: 'text', text: 'More bass.' }, { type: 'tool_use', id: 'call_1', name: 'set_eq', input: { target: 'drums:0', low_db: 4 } }]);
      expect(m.usage).toEqual({ input_tokens: 300, cache_read_input_tokens: 600, cache_creation_input_tokens: 100, output_tokens: 50 });
    }
    const body = sentBody(0);
    expect(body).toMatchObject({ model: 'gpt-6-luna', instructions: 'You are Veyra.', store: false, stream: true, reasoning: { effort: 'low' } });
    expect(body.tools[0]).toEqual({ type: 'function', name: 'set_eq', description: 'EQ', parameters: { type: 'object' }, strict: false });
  });

  it('uses the pieces when the closing event carries no output', async () => {
    fetchMock.mockResolvedValueOnce(sse([{ type: 'response.output_item.done', item: text('Hi.') }, { type: 'response.completed', response: response([]) }]));
    expect((await openAiReply('k', req, signal(), () => {})).content).toEqual([{ type: 'text', text: 'Hi.' }]);
  });

  it('tells a cut-off reply and a refusal apart', () => {
    expect(fromOpenAiResponse(response([call], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), 'm').stop_reason).toBe('max_tokens');
    expect(fromOpenAiResponse(response([{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }]), 'm').stop_reason).toBe('refusal');
  });

  it('does not accept a reply whose connection dropped half way', async () => {
    fetchMock.mockResolvedValueOnce(sse([{ type: 'response.output_text.delta', delta: 'More' }]));
    await expect(openAiReply('k', req, signal(), () => {})).rejects.toMatchObject({ code: 'cut_off' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('ChatGPT: when something goes wrong', () => {
  const done = () => sse([{ type: 'response.completed', response: response([text('Done.')]) }]);

  it('waits as long as OpenAI asks, then tries again', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(refused(429, 'rate_limit_exceeded', { 'retry-after': '2' })).mockResolvedValueOnce(done());
    const p = openAiReply('k', req, signal(), () => {});
    await vi.advanceTimersByTimeAsync(1900);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect((await p).content).toEqual([{ type: 'text', text: 'Done.' }]);
  });

  it('does not retry an empty balance, a long wait or a bad key', async () => {
    for (const r of [refused(429, 'credit_balance_exhausted'), refused(429, 'rate_limit_exceeded', { 'retry-after': '600' }), refused(401, 'invalid_api_key'), refused(503, 'server_is_overloaded', { 'x-should-retry': 'false' })]) {
      fetchMock.mockReset().mockResolvedValueOnce(r);
      await expect(openAiReply('k', req, signal(), () => {})).rejects.toBeInstanceOf(OpenAiError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('stops at once when Stop is pressed during a wait', async () => {
    fetchMock.mockResolvedValueOnce(refused(503, 'server_is_overloaded', { 'retry-after': '20' }));
    const ctrl = new AbortController();
    const p = openAiReply('k', req, ctrl.signal, () => {});
    setTimeout(() => ctrl.abort(), 20);
    expect(explainOpenAi(await p.catch((e) => e))).toBe('Stopped.');
  });

  it('asks again without old thinking if OpenAI cannot read it', async () => {
    const turn = fromOpenAiResponse(response([reasoning, text('Hi.')]), req.model);
    fetchMock.mockResolvedValueOnce(refused(400, 'invalid_encrypted_content')).mockResolvedValueOnce(done());
    await openAiReply('k', { ...req, messages: [ask, turn, ask] }, signal(), () => {});
    expect(JSON.stringify(sentBody(0))).toContain('encrypted_content');
    expect(JSON.stringify(sentBody(1))).not.toContain('encrypted_content');
  });

  it('says what to do in plain words', async () => {
    fetchMock.mockResolvedValueOnce(refused(401, 'invalid_api_key'));
    expect(explainOpenAi(await checkOpenAiKey('bad').catch((e) => e))).toMatch(/refused the API key/);
    expect(explainOpenAi(new OpenAiError(429, 'credit_balance_exhausted', ''))).toMatch(/no credit.*ChatGPT Plus/);
    expect(explainOpenAi(new OpenAiError(429, 'project_spend_limit_exceeded', ''))).toMatch(/spending or usage limit/);
    expect(explainOpenAi(new TypeError('fetch failed'))).toMatch(/internet/);
  });
});

describe('ChatGPT models in the model list', () => {
  it('Auto picks Luna for tweaks and Sol for writing music', () => {
    expect(resolveModel('auto-openai', 'the pad is too bright')).toBe('gpt-6-luna');
    expect(resolveModel('auto-openai', 'write a trap beat')).toBe('gpt-6.2-sol');
    expect(autoModel('openai')).toBe('auto-openai');
  });
  it('every ChatGPT model on the list is one the app will send to', () => {
    const listed = AI_MODELS.filter((m) => m.provider === 'openai' && m.id !== 'auto-openai').map((m) => m.id as string);
    expect(new Set(listed)).toEqual(OPENAI_MODELS);
    expect(providerOf('gpt-6-luna')).toBe('openai');
  });
  it('estimates the cost, cached input included', () => {
    expect(replyCost('gpt-6.2-sol', { input_tokens: 1e6, cache_read_input_tokens: 1e6, output_tokens: 1e6 })).toBeCloseTo(12.1);
  });
});
