import { defaultsFor } from '../core/laser.js';
// Project actions: generate toolpaths, save/open, import.
import { app, ui, machine, getEditor, notify, blankProject, profileOf } from './state.svelte.js';
import { recommend } from '../core/job.js';
import { parseEPS } from '../core/eps.js';
import { parseDXF } from '../core/dxf.js';
import { traceBitmap } from '../core/trace.js';
import { TEMPLATES } from '../core/templates.js';
import { tiles, clipPaths } from '../core/tile.js';
import { postProcess } from '../core/gcode.js';
import { getTool } from '../core/tools.js';

export const uid = () => Math.random().toString(36).slice(2, 9);
export const OP_NAMES = {
  rough: '3D rough', finish: '3D finish', profile: 'Cut out / profile', pocket: 'Pocket', engrave: 'Engrave line',
  vcarve: 'V-carve', vclear: 'V-carve flat clearing', drill: 'Drill', laser: 'Laser line', laserImage: 'Laser photo',
  chamfer: 'Chamfer edge', flute: 'Fluting', texture: 'Texture', photoV: 'Photo V-carve', keyhole: 'Keyhole slot', isolation: 'PCB isolation', inlayPocket: 'Inlay pocket', inlayPiece: 'Inlay piece',
};

export const IMAGE_PRESETS = {
  Portrait: { luma: false, cutout: true, invert: false, trim: 0.5, lift: 0.55, detail: 0.55, detailSize: 1, clarity: 0.35, smooth: 1.4, contrast: 1, gamma: 1, cutoff: 0 },
  'Fine detail': { luma: false, cutout: true, invert: false, trim: 0.5, lift: 0.5, detail: 1.4, detailSize: 0.8, clarity: 0.6, smooth: 0.5, contrast: 1.1, gamma: 1, cutoff: 0 },
  'Soft': { luma: false, cutout: true, invert: false, trim: 0.5, lift: 0.75, detail: 0.3, detailSize: 1.5, clarity: 0.2, smooth: 2.5, contrast: 0.9, gamma: 1, cutoff: 0 },
  'Logo or line art': { luma: false, cutout: false, invert: true, trim: 0.5, lift: 0, detail: 0, detailSize: 1, clarity: 0, smooth: 0.5, contrast: 2, gamma: 1, cutoff: 0.2 },
  Lithophane: { luma: true, cutout: false, invert: true, trim: 0.5, lift: 0, detail: 0, detailSize: 1, clarity: 0, smooth: 0.5, contrast: 1, gamma: 1, cutoff: 0 },
  'Flat photo': { luma: false, cutout: false, invert: false, trim: 0.5, lift: 0, detail: 0.6, detailSize: 1, clarity: 0.3, smooth: 1, contrast: 1, gamma: 1, cutoff: 0 },
};

export async function loadImage(src, maxSide = 900, backdrop = '#fff') {
  const img = new Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(2, Math.round(img.width * k)), h = Math.max(2, Math.round(img.height * k));
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  g.fillStyle = backdrop; // see-through areas: white for photos, lowest for heightmaps
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  const rgba = g.getImageData(0, 0, w, h).data;
  const data = new Float32Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
  return { w, h, data, rgb: rgba };
}

export const readFile = (file, as = 'readAsText') =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r[as](file);
  });

export async function importArt(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const ed = getEditor();
  try {
    let error;
    if (ext === 'svg') error = ed.importSVG(await readFile(file));
    else if (ext === 'eps' || ext === 'ai') error = ed.importPaths(parseEPS(await readFile(file)), 25.4 / 72);
    else if (ext === 'dxf') error = ed.importPaths(parseDXF(await readFile(file)), 1);
    else return addImage(file);
    if (error) notify(error, 'error');
    else notify(`Imported ${file.name}`);
  } catch (e) {
    notify(`Could not import ${file.name}: ${e.message}`, 'error');
  }
}

export const HEIGHTMAP_OPTS = { cutout: false, invert: false, lift: 0, detail: 0, detailSize: 1, clarity: 0, smooth: 0, contrast: 1, gamma: 1, cutoff: 0 };

