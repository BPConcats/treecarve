// PhotoCraft and VectorCraft (storytold, MIT OR Apache-2.0): their official browser builds, run offline inside the app window.
import { app, View, WebContentsView, Menu, ipcMain, protocol, session, net, dialog } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const release = (name, version, sha256) => ({ version, sha256, url: `https://github.com/storytold/${name}/releases/download/v${version}/${name}-web-${version}.zip` });
export const CRAFT = {
  photocraft: release('photocraft', '0.24.6', '70021a1f6c209a2aed6f408faa65baafe6c84981c2ad9200513ebeefaa9348d8'),
  vectorcraft: release('vectorcraft', '0.25.3', '5b51e4b63f54f1e624beba2a65ed7570eac5d14998849bddfdf9d2ca398e4e24'),
};
const TITLES = { photocraft: 'PhotoCraft', vectorcraft: 'VectorCraft' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };

// Height of each studio's own menu row, which is clipped away, and where each menu sits along it.
const MENUS = {
  photocraft: { bar: 32, at: { File: 52, Edit: 89, Image: 132, Layer: 181, Type: 228, Select: 275, Filter: 323, View: 367, Window: 420, Help: 472 } },
  vectorcraft: { bar: 32, at: { File: 55, Edit: 87, Object: 128, Type: 170, Select: 213, Effect: 258, View: 299, Window: 346, Help: 392 } },
};

// PhotoCraft: [x, y, click] through File, Export, Quick Export as PNG. VectorCraft is asked through its page API.
const SEND = {
  photocraft: [[52, 16, true], [66, 409], [200, 409], [315, 409, true]],
};

// Just enough zip reading for a release archive; the top folder is dropped.
export async function unzip(buf, to) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20);
    const [nameLen, extra, comment] = [28, 30, 32].map((o) => buf.readUInt16LE(at + o));
    const local = buf.readUInt32LE(at + 42), name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extra + comment;
    const rel = name.split('/').slice(1).join('/');
    if (!rel || rel.endsWith('/')) continue;
    const file = path.join(to, rel);
    if (!file.startsWith(to + path.sep)) throw new Error('unsafe path in archive');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(start, start + size);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, method === 8 ? inflateRawSync(data) : data);
  }
}

const folder = (id) => path.join(process.env.TC_CRAFT_DIR || path.join(app.getPath('userData'), 'craft'), id, CRAFT[id].version);
const installed = (id) => fs.access(path.join(folder(id), 'index.html')).then(() => true, () => false);

async function install(id, step) {
  const { url, sha256 } = CRAFT[id];
  step(`Downloading ${TITLES[id]} (about 35 MB, one time)`);
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(buf).digest('hex') !== sha256) throw new Error('the download did not match its checksum');
  step(`Installing ${TITLES[id]}`);
  const tmp = `${folder(id)}.part`;
  await fs.rm(tmp, { recursive: true, force: true });
  await unzip(buf, tmp);
  await fs.rename(tmp, folder(id));
}

