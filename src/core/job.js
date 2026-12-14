// Project -> toolpaths -> G-code -> material-removal preview.
import { getTool, feedsFor, toolProfile, machineProfile, limitFeeds, MATERIALS } from './tools.js';
import { composeHeightmap, Heightmap, processImage, turnImage } from './heightmap.js';
import * as cam from './cam.js';
import { postProcess, analyze } from './gcode.js';

export const RELIEF_OPS = ['rough', 'finish'];

export function generate(project, progress = () => {}) {
  const { stock, material, components = [], operations = [], customTools = [] } = project;
  const machine = project.profile ?? machineProfile(project.machine);
  const warnings = [];
  const active = operations.filter((o) => o.enabled !== false);
  const tools = active.map((o) => getTool(o.tool, customTools));
  const finest = Math.min(...tools.filter((t) => t && t.type !== 'laser').map((t) => (t.type === 'taper' ? t.tip : t.type === 'v' ? 1 : t.dia)), 2);
  const res = Math.max(finest / 4, Math.sqrt((stock.w * stock.h) / 1.2e6), 0.1);

  let target = null;
  if (active.some((o) => RELIEF_OPS.includes(o.type))) {
    progress('Building relief surface');
    if (!components.length) warnings.push('Relief passes need an image or 3D model.');
    target = composeHeightmap(stock, components, res);
  }

  const ops = [];
  active.forEach((op, n) => {
    const tool = tools[n];
    if (!tool) return warnings.push(`${op.name}: unknown bit`);
    progress(`Toolpath: ${op.name}`);
    const auto = feedsFor(tool, material, machine.rigidity);
    const p = limitFeeds({ ...auto, ...op.params }, machine, project.speed ?? 1);
    if (project.rpm) p.rpm = project.rpm;
    p.depth = Math.min(p.depth ?? 1, stock.t + 0.5);
    const shapes = op.shapes ?? [];
    let paths = [];
    if (op.type === 'rough') paths = cam.roughing(target, tool, p);
    else if (op.type === 'finish') {
      // Without a roughing pass before it, work down in layers so the bit never takes a deep bite.
      const roughed = active.slice(0, n).some((q) => q.type === 'rough');
      paths = [...(roughed ? [] : cam.roughing(target, tool, { ...p, leave: 0.2 })), ...cam.finishing(target, tool, p)];
    }
    else if (op.type === 'profile') paths = cam.profile(shapes, tool, p);
    else if (op.type === 'pocket') paths = cam.pocket(shapes, tool, p);
    else if (op.type === 'engrave') paths = cam.engrave(shapes, tool, p);
    else if (op.type === 'vcarve') paths = cam.layered(cam.vcarve(shapes, tool, p), p.doc);
    else if (op.type === 'vclear') paths = cam.vcarveClear(shapes, getTool(p.vTool ?? 'v-60', customTools), tool, p);
    else if (op.type === 'drill') paths = cam.drill(shapes, tool, p);
    else if (['chamfer', 'flute', 'texture', 'keyhole', 'isolation', 'inlayPocket', 'inlayPiece'].includes(op.type)) paths = cam[op.type](shapes, tool, p);
    else if (op.type === 'photoV') {
      const c = components.find((q) => q.kind === 'image');
      if (c) {
        const shade = processImage(c.img, { ...c.opts, luma: true, lift: 0, detail: 0, clarity: 0 });
        // Brightness sets the groove width; a removed background stays uncut.
        const lit = processImage(c.img, { ...c.opts, luma: true, lift: 0, detail: 0, clarity: 0, mask: null, cutout: false, invert: false });
        if (shade.mask) for (let i = 0; i < lit.data.length; i++) if (!shade.mask[i]) lit.data[i] = 1;
        paths = cam.photoVcarve(c, c.turn ? turnImage(lit) : lit, tool, p);
      }
    }
    else if (op.type === 'laser') paths = cam.laserLines(shapes);
    else if (op.type === 'laserImage') {
      const c = components.find((q) => q.kind === 'image');
      if (c) paths = cam.laserRaster(c, c.turn ? turnImage(processImage(c.img, c.opts)) : processImage(c.img, c.opts), p);
    }
    if ((op.type === 'vcarve' || op.type === 'photoV') && tool.type !== 'v') warnings.push(`${op.name}: needs a V-bit. Pick the 60° or 90° V-bit for this pass.`);
    else if (!paths.length) warnings.push(`${op.name}: nothing to cut. Check the selected shapes and that the bit fits inside them.`);
    ops.push({ name: op.name, type: op.type, tool, feeds: p, paths, power: p.power });
  });

  progress('Writing G-code');
  const origin = project.origin === 'center' ? [stock.w / 2, stock.h / 2] : [0, 0];
  const gcode = postProcess(ops, {
    safeZ: project.safeZ ?? 5, changeZ: Math.min(project.changeZ ?? 25, machine.z - 5),
    sMax: project.sMax ?? 1000, maxRpm: machine.maxRpm, origin,
  });
  const stats = analyze(gcode);
  const size = [stats.max[0] - stats.min[0], stats.max[1] - stats.min[1]];
  if (size[0] > machine.x || size[1] > machine.y) warnings.push(`Job is ${size[0].toFixed(0)} × ${size[1].toFixed(0)} mm but the machine travels ${machine.x} × ${machine.y} mm. Export G-code to get it split into tiles.`);
  if (stats.min[2] < -stock.t - 0.01) warnings.push('Toolpath goes below the stock: put a spoilboard underneath.');

  for (const o of ops) {
    const reach = o.tool.dia <= 1 ? 5 : o.tool.dia <= 2 ? 8 : 12;
    const deepest = Math.min(0, ...o.paths.map((q) => q.pts.reduce((m, p) => Math.min(m, p[2]), 0)));
    if (o.tool.type !== 'laser' && -deepest > reach) warnings.push(`${o.name}: cuts ${(-deepest).toFixed(1)} mm deep, but this bit usually reaches about ${reach} mm. Use a long-reach bit or carve shallower.`);
  }
  progress('Simulating cut');
  // V-bit lines are far thinner than the bit, so their preview needs a much finer grid than the toolpaths.
  const fine = ops.some((o) => o.tool.type === 'v') ? 0.08 : res;
  const sim = simulate(stock, ops, Math.max(fine, Math.sqrt((stock.w * stock.h) / 1.5e6)));
  return {
    gcode, stats, warnings, origin,
    ops: ops.map((o) => ({ power: o.power, name: o.name, type: o.type, color: o.tool.color, toolName: o.tool.name, toolId: o.tool.id, feeds: o.feeds, paths: o.paths })),
    sim, touch: findTouchPoint(sim.hm), materialName: MATERIALS[material]?.name,
  };
}

