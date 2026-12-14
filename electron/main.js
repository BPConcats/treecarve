import { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Grbl } from '../src/core/grbl.js';
import { createSimulator } from '../src/core/simgrbl.js';
import { registerFonts } from './fonts.js';
import { registerAi } from './ai.js';
import { registerCraft } from './craft.js';

// Tests point this at a scratch folder so they never touch real settings.
if (process.env.TC_USER_DATA) app.setPath('userData', process.env.TC_USER_DATA);

const dir = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(dir, '..', 'dist');
let win, grbl;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: 'craft', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
const emit = (type, data) => win && !win.isDestroyed() && win.webContents.send('grbl', type, data);

async function serialTransport(portPath, baudRate) {
  const { SerialPort } = await import('serialport');
  const port = new SerialPort({ path: portPath, baudRate, autoOpen: false });
  await new Promise((res, rej) => port.open((e) => (e ? rej(e) : res())));
  port.on('close', () => { emit('job', { state: 'stopped' }); emit('disconnected', {}); grbl = null; });
  port.on('error', (e) => emit('problem', { text: e.message }));
  return {
    onData: (fn) => port.on('data', (b) => fn(b.toString('latin1'))),
    // Real-time commands above 0x7F must go out as single bytes.
    write: (s) => port.isOpen && port.write(Buffer.from(s, 'latin1')),
    close: () => port.isOpen && port.close(),
  };
}

const METHODS = ['send', 'realtime', 'start', 'pause', 'resume', 'stop', 'jog', 'zero', 'probe'];

ipcMain.handle('ports', async () => {
  try {
    const { SerialPort } = await import('serialport');
    return (await SerialPort.list()).map((p) => ({ path: p.path, label: [p.path, p.manufacturer].filter(Boolean).join('  ') }));
  } catch { return []; }
});
ipcMain.handle('connect', async (_e, portPath, baud) => {
  grbl?.dispose();
  const transport = portPath === 'simulator' ? createSimulator({ speed: Number(process.env.TC_SIM_SPEED) || 20 }) : await serialTransport(portPath, baud);
  grbl = new Grbl(transport, emit);
  return true;
});
ipcMain.handle('disconnect', () => { grbl?.dispose(); grbl = null; });
ipcMain.handle('grbl', (_e, method, args) => {
  if (!grbl || !METHODS.includes(method)) throw new Error('Not connected');
  return grbl[method](...args);
});
ipcMain.handle('save', async (_e, name, text) => {
  if (process.env.TC_SAVE_DIR) {
    const file = path.join(process.env.TC_SAVE_DIR, path.basename(name));
    await fs.writeFile(file, text);
    return file;
  }
  const r = await dialog.showSaveDialog(win, { defaultPath: name });
  if (r.canceled) return null;
  await fs.writeFile(r.filePath, text);
  return r.filePath;
});

registerFonts(() => (win && !win.isDestroyed() ? win : null));
registerAi(() => (win && !win.isDestroyed() ? win : null));
const prepareCraft = registerCraft(() => (win && !win.isDestroyed() ? win : null));

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const file = path.normalize(path.join(dist, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(dist + path.sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  prepareCraft();
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1100, minHeight: 700, backgroundColor: '#1b1c1e', title: 'TreeCarve',
    webPreferences: { preload: path.join(dir, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https:')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadURL('app://local/index.html');
});

app.on('window-all-closed', async () => {
  if (grbl?.job) await grbl.stop();
  grbl?.dispose();
  app.quit();
});