export async function addImage(file, { heightmap = false } = {}) {
  const src = await readFile(file, 'readAsDataURL');
  const { w, h } = await loadImage(src);
  const { stock } = app.project;
  const k = Math.min((stock.w * 0.85) / w, (stock.h * 0.85) / h);
  app.project.components.push({
    id: uid(), kind: 'image', name: file.name, src, depth: Math.min(5, stock.t / 2),
    x: +((stock.w - w * k) / 2).toFixed(1), y: +((stock.h - h * k) / 2).toFixed(1), w: +(w * k).toFixed(1), h: +(h * k).toFixed(1),
    opts: { ...(heightmap ? HEIGHTMAP_OPTS : IMAGE_PRESETS.Portrait) },
    heightmap, style: 'recess', frame: heightmap ? 'photo' : 'square', border: heightmap ? 0 : 3,
  });
  ui.stale = true;
  ui.modal = { image: app.project.components.at(-1).id };
  if (!heightmap) await analyzePhoto(app.project.components.at(-1));
}

// Swap the footprint and keep the image centred and on the stock.
export async function turnSideways(component) {
  const turn = !component.turn, { stock } = app.project;
  let turned;
  if (turn) {
    const img = new Image();
    img.src = component.src;
    await img.decode();
    const k = Math.min(1, 900 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.height * k), height: Math.round(img.width * k) });
    const g = c.getContext('2d');
    g.translate(c.width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(img, 0, 0, c.height, c.width);
    turned = c.toDataURL('image/jpeg', 0.9);
  }
  // Refit to the stock in the new orientation.
  const w = component.h, h = component.w, k = Math.min((stock.w * 0.85) / w, (stock.h * 0.85) / h);
  Object.assign(component, { turn, turned, w: +(w * k).toFixed(1), h: +(h * k).toFixed(1) });
  component.x = +((stock.w - component.w) / 2).toFixed(1);
  component.y = +((stock.h - component.h) / 2).toFixed(1);
  ui.stale = true;
}

// box = [left, top, width, height] as fractions of the current picture; null restores the original.
export async function cropImage(component, box) {
  if (!box && !component.original) return;
  const source = component.original ?? component.src;
  let src = source;
  if (box) {
    const img = new Image();
    img.src = component.src;
    await img.decode();
    const [x, y, w, h] = box;
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(2, Math.round(w * img.width)), height: Math.max(2, Math.round(h * img.height)) });
    c.getContext('2d').drawImage(img, x * img.width, y * img.height, w * img.width, h * img.height, 0, 0, c.width, c.height);
    src = c.toDataURL('image/png');
  }
  const size = await loadImage(src), { stock } = app.project;
  if (component.turn) await turnSideways(component);
  const k = Math.min((stock.w * 0.85) / size.w, (stock.h * 0.85) / size.h);
  Object.assign(component, { src, original: box ? source : undefined, ai: undefined, w: +(size.w * k).toFixed(1), h: +(size.h * k).toFixed(1) });
  component.opts.outline = component.opts.subject = component.opts.strokes = undefined;
  component.x = +((stock.w - component.w) / 2).toFixed(1);
  component.y = +((stock.h - component.h) / 2).toFixed(1);
  ui.stale = true;
  if (!component.heightmap) await analyzePhoto(component);
}

// Take the photo editor's result back into the carving.
export async function saveEditedImage(component, src) {
  const size = await loadImage(src), { stock } = app.project;
  if (component.turn) await turnSideways(component);
  const k = Math.min((stock.w * 0.85) / size.w, (stock.h * 0.85) / size.h);
  Object.assign(component, { src, ai: undefined, original: undefined, w: +(size.w * k).toFixed(1), h: +(size.h * k).toFixed(1) });
  component.opts.outline = component.opts.subject = component.opts.strokes = undefined;
  component.x = +((stock.w - component.w) / 2).toFixed(1);
  component.y = +((stock.h - component.h) / 2).toFixed(1);
  ui.stale = true;
  if (!component.heightmap) await analyzePhoto(component);
}

