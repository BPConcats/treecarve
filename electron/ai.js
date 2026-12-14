// One-time model download (checked against known hashes) and photo analysis.
import { app, ipcMain, net } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { MODELS } from '../src/core/ai.js';

const folder = () => process.env.TC_MODELS_DIR || path.join(app.getPath('userData'), 'models');
const have = () => Object.values(MODELS).every((m) => fs.statSync(path.join(folder(), m.file), { throwIfNoEntry: false })?.size === m.size);

async function download(step) {
  fs.mkdirSync(folder(), { recursive: true });
  const total = Object.values(MODELS).reduce((s, m) => s + m.size, 0);
  let done = 0;
  for (const m of Object.values(MODELS)) {
    const file = path.join(folder(), m.file);
    if (fs.statSync(file, { throwIfNoEntry: false })?.size === m.size) { done += m.size; continue; }
    const res = await net.fetch(m.url);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const hash = createHash('sha256'), out = fs.openSync(file + '.part', 'w');
    let shown = -1;
    try {
      for await (const chunk of res.body) {
        hash.update(chunk);
        fs.writeSync(out, chunk);
        done += chunk.length;
        const pct = Math.floor((done / total) * 100);
        if (pct !== shown) step(`Downloading photo models ${(shown = pct)}%`);
      }
    } finally { fs.closeSync(out); }
    if (hash.digest('hex') !== m.sha256) { fs.rmSync(file + '.part'); throw new Error('The downloaded model did not match its checksum'); }
    fs.renameSync(file + '.part', file);
  }
}

export function registerAi(window) {
  const step = (text) => window()?.webContents.send('ai-step', text);
  let worker = null, queue = Promise.resolve();
  const analyze = (image) => new Promise((resolve, reject) => {
    worker ??= new Worker(new URL('./ai-worker.js', import.meta.url), { workerData: { folder: folder() } });
    const done = () => { worker?.removeAllListeners('message'); worker?.removeAllListeners('error'); };
    worker.on('message', (m) => {
      if (m.step) return step(m.step);
      done();
      m.error ? reject(new Error(m.error)) : resolve(m.result);
    });
    worker.on('error', (e) => { done(); worker = null; reject(e); });
    worker.postMessage(image);
  });
  ipcMain.handle('ai:ready', () => have());
  ipcMain.handle('ai:download', () => download(step));
  ipcMain.handle('ai:analyze', (_e, image) => (queue = queue.catch(() => {}).then(() => analyze(image))));
}
