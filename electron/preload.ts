import { contextBridge, ipcRenderer } from 'electron';

/** The only doorway from the app to the computer: project and audio files, autosave and updates. */
contextBridge.exposeInMainWorld('veyra', {
  platform: process.platform,
  saveProject: (json: string, path: string | null, saveAs: boolean, suggestedName: string) =>
    ipcRenderer.invoke('project:save', json, path, saveAs, suggestedName),
  openProject: () => ipcRenderer.invoke('project:open'),
  setDirty: (dirty: boolean) => ipcRenderer.send('project:dirty', dirty),
  saveAudio: (data: ArrayBuffer, suggestedName: string) => ipcRenderer.invoke('file:saveAudio', data, suggestedName),
  autosave: {
    write: (json: string) => ipcRenderer.invoke('autosave:write', json),
    read: () => ipcRenderer.invoke('autosave:read'),
    clear: () => ipcRenderer.invoke('autosave:clear'),
  },
  version: () => ipcRenderer.invoke('app:version'),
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