// PhotoCraft and VectorCraft are modes of the Design tab; what they export comes back into the project,
// and `dest` says which tab to show it in.
const LASER_NAMES = { line: 'Line (cut or score)', photo: 'Photo' };
let dest = 'design';

function arrive(kind, imageId) {
  const tab = dest;
  dest = 'design';
  ui.tab = tab;
  ui.stale = true;
  if (tab === 'laser') {
    const job = (app.project.laser ??= { layers: [], air: false, start: 'zero' });
    if (imageId) job.photoId = imageId;
    if (!job.layers.some((l) => l.kind === kind || (kind === 'line' && l.kind === 'fill'))) {
      job.layers.push({ id: crypto.randomUUID(), name: LASER_NAMES[kind], ...defaultsFor(kind), itemIds: null });
    }
  }
}

function placeDrawing(svg) {
  const error = getEditor().importSVG(svg, 'vector');
  if (error) { dest = 'design'; return notify(error, 'error'); }
  const tab = dest;
  arrive('line');
  notify(tab === 'carve' ? 'Vector art is in. Add an operation or use Recommend bits and passes.' : 'Vector art is in.');
}

export async function pull(source, to) {
  dest = to;
  try {
    // An editor only exports while it is on screen, so switch to it for a moment.
    const studio = source === 'vector' ? 'vectorcraft' : 'photocraft';
    if (ui.tab !== studio) {
      ui.tab = studio;
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (source === 'vector') {
      const svg = await window.tc.craft.send('vectorcraft');
      if (svg) placeDrawing(svg);
    } else await window.tc.craft.send('photocraft');
  } catch (e) {
    dest = 'design';
    notify(`Could not get that from ${source === 'vector' ? 'Vector' : 'Photo'}: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error');
  }
}
let editing = null;
export async function openStudio(id, component = null) {
  ui.tab = id;
  try {
    let file = null;
    if (component) {
      const blob = await (await fetch(component.src)).blob();
      const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1]?.split('+')[0] || 'png';
      file = { name: `${component.name.replace(/\.\w+$/, '')}.${ext}`, type: blob.type, bytes: new Uint8Array(await blob.arrayBuffer()) };
    }
    if (id === 'photocraft') editing = component?.id ?? null;
    await window.tc.craft.open(id, file);
  } catch (e) {
    ui.busy = '';
    notify(`Could not open the studio: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error');
  }
}
export async function receiveFromStudio({ from, name, bytes }) {
  const ext = name.split('.').pop().toLowerCase();
  const type = { svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', bmp: 'image/bmp' }[ext] ?? '';
  const file = new File([bytes], name, { type });
  const base = (n) => n.replace(/\.\w+$/, '');
  const target = from === 'photocraft' && (app.project.components.find((c) => c.src && base(c.name) === base(name)) ?? app.project.components.find((c) => c.id === editing));
  if (from === 'vectorcraft' && ext === 'svg') return placeDrawing(await readFile(file));
  if (target && type.startsWith('image/') && ext !== 'svg') {
    await saveEditedImage(target, await readFile(file, 'readAsDataURL'));
    arrive('photo', target.id);
    return notify(`Updated ${target.name} from Photo`);
  }
  const before = app.project.components.length;
  await importArt(file);
  const added = app.project.components.length > before ? app.project.components.at(-1) : null;
  arrive(added ? 'photo' : 'line', added?.id);
}

// A black canvas to sculpt by hand: paint or dodge to raise, burn to lower.
export async function newHeightmap() {
  const c = Object.assign(document.createElement('canvas'), { width: 900, height: 600 }), g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 900, 600);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  await addImage(new File([blob], 'My heightmap.png', { type: 'image/png' }), { heightmap: true });
  ui.modal = { edit: app.project.components.at(-1).id };
}

export async function traceImage(component) {
  const img = await loadImage(component.src);
  const loops = traceBitmap(img, 0.5, 20).map((l) => l.map(([x, y]) => [x / img.w, y / img.h]));
  if (!loops.length) return notify('Nothing dark enough to trace.', 'error');
  getEditor().addPolylines(loops, { x: component.x, y: app.project.stock.h - component.y - component.h, w: component.w, h: component.h });
  notify(`Traced ${loops.length} outlines`);
}

// Run the photo models on a component. Downloads them the first time, only when asked to.
export async function analyzePhoto(component, { download = false } = {}) {
  const ai = window.tc.ai;
  try {
    if (!(await ai.ready())) {
      if (!download) return;
      ui.busy = 'Downloading photo models';
      await ai.download();
    }
    ui.busy = 'Reading the photo';
    const img = await loadImage(component.src);
    const { w, h, depth, mask } = await ai.analyze({ w: img.w, h: img.h, rgba: img.rgb, box: $state.snapshot(component.opts.subject) });
    // The project may hold a new proxy by now, so write through the live list.
    const live = app.project.components.find((c) => c.id === component.id);
    if (live) live.ai = { w, h, depth, mask }; // typed arrays are not deeply proxied
    ui.stale = true;
  } catch (e) {
    notify(`Photo models failed: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}. The basic cut-out is still in use.`, 'error');
  } finally {
    ui.busy = '';
  }
}

export function addOperation(type, extra = {}) {
  const ids = getEditor().info().ids;
  const defaults = { rough: 'flat-3175', finish: 'ball-3175', profile: 'flat-3175', pocket: 'flat-3175', engrave: 'v-30', vcarve: 'v-60', vclear: 'flat-2', drill: 'drill-3', laser: 'laser', laserImage: 'laser', chamfer: 'v-90', flute: 'ball-3175', texture: 'ball-3175', photoV: 'v-60', keyhole: 'keyhole', isolation: 'v-30', inlayPocket: 'flat-1', inlayPiece: 'flat-1' };
  const params = { rough: {}, finish: {}, profile: { depth: app.project.stock.t, side: 'outside', tabs: 4 }, pocket: { depth: 3 }, engrave: { depth: 0.5 }, vcarve: { depth: 3 }, vclear: { depth: 3 }, drill: { depth: 5 }, laser: { power: 0.6 }, laserImage: { power: 0.6 }, chamfer: { width: 1 }, flute: { depth: 2 }, texture: { depth: 0.8 }, photoV: { depth: 2, spacing: 0.8 }, keyhole: { depth: 7 }, isolation: { depth: 0.1, passes: 2 }, inlayPocket: { depth: 2.5 }, inlayPiece: { depth: 3, tabs: 3, clearance: 0.08 } };
  app.project.operations.push({ id: uid(), type, name: OP_NAMES[type], tool: defaults[type], enabled: true, params: params[type], itemIds: ids.length ? [...ids] : null, ...extra });
  ui.stale = true;
}

export function autoPlan() {
  const ed = getEditor();
  const ids = ed.info().ids;
  const info = ed.shapeInfo(ids);
  const { ops, notes } = recommend($state.snapshot(app.project), info);
  if (!ops.length) return notify('Add an image, a 3D model or some shapes first.', 'error');
  app.project.operations = ops.map((o) => ({ id: uid(), enabled: true, itemIds: ids.length ? [...ids] : null, ...o }));
  ui.notes = notes;
  ui.stale = true;
}

let running = null;
export function generate() {
  running?.terminate();
  const ed = getEditor();
  const snap = $state.snapshot(app.project);
  snap.profile = profileOf();
  snap.sMax = machine.settings['30'] ?? 1000;
  snap.operations = snap.operations.map((o) => ({ ...o, shapes: ed.shapes(o.itemIds) }));
  return Promise.all(snap.components.map(async (c, i) => {
    const live = app.project.components[i];
    if (c.kind === 'image') {
      c.img = await loadImage(c.src, 900, c.heightmap ? '#000' : '#fff');
      if (live.ai) c.opts.ai = $state.snapshot(live.ai);
      delete c.ai;
    } else c.tris = live.tris;
  })).then(() => new Promise((resolve) => {
    const worker = (running = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
    ui.busy = 'Starting';
    const end = (v) => { ui.busy = ''; worker.terminate(); resolve(v); };
    worker.onmessage = ({ data }) => {
      if (data.step) ui.busy = data.step;
      else if (data.error) { notify(data.error, 'error'); end(null); }
      else {
        ui.result = data.result;
        ui.stale = false;
        end(data.result);
      }
    };
    worker.onerror = (e) => { notify(`Toolpath engine failed: ${e.message}`, 'error'); end(null); };
    worker.postMessage(snap);
  }));
}

const b64 = (arr) => { const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => new Float32Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);

export async function saveProject() {
  const p = $state.snapshot(app.project);
  p.artwork = getEditor().serialise();
  p.components = app.project.components.map((c) => {
    const { tris, ai, ...rest } = $state.snapshot(c);
    return { ...rest, tris: c.tris ? b64(c.tris) : undefined, ai: c.ai ? { w: c.ai.w, h: c.ai.h, depth: b64(c.ai.depth), mask: b64(c.ai.mask) } : undefined };
  });
  const file = await window.tc.save(`${p.name}.tcarve`, JSON.stringify(p));
  if (file) notify('Project saved');
}

export async function openProject(file) {
  try {
    const p = JSON.parse(await readFile(file));
    if (!p.stock || !Array.isArray(p.operations)) throw new Error('not a TreeCarve project');
    p.components = p.components.map((c) => ({ ...c, tris: c.tris ? unb64(c.tris) : undefined, ai: c.ai ? { ...c.ai, depth: unb64(c.ai.depth), mask: unb64(c.ai.mask) } : undefined }));
    app.project = { ...blankProject(), ...p };
    getEditor().load(p.artwork);
    ui.result = null;
  } catch (e) {
    notify(`Could not open: ${e.message}`, 'error');
  }
}

export function newProject() {
  if (!confirm('Start a new project? Unsaved work is lost.')) return;
  app.project = blankProject();
  getEditor().load(null);
  ui.result = null;
}

export function useTemplate(id) {
  const t = TEMPLATES[id], ed = getEditor();
  if ((ed.info().shapes || app.project.components.length) && !confirm('Replace the current design with this example?')) return;
  app.project = { ...blankProject(), name: t.name, stock: { ...t.stock }, material: t.material ?? app.project.material, speed: app.project.speed };
  ed.load(null);
  ed.stock = { w: t.stock.w, h: t.stock.h };
  app.project.operations = t.ops().map(({ shapes, params, type, name, tool }) => {
    const { on = true, ...rest } = params;
    return { id: uid(), enabled: on, type, name, tool, params: rest, itemIds: ed.addShapes(shapes) };
  });
  app.project.artwork = ed.serialise();
  ui.result = null;
  ui.stale = true;
}

// Too big for the bed: one file per tile, each zeroed at its own front-left corner.
async function exportTiles() {
  const bed = profileOf(), list = tiles(app.project.stock, bed.x, bed.y), r = ui.result;
  for (const t of list) {
    const ops = r.ops.map((o) => ({ ...o, tool: getTool(o.toolId), paths: clipPaths(o.paths, t.x0, t.y0, t.x1, t.y1) }));
    const lines = postProcess(ops, { safeZ: app.project.safeZ ?? 5, sMax: machine.settings['30'] ?? 1000, maxRpm: bed.maxRpm, origin: [t.x0, t.y0] });
    const note = `(Tile column ${t.col} row ${t.row}: slide the stock so the point ${t.x0.toFixed(1)}, ${t.y0.toFixed(1)} mm from its front-left corner is at X0 Y0)`;
    if (!(await window.tc.save(`${app.project.name}-tile${t.col}-${t.row}.nc`, [note, ...lines].join('\n') + '\n'))) return;
  }
  notify(`Saved ${list.length} tile files. The first lines of each say where to put the stock.`);
}

export async function exportGcode() {
  const bed = profileOf(), { stock } = app.project;
  if (ui.result && !ui.stale && (ui.result.stats.max[0] - ui.result.stats.min[0] > bed.x || ui.result.stats.max[1] - ui.result.stats.min[1] > bed.y) && app.project.origin !== 'center') return exportTiles();
  const r = ui.stale || !ui.result ? await generate() : ui.result;
  if (!r) return;
  const file = await window.tc.save(`${app.project.name}.nc`, r.gcode.join('\n') + '\n');
  if (file) notify('G-code saved');
}
