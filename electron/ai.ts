import { app, ipcMain, safeStorage } from 'electron';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';

/**
 * The AI assistant's connection to Anthropic, with the person's own API key.
 *
 * The key only ever lives here, in the main process: it is encrypted with
 * Windows' own protected storage (Electron safeStorage, DPAPI) in the app's
 * data folder, and is never sent to the window, written to a project file or
 * logged. The window asks for one model reply at a time (`ai:send`); it runs
 * the tool steps itself, because the tools change the project it holds.
 */

const MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
/** These models can hand a declined request to another model instead of stopping. */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);

const keyFile = (): string => path.join(app.getPath('userData'), 'ai-key.bin');

let cachedKey: string | null | undefined;
let current: AbortController | null = null;

async function readKey(): Promise<string | null> {
  if (cachedKey !== undefined) return cachedKey;
  try {
    const data = await readFile(keyFile());
    cachedKey = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(data) : null;
  } catch {
    cachedKey = null;
  }
  return cachedKey;
}

function client(key: string): Anthropic {
  return new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 });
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
  messages: Anthropic.Beta.BetaMessageParam[];
  tools: Anthropic.Beta.BetaToolUnion[];
}

export function registerAi(): void {
  ipcMain.handle('ai:status', async () => ({
    hasKey: !!(await readKey()),
    canEncrypt: safeStorage.isEncryptionAvailable(),
  }));

  /** Check a key with Anthropic (a free models lookup), then keep it encrypted. */
  ipcMain.handle('ai:setKey', async (_e, raw: unknown) => {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!key) return { ok: false, error: 'Paste your API key first.' };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows could not encrypt the key on this computer, so Veyra will not store it.' };
    try {
      await client(key).models.retrieve('claude-haiku-5-5');
    } catch (e) {
      return { ok: false, error: explain(e) };
    }
    await writeFile(keyFile(), safeStorage.encryptString(key));
    cachedKey = key;
    return { ok: true };
  });

  ipcMain.handle('ai:removeKey', async () => {
    await rm(keyFile(), { force: true });
    cachedKey = null;
    return { ok: true };
  });

  ipcMain.handle('ai:cancel', () => { current?.abort(); });

  /** One model reply. The window sends what to say; the key is added here. */
  ipcMain.handle('ai:send', async (_e, req: AiRequest) => {
    const key = await readKey();
    if (!key) return { ok: false, error: 'Add your Anthropic API key in AI settings first.' };
    if (!req || !MODELS.has(req.model)) return { ok: false, error: 'Unknown model.' };
    current?.abort();
    const ctrl = new AbortController();
    current = ctrl;
    try {
      const fallback = FALLBACK_MODELS.has(req.model);
      const message = await client(key).beta.messages.create({
        model: req.model,
        max_tokens: 16000,
        system: req.system,
        messages: req.messages,
        tools: req.tools,
        tool_choice: { type: 'auto' },
        output_config: { effort: 'medium' },
        // Reuse the instructions, tools and earlier turns between requests (much cheaper).
        cache_control: { type: 'ephemeral' },
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      }, { signal: ctrl.signal });
      return { ok: true, message };
    } catch (e) {
      return { ok: false, error: explain(e) };
    } finally {
      if (current === ctrl) current = null;
    }
  });
}
