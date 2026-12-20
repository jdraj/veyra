import { app, BrowserWindow, dialog, ipcMain, net, protocol, session } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
let dirty = false;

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

  win.on('close', (e) => {
    if (!dirty || !win) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Cancel', 'Quit without saving'],
      defaultId: 0,
      cancelId: 0,
      message: 'This project has unsaved changes.',
      detail: 'If you quit now, your latest changes will be lost.',
    });
    if (choice === 0) e.preventDefault();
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
    return { path: p, json: await readFile(p, 'utf8') };
  });

  ipcMain.on('project:dirty', (_e, value: boolean) => {
    dirty = value;
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