// Stamp each bit along its path. owner[] records which operation cut each cell last.
export function simulate(stock, ops, res) {
  const hm = new Heightmap(stock.w, stock.h, res);
  const owner = new Int8Array(hm.z.length).fill(-1);
  ops.forEach((op, n) => {
    if (op.tool.type === 'laser') {
      for (const path of op.paths)
        for (let s = 1; s < path.pts.length; s++) line(path.pts[s - 1], path.pts[s], (x, y) => {
          const i = Math.round(x / res), j = Math.round(y / res);
          if (i >= 0 && j >= 0 && i < hm.nx && j < hm.ny && (path.pts[s][3] ?? 1) > 0.3) owner[j * hm.nx + i] = n;
        });
      return;
    }
    const k = Math.ceil(op.tool.dia / 2 / res);
    const stamp = [];
    for (let dj = -k; dj <= k; dj++)
      for (let di = -k; di <= k; di++) {
        const f = toolProfile(op.tool, Math.max(0, Math.hypot(di, dj) * res - res * 0.35));
        if (Number.isFinite(f)) stamp.push([di, dj, f]);
      }
    const cut = (x, y, z) => {
      const i = Math.round(x / res), j = Math.round(y / res);
      for (const [di, dj, f] of stamp) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= hm.nx || b >= hm.ny) continue;
        const q = b * hm.nx + a, v = z + f;
        if (v < hm.z[q] - 1e-4) { hm.z[q] = v; owner[q] = n; }
      }
    };
    for (const path of op.paths) {
      if (path.pts.length === 1) cut(...path.pts[0]);
      for (let s = 1; s < path.pts.length; s++) line(path.pts[s - 1], path.pts[s], cut);
    }
  });
  function line(a, b, fn) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (res * 1.5)));
    for (let t = 0; t <= n; t++) fn(a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n, a[2] + ((b[2] - a[2]) * t) / n);
  }
  return { hm: { nx: hm.nx, ny: hm.ny, res, width: hm.width, height: hm.height, z: hm.z }, owner };
}

