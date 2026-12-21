import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session } from 'electron';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { autoUpdater } from 'electron-updater';
import { registerAi } from './ai';

/**
 * Veyra's desktop shell. It opens the window, serves the app from disk over a
 * private app:// address (so audio files, workers and fetch behave as on the
 * web), grants MIDI and microphone access, and handles project files.
 */

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const DIST = path.join(__dirname, '..', 'dist');

// Audio may start without a click first: this is an instrument, not a web page.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let win: BrowserWindow | null = null;
const autosavePath = () => path.join(app.getPath('userData'), 'autosave.veyra');
const recentPath = () => path.join(app.getPath('userData'), 'recent.json');
const RECENT_MAX = 8;

async function readRecent(): Promise<string[]> {
  try {
    const list = JSON.parse(await readFile(recentPath(), 'utf8'));
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
const writeRecent = (list: string[]) => writeFile(recentPath(), JSON.stringify(list.slice(0, RECENT_MAX)), 'utf8');
async function rememberRecent(file: string): Promise<void> {
  const list = await readRecent();
  await writeRecent([file, ...list.filter((x) => x.toLowerCase() !== file.toLowerCase())]);
}
let dirty = false;
let allowClose = false;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0f0f13',
    title: 'Veyra',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep the audio scheduler running at full speed when Veyra is in the background.
      backgroundThrottling: false,
    },
  });
  // Veyra draws its own menu bar (File, Edit, View, Help) inside the window.
  win.removeMenu();

  // Right-click on text you can type in or have selected (the AI chat): Cut, Copy, Paste, Select all.
  win.webContents.on('context-menu', (_e, params) => {
    const selected = params.selectionText.trim().length > 0;
    if (!params.isEditable && !selected) return;
    const f = params.editFlags;
    Menu.buildFromTemplate([
      ...(params.isEditable ? [{ role: 'cut' as const, enabled: f.canCut }] : []),
      { role: 'copy', enabled: f.canCopy },
      ...(params.isEditable ? [{ role: 'paste' as const, enabled: f.canPaste }] : []),
      { type: 'separator' },
      { role: 'selectAll' },
    ]).popup({ window: win! });
  });

  // With unsaved changes, the app asks in its own window (Save and quit,
  // Don't save, Cancel) and answers through 'app:quit'.
  win.on('close', (e) => {
    if (!dirty || allowClose || !win || win.webContents.isCrashed()) return;
    e.preventDefault();
    win.webContents.send('app:closeRequest');
  });

  if (DEV_URL) void win.loadURL(DEV_URL);
  else void win.loadURL('app://veyra/index.html');
}

app.whenReady().then(() => {
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const allowed = new Set(['midi', 'midiSysex', 'media']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  registerAi();

  ipcMain.handle('project:save', async (_e, json: string, filePath: string | null, saveAs: boolean, suggestedName: string) => {
    let target = filePath;
    if (!target || saveAs) {
      const res = await dialog.showSaveDialog(win!, {
        title: 'Save Veyra project',
        defaultPath: filePath ?? path.join(app.getPath('documents'), suggestedName),
        filters: [{ name: 'Veyra project', extensions: ['veyra'] }],
      });
      if (res.canceled || !res.filePath) return null;
      target = res.filePath;
    }
    await writeFile(target, json, 'utf8');
    await rememberRecent(target);
    return { path: target };
  });

  ipcMain.handle('project:open', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Open Veyra project',
      defaultPath: app.getPath('documents'),
      filters: [{ name: 'Veyra project', extensions: ['veyra'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const p = res.filePaths[0];
    const json = await readFile(p, 'utf8');
    await rememberRecent(p);
    return { path: p, json };
  });

  // File > Open recent. Only paths Veyra itself saved or opened can be reopened this way.
  ipcMain.handle('project:recent', async () => readRecent());
  ipcMain.handle('project:openRecent', async (_e, target: unknown) => {
    const list = await readRecent();
    if (typeof target !== 'string' || !list.includes(target)) return { error: 'That project is not in the recent list.' };
    try {
      const json = await readFile(target, 'utf8');
      await rememberRecent(target);
      return { path: target, json };
    } catch {
      await writeRecent(list.filter((x) => x !== target));
      return { error: 'That project file is no longer there. It may have been moved or deleted.' };
    }
  });

  ipcMain.handle('file:saveAudio', async (_e, data: ArrayBuffer, suggestedName: string) => {
    const res = await dialog.showSaveDialog(win!, {
      title: 'Export audio',
      defaultPath: path.join(app.getPath('music'), suggestedName),
      filters: suggestedName.toLowerCase().endsWith('.mp3')
        ? [{ name: 'MP3 audio', extensions: ['mp3'] }]
        : [{ name: 'WAV audio', extensions: ['wav'] }],
    });
    if (res.canceled || !res.filePath) return null;
    await writeFile(res.filePath, Buffer.from(data));
    return { path: res.filePath };
  });

  ipcMain.handle('autosave:write', async (_e, json: string) => {
    await writeFile(autosavePath(), json, 'utf8');
  });
  ipcMain.handle('autosave:read', async () => {
    try {
      return await readFile(autosavePath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.handle('autosave:clear', async () => {
    await rm(autosavePath(), { force: true });
  });

  ipcMain.on('project:dirty', (_e, value: boolean) => {
    dirty = value;
  });
  ipcMain.on('app:quit', async (_e, discard: boolean) => {
    // You chose to throw the changes away, so don't offer them back next time.
    if (discard) await rm(autosavePath(), { force: true });
    allowClose = true;
    win?.close();
  });

  setupUpdates();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/**
 * Updates: Veyra looks for a newer release on GitHub. Nothing is downloaded or
 * installed until you click; once downloaded, the update installs when you
 * restart (or the next time you quit Veyra).
 */
type UpdateStatus =
  | { state: 'unsupported' }
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

let updateStatus: UpdateStatus = { state: app.isPackaged ? 'idle' : 'unsupported' };

function sendUpdate(s: UpdateStatus): void {
  updateStatus = s;
  win?.webContents.send('update:status', s);
}

/** How often an open Veyra looks for a new version. */
const UPDATE_CHECK_HOURS = 3;

function setupUpdates(): void {
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('update:status', () => updateStatus);
  if (!app.isPackaged) {
    ipcMain.handle('update:check', () => updateStatus);
    ipcMain.handle('update:download', () => updateStatus);
    ipcMain.handle('update:install', () => updateStatus);
    return;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => sendUpdate({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => sendUpdate({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => sendUpdate({ state: 'error', message: err?.message ?? String(err) }));

  ipcMain.handle('update:check', async () => {
    try { await autoUpdater.checkForUpdates(); } catch { /* reported through the error event */ }
    return updateStatus;
  });
  ipcMain.handle('update:download', async () => {
    try { await autoUpdater.downloadUpdate(); } catch { /* reported through the error event */ }
    return updateStatus;
  });
  ipcMain.handle('update:install', () => {
    autoUpdater.quitAndInstall();
    return updateStatus;
  });
  // A quiet check shortly after start, then every few hours while Veyra is open.
  // It only tells you; downloading and restarting are always your choice.
  const quietCheck = () => {
    if (['idle', 'none', 'error'].includes(updateStatus.state)) autoUpdater.checkForUpdates().catch(() => undefined);
  };
  setTimeout(quietCheck, 8000);
  setInterval(quietCheck, UPDATE_CHECK_HOURS * 60 * 60 * 1000);
}
