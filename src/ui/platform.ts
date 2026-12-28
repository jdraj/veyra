/** What the Electron shell offers the app (see electron/preload.ts). */
export interface VeyraBridge {
  platform: string;
  saveProject(json: string, path: string | null, saveAs: boolean, suggestedName: string): Promise<{ path: string } | null>;
  openProject(): Promise<{ path: string; json: string } | null>;
  /** Up to 8 project files saved or opened lately, newest first. */
  recentProjects(): Promise<string[]>;
  openRecent(path: string): Promise<{ path: string; json: string } | { error: string }>;
  setDirty(dirty: boolean): void;
  /** The window's X was pressed with unsaved changes; answer with quit(). */
  onCloseRequest(fn: () => void): () => void;
  quit(discard: boolean): void;
  saveAudio(data: ArrayBuffer, suggestedName: string): Promise<{ path: string } | null>;
  autosave: {
    write(json: string): Promise<void>;
    read(): Promise<string | null>;
    clear(): Promise<void>;
  };
  version(): Promise<string>;
  ai: {
    status(): Promise<AiKeyStatus>;
    setKey(key: string, provider?: AiProvider): Promise<{ ok: boolean; error?: string }>;
    removeKey(provider?: AiProvider): Promise<{ ok: boolean }>;
    send(req: unknown): Promise<{ ok: true; message: unknown } | { ok: false; error: string }>;
    cancel(): Promise<void>;
    onDelta(fn: (text: string) => void): () => void;
  };
  updates: {
    status(): Promise<UpdateStatus>;
    check(): Promise<UpdateStatus>;
    download(): Promise<UpdateStatus>;
    install(): Promise<UpdateStatus>;
    onStatus(fn: (s: UpdateStatus) => void): () => void;
  };
}

export type AiProvider = 'anthropic' | 'gemini' | 'openai';
export interface AiKeyStatus { hasKey: boolean; keys: Record<AiProvider, boolean>; canEncrypt: boolean }

export type UpdateStatus =
  | { state: 'unsupported' }
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

declare global {
  interface Window { veyra?: VeyraBridge }
}

export const bridge: VeyraBridge | undefined = typeof window !== 'undefined' ? window.veyra : undefined;

/** Browser fallback: download the project as a file. */
export function downloadFile(name: string, data: string | ArrayBuffer, type = 'application/json'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Browser fallback: pick a file and read it as text. */
export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    };
    input.click();
  });
}