// An uncut patch where a new bit can be touched off after a tool change.
export function findTouchPoint(hm, clear = 6) {
  const r = Math.ceil(clear / hm.res);
  const free = (i, j) => {
    for (let b = j - r; b <= j + r; b += 2) for (let a = i - r; a <= i + r; a += 2) {
      if (a < 0 || b < 0 || a >= hm.nx || b >= hm.ny || hm.z[b * hm.nx + a] < -0.001) return false;
    }
    return true;
  };
  const step = Math.max(1, Math.round(3 / hm.res));
  let best = null;
  for (let j = r; j < hm.ny - r; j += step)
    for (let i = r; i < hm.nx - r; i += step) {
      const d = i + j;
      if ((!best || d < best.d) && free(i, j)) best = { d, x: +(i * hm.res).toFixed(1), y: +(j * hm.res).toFixed(1) };
    }
  return best && { x: best.x, y: best.y };
}

// Beginner advice: pick bits and passes from what is in the project.
export function recommend(project, shapeInfo = null) {
  const { components = [], stock } = project;
  const ops = [], notes = [];
  if (components.length) {
    const portrait = components.some((c) => c.kind === 'image' && !c.heightmap);
    ops.push({ type: 'rough', name: 'Rough out', tool: 'flat-3175', params: {} });
    ops.push({ type: 'finish', name: 'Finish detail', tool: portrait ? 'taper-05' : 'ball-3175', params: {} });
    notes.push('Rough with the 1/8" flat end mill to remove bulk fast.');
    notes.push(portrait ? 'Finish with a 0.5 mm tapered ball nose: it keeps eyes and hair and is far stronger than a straight 1 mm bit.'
      : 'Finish with the 1/8" ball nose for a smooth surface.');
  }
  if (shapeInfo?.closed) {
    const { minWidth, isText, size } = shapeInfo;
    if (isText || minWidth < 3.4) {
      ops.push({ type: 'vcarve', name: 'V-carve', tool: minWidth > 4 ? 'v-90' : 'v-60', params: { depth: 3 } });
      notes.push('Thin shapes and lettering look best V-carved: the V-bit makes sharp corners a round bit cannot.');
    } else {
      ops.push({ type: 'pocket', name: 'Pocket', tool: minWidth > 8 ? 'flat-3175' : 'flat-2', params: { depth: 2 } });
      ops.push({ type: 'profile', name: 'Cut out', tool: 'flat-3175', params: { depth: stock.t, side: 'outside', tabs: 4 } });
      notes.push('Wide shapes are pocketed with a flat end mill; the cut-out keeps 4 tabs so the part cannot fly loose.');
    }
  } else if (shapeInfo) {
    ops.push({ type: 'engrave', name: 'Engrave lines', tool: 'v-30', params: { depth: 0.5 } });
    notes.push('Open lines are engraved with a 30° engraving bit.');
  }
  return { ops, notes };
}
