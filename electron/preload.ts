import { contextBridge, ipcRenderer } from 'electron';

/** The only doorway from the app to the computer: project and audio files, autosave, updates and the AI assistant. */
contextBridge.exposeInMainWorld('veyra', {
  platform: process.platform,
  saveProject: (json: string, path: string | null, saveAs: boolean, suggestedName: string) =>
    ipcRenderer.invoke('project:save', json, path, saveAs, suggestedName),
  openProject: () => ipcRenderer.invoke('project:open'),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  openRecent: (path: string) => ipcRenderer.invoke('project:openRecent', path),
  setDirty: (dirty: boolean) => ipcRenderer.send('project:dirty', dirty),
  onCloseRequest: (fn: () => void) => {
    const h = () => fn();
    ipcRenderer.on('app:closeRequest', h);
    return () => ipcRenderer.removeListener('app:closeRequest', h);
  },
  quit: (discard: boolean) => ipcRenderer.send('app:quit', discard),
  saveAudio: (data: ArrayBuffer, suggestedName: string) => ipcRenderer.invoke('file:saveAudio', data, suggestedName),
  autosave: {
    write: (json: string) => ipcRenderer.invoke('autosave:write', json),
    read: () => ipcRenderer.invoke('autosave:read'),
    clear: () => ipcRenderer.invoke('autosave:clear'),
  },
  version: () => ipcRenderer.invoke('app:version'),
  // The AI assistant. The API key goes in once and never comes back out.
  ai: {
    status: () => ipcRenderer.invoke('ai:status'),
    setKey: (key: string, provider: 'anthropic' | 'gemini' | 'openai' = 'anthropic') => ipcRenderer.invoke('ai:setKey', key, provider),
    removeKey: (provider: 'anthropic' | 'gemini' | 'openai' = 'anthropic') => ipcRenderer.invoke('ai:removeKey', provider),
    send: (req: unknown) => ipcRenderer.invoke('ai:send', req),
    cancel: () => ipcRenderer.invoke('ai:cancel'),
    /** Pieces of the reply's text as they arrive. */
    onDelta: (fn: (text: string) => void) => {
      const h = (_e: unknown, t: string) => fn(t);
      ipcRenderer.on('ai:delta', h);
      return () => ipcRenderer.removeListener('ai:delta', h);
    },
  },
  updates: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: (fn: (s: unknown) => void) => {
      const h = (_e: unknown, s: unknown) => fn(s);
      ipcRenderer.on('update:status', h);
      return () => ipcRenderer.removeListener('update:status', h);
    },
  },
});