export function registerCraft(getWin) {
  const views = new Map();
  const frames = new Map();
  const ready = (view) => view.webContents.executeJavaScript(`new Promise((done, fail) => { const t = Date.now(); (function wait() {
    window.vectorcraft && !document.querySelector('[id$=_loading]') ? setTimeout(done, 800) : Date.now() - t > 90000 ? fail(new Error('the studio did not start')) : setTimeout(wait, 200); })(); })`);
  let shown = null;
  const send = (channel, data) => getWin()?.webContents.send(channel, data);

  function prepare() {
    const ses = session.fromPartition('persist:craft');
    ses.protocol.handle('craft', async (req) => {
      const url = new URL(req.url), root = CRAFT[url.hostname] && folder(url.hostname);
      // PhotoCraft's loader sits in app/ but its helper scripts are at the top level.
      const file = root && path.normalize(path.join(root, decodeURIComponent(url.pathname).replace(/^\/app\/snippets\//, '/snippets/')));
      if (!file || !file.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
      try { return new Response(await fs.readFile(file), { headers: { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' } }); }
      catch { if (process.env.TC_DEBUG) console.log('craft 404', url.pathname); return new Response('Not found', { status: 404 }); }
    });
    // The studios run offline: nothing leaves this computer.
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(craft|blob|data|devtools):/.test(d.url) }));
    // Saving or exporting in a studio downloads a file; catch it and hand it back to TreeCarve.
    ses.on('will-download', (_e, item, contents) => {
      const name = path.basename(item.getFilename()), ext = path.extname(name).slice(1).toLowerCase();
      const temp = path.join(app.getPath('temp'), `tc-craft-${Date.now()}-${name}`);
      item.setSavePath(temp);
      item.once('done', async (_e2, state) => {
        if (state !== 'completed') return;
        const from = [...views].find(([, v]) => v.webContents === contents)?.[0];
        if (['png', 'jpg', 'jpeg', 'bmp', 'webp', 'svg', 'eps', 'dxf'].includes(ext)) send('craft:file', { from, name, bytes: await fs.readFile(temp) });
        else {
          const to = process.env.TC_SAVE_DIR ? path.join(process.env.TC_SAVE_DIR, name) : (await dialog.showSaveDialog(getWin(), { defaultPath: name })).filePath;
          if (to) await fs.copyFile(temp, to);
        }
        await fs.rm(temp, { force: true });
      });
    });
  }

  // file = {name, type, bytes}: handed to the studio the same way a drag and drop would be.
  ipcMain.handle('craft:open', async (_e, id, file) => {
    if (!CRAFT[id]) throw new Error('unknown studio');
    if (!(await installed(id))) await install(id, (t) => send('ai-step', t));
    send('ai-step', '');
    let view = views.get(id);
    if (!view) {
      view = new WebContentsView({ webPreferences: { partition: 'persist:craft', sandbox: true, contextIsolation: true } });
      view.setBackgroundColor('#262626');
      view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      // The frame covers the free space; the studio is shifted up inside it so its menu row is out of sight.
      const frame = new View();
      frame.addChildView(view);
      frame.setVisible(false);
      views.set(id, view);
      frames.set(id, frame);
      getWin().contentView.addChildView(frame);
      place();
      await view.webContents.loadURL(`craft://${id}/index.html`);
    }
    const w = view;
    if (file && id === 'vectorcraft') {
      await ready(w);
      await w.webContents.executeJavaScript(`window.vectorcraft.openFile(${JSON.stringify(file.name)}, Uint8Array.from(atob(${JSON.stringify(Buffer.from(file.bytes).toString('base64'))}), (c) => c.charCodeAt(0)))`);
      return true;
    }
    if (file) {
      const data = Buffer.from(file.bytes).toString('base64');
      await w.webContents.executeJavaScript(`new Promise((done, fail) => {
        const started = Date.now();
        (function wait() {
          const canvas = document.querySelector('canvas');
          if (!canvas || document.querySelector('[id$=_loading]')) return Date.now() - started > 90000 ? fail(new Error('the studio did not start')) : setTimeout(wait, 200);
          setTimeout(() => {
            const dt = new DataTransfer();
            dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(data)}), (c) => c.charCodeAt(0))], ${JSON.stringify(file.name)}, { type: ${JSON.stringify(file.type)} }));
            const box = canvas.getBoundingClientRect();
            for (const kind of ['drop']) canvas.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: box.width / 2, clientY: 14 }));
            done(true);
          }, 500);
        })();
      })`);
    }
    return true;
  });
  // The window draws the tabs; the studio is laid over the space underneath. null hides them all.
  // The request is remembered, because a studio may still be loading when its tab is picked.
  let wanted = { id: null, bounds: null };
  function place() {
    for (const [name, view] of views) {
      const on = name === wanted.id && !!wanted.bounds;
      const frame = frames.get(name);
      if (on) {
        const b = Object.fromEntries(Object.entries(wanted.bounds).map(([k, v]) => [k, Math.round(v)]));
        frame.setBounds(b);
        view.setBounds({ x: 0, y: -MENUS[name].bar, width: b.width, height: b.height + MENUS[name].bar });
      }
      frame.setVisible(on);
      if (on && shown !== name) view.webContents.focus();
      if (on) shown = name;
    }
    if (!wanted.bounds) shown = null;
  }
  ipcMain.handle('craft:show', (_e, id, bounds) => { wanted = { id, bounds }; place(); });

  // The app's menu button: a native menu, so it can open over the studio. Resolves to the chosen id.
  ipcMain.handle('menu:popup', (_e, groups, x, y) => new Promise((done) => {
    let picked = null;
    const item = (i) => (i.type ? i : { label: i.label, submenu: i.submenu?.map(item), click: i.submenu ? undefined : () => (picked = i.id) });
    const menu = Menu.buildFromTemplate(groups.map(item));
    ipcMain.emit('menu:built', menu);
    menu.popup({ window: getWin(), x: Math.round(x), y: Math.round(y), callback: () => setImmediate(async () => {
      if (picked) await getWin().webContents.executeJavaScript(`window.tcMenu(${JSON.stringify(picked)})`, true);
      done(picked);
    }) });
  }));

  // "Send to Design": runs the studio's own PNG export, which the download handler brings back.
  ipcMain.handle('craft:send', async (_e, id) => {
    const view = views.get(id), steps = SEND[id];
    if (view && id === 'vectorcraft') {
      await ready(view);
      // Returns the drawing as SVG, text turned into outlines, one artboard.
      return view.webContents.executeJavaScript(`(async () => {
        const vc = window.vectorcraft;
        vc.captureDownloads(true);
        try {
          await vc.request('app.export', { path: 'vector.svg', useArtboards: true, svg: { outlineText: true } });
          return new TextDecoder().decode(await vc.readFile('vector.svg'));
        } finally { vc.captureDownloads(false); }
      })()`);
    }
    if (!view || !steps) return false;
    view.webContents.focus();
    for (const [x, y, press] of steps) {
      view.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      await new Promise((r) => setTimeout(r, 350));
      for (const type of press ? ['mouseDown', 'mouseUp'] : []) {
        view.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    return true;
  });

  // Opens one of the studio's own menus by clicking where it sits in the hidden row.
  ipcMain.handle('craft:menu', async (_e, id, label) => {
    const view = views.get(id), x = MENUS[id]?.at[label];
    if (!view || !x) return false;
    const at = { x, y: Math.round(MENUS[id].bar / 2) }, wait = () => new Promise((r) => setTimeout(r, 120));
    view.webContents.focus();
    view.webContents.sendInputEvent({ type: 'mouseMove', ...at });
    await wait();
    view.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
    await wait();
    view.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
    return true;
  });
  return prepare;
}
