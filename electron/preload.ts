import { contextBridge, ipcRenderer } from 'electron';

/** The only doorway from the app to the computer: project files, nothing else. */
contextBridge.exposeInMainWorld('veyra', {
  platform: process.platform,
  saveProject: (json: string, path: string | null, saveAs: boolean, suggestedName: string) =>
    ipcRenderer.invoke('project:save', json, path, saveAs, suggestedName),
  openProject: () => ipcRenderer.invoke('project:open'),
  setDirty: (dirty: boolean) => ipcRenderer.send('project:dirty', dirty),
});
