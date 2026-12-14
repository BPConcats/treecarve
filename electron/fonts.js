// Font library kept in the user's data folder, plus a Dafont browser window that installs downloads.
import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

const MAX = 40 * 1024 * 1024;
const FONT = /\.(ttf|otf|woff)$/i;
const dir = () => path.join(app.getPath('userData'), 'fonts');
const safe = (name) => path.basename(String(name).replaceAll('\\', '/')).replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(-90);
const title = (file) => file.replace(FONT, '').replace(/[_-]+/g, ' ');

export async function installFont(name, bytes) {
  if (bytes.length > MAX) throw new Error('That file is too large to be a font.');
  await fs.mkdir(dir(), { recursive: true });
  let files = [[name, bytes]], notes = '';
  if (/\.zip$/i.test(name)) {
    const entries = Object.entries(unzipSync(new Uint8Array(bytes), {
      filter: (f) => f.originalSize < MAX && (FONT.test(f.name) || /\.(txt|pdf)$/i.test(f.name)) && !f.name.startsWith('__MACOSX'),
    }));
    notes = entries.filter(([n]) => /\.txt$/i.test(n)).map(([, b]) => strFromU8(b, true)).join('\n').slice(0, 4000);
    files = entries.filter(([n]) => FONT.test(n));
  }
  const added = [];
  for (const [n, b] of files) {
    const file = safe(n);
    if (!FONT.test(file)) continue;
    await fs.writeFile(path.join(dir(), file), b);
    if (notes) await fs.writeFile(path.join(dir(), file + '.license.txt'), notes);
    added.push({ file, name: title(file), notes });
  }
  if (!added.length) throw new Error('No TTF, OTF or WOFF font found in that file.');
  return added;
}

export function registerFonts(getWindow) {
  const tell = (data) => getWindow()?.webContents.send('fonts', data);
  ipcMain.handle('fonts:list', async () => {
    const all = await fs.readdir(dir()).catch(() => []);
    return Promise.all(all.filter((f) => FONT.test(f)).sort().map(async (file) => ({
      file, name: title(file), notes: await fs.readFile(path.join(dir(), file + '.license.txt'), 'utf8').catch(() => ''),
    })));
  });
  ipcMain.handle('fonts:read', (_e, file) => fs.readFile(path.join(dir(), safe(file))));
  ipcMain.handle('fonts:add', (_e, name, bytes) => installFont(name, Buffer.from(bytes)));
  ipcMain.handle('fonts:remove', async (_e, file) => {
    for (const f of [safe(file), safe(file) + '.license.txt']) await fs.rm(path.join(dir(), f), { force: true });
  });

  let browser = null;
  ipcMain.handle('fonts:dafont', () => {
    if (browser) return browser.focus();
    const start = process.env.TC_DAFONT_URL || 'https://www.dafont.com/';
    const home = new URL(start);
    const allowed = (url) => {
      const u = new URL(url);
      return u.origin === home.origin || (u.protocol === 'https:' && /(^|\.)dafont\.com$/.test(u.hostname));
    };
    browser = new BrowserWindow({
      width: 1150, height: 850, parent: getWindow(), title: 'Dafont: press Download on a font to add it',
      // A separate, locked-down session: this window shows a third-party website.
      webPreferences: { partition: 'dafont', sandbox: true, contextIsolation: true },
    });
    const ses = browser.webContents.session;
    ses.setPermissionRequestHandler((_w, _p, done) => done(false));
    ses.removeAllListeners('will-download');
    ses.on('will-download', (event, item) => {
      const name = safe(item.getFilename());
      if (!allowed(item.getURL()) || !/\.(zip|ttf|otf)$/i.test(name) || item.getTotalBytes() > MAX) return event.preventDefault();
      const tmp = path.join(app.getPath('temp'), `treecarve-${Date.now()}-${name}`);
      item.setSavePath(tmp);
      item.once('done', async (_e2, state) => {
        try {
          if (state !== 'completed') throw new Error('Download did not finish.');
          tell({ added: await installFont(name, await fs.readFile(tmp)) });
        } catch (e) {
          tell({ error: e.message });
        } finally {
          await fs.rm(tmp, { force: true });
        }
      });
    });
    browser.webContents.on('will-navigate', (e) => { if (!allowed(e.url)) e.preventDefault(); });
    browser.webContents.on('will-redirect', (e) => { if (!allowed(e.url)) e.preventDefault(); });
    browser.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    browser.on('closed', () => (browser = null));
    browser.loadURL(start).catch(() => tell({ error: 'Could not open Dafont. Check your internet connection.' }));
  });
}
