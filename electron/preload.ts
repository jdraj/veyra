import { contextBridge, ipcRenderer } from 'electron';

/** The only doorway from the app to the computer: project files, nothing else. */
contextBridge.exposeInMainWorld('veyra', {
  platform: process.platform,
  saveProject: (json: string, path: string | null, saveAs: boolean, suggestedName: string) =>
    ipcRenderer.invoke('project:save', json, path, saveAs, suggestedName),
  openProject: () => ipcRenderer.invoke('project:open'),
  setDirty: (dirty: boolean) => ipcRenderer.send('project:dirty', dirty),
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
