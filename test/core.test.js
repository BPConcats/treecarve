import { TEMPLATES } from '../src/core/templates.js';
import { clipPaths, tiles } from '../src/core/tile.js';
import { generate as run } from '../src/core/job.js';
import * as R from '../src/core/raster.js';
import { machineProfile, limitFeeds } from '../src/core/tools.js';
import { layered } from '../src/core/cam.js';
import { turnImage, frameOf, editMask } from '../src/core/heightmap.js';
import { dropFarPixels } from '../src/core/ai.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTool, toolProfile } from '../src/core/tools.js';
import { composeHeightmap, processImage, transformMesh } from '../src/core/heightmap.js';
import * as cam from '../src/core/cam.js';
import { postProcess, analyze, resumeFrom, applyLeveling, frameJob } from '../src/core/gcode.js';
import { Grbl } from '../src/core/grbl.js';
import { createSimulator } from '../src/core/simgrbl.js';
import { generate } from '../src/core/job.js';

const square = (x, y, s) => ({ closed: true, pts: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]] });
const flat = getTool('flat-3175');
const stock = { w: 60, h: 60, t: 12 };
const sphere = (() => {
  const t = [], n = 24;
  const p = (a, b) => [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)];
  for (let i = 0; i < n; i++) for (let j = 0; j < n * 2; j++) {
    const a = (i / n) * Math.PI, c = ((i + 1) / n) * Math.PI, b = (j / n) * Math.PI, d = ((j + 1) / n) * Math.PI;
    t.push(...p(a, b), ...p(c, b), ...p(c, d), ...p(a, b), ...p(c, d), ...p(a, d));
  }
  return new Float32Array(t);
})();
const wait = (fn, ms = 8000) => new Promise((res, rej) => {
  const t0 = Date.now();
  const i = setInterval(() => { if (fn()) { clearInterval(i); res(); } else if (Date.now() - t0 > ms) { clearInterval(i); rej(new Error('timeout')); } }, 5);
});

test('image relief: bright is high, inverse flips it', () => {
  const img = { w: 2, h: 1, data: new Float32Array([0, 1]) };
  const mk = (invert) => composeHeightmap(stock, [{ kind: 'image', x: 0, y: 0, w: 60, h: 60, depth: 4, img, opts: { invert } }], 1);
  assert.ok(Math.abs(mk(false).at(0, 30) + 4) < 0.1 && Math.abs(mk(false).at(60, 30)) < 0.1);
  assert.ok(Math.abs(mk(true).at(0, 30)) < 0.1 && Math.abs(mk(true).at(60, 30) + 4) < 0.1);
  assert.equal(processImage(img, { invert: true }).data[0], 1);
});

test('sphere boolean carves a bowl', () => {
  const hm = composeHeightmap(stock, [{ kind: 'model', mode: 'cut', tris: sphere, x: 30, y: 30, w: 20, z: 0 }], 0.5);
  assert.ok(Math.abs(hm.at(30, 30) + 10) < 0.2, `centre ${hm.at(30, 30)}`);
  assert.equal(hm.at(2, 2), 0);
  assert.ok(hm.at(36, 30) < -7 && hm.at(36, 30) > -9);
});

test('3D model as raised relief', () => {
  const hm = composeHeightmap(stock, [{ kind: 'model', mode: 'add', tris: sphere, x: 30, y: 30, w: 20, depth: 5 }], 0.5);
  assert.ok(hm.at(30, 30) > -0.1);
  assert.ok(Math.abs(hm.at(19, 19) + 5) < 0.01, 'floor around model');
  assert.ok(Math.abs(transformMesh(sphere, { rx: 90 }).size[2] - 2) < 0.02);
});

test('roughing and finishing never gouge the target', () => {
  const hm = composeHeightmap(stock, [{ kind: 'model', mode: 'cut', tris: sphere, x: 30, y: 30, w: 20, z: 0 }], 0.4);
  for (const [tool, paths] of [[flat, cam.roughing(hm, flat, { stepover: 1.2, doc: 2, leave: 0.3 })], [getTool('ball-2'), cam.finishing(hm, getTool('ball-2'), { stepover: 0.4 })]]) {
    assert.ok(paths.length > 0);
    for (const { pts } of paths) for (const [x, y, z] of pts) {
      for (let a = -tool.dia / 2; a <= tool.dia / 2; a += 0.4) {
        const surface = hm.at(x + a, y), bottom = z + toolProfile(tool, Math.abs(a));
        assert.ok(bottom >= surface - 0.45, `gouge ${surface - bottom} at ${x},${y}`);
      }
    }
  }
});

test('profile stays outside the part and keeps tabs', () => {
  const paths = cam.profile([square(10, 10, 20)], flat, { side: 'outside', depth: 6, doc: 2, tabs: 4, tabHeight: 1.5 });
  assert.equal(paths.length, 3);
  assert.ok(Math.min(...paths[0].pts.map((p) => p[0])) < 8.5);
  assert.ok(paths[2].pts.some((p) => p[2] === -4.5) && paths[2].pts.some((p) => p[2] === -6));
});

test('pocket respects holes, v-carve depth follows width', () => {
  const rings = [square(0, 0, 30), square(10, 10, 10)];
  for (const { pts } of cam.pocket(rings, flat, { depth: 1, doc: 1, stepover: 1.2 }))
    for (const [x, y] of pts) assert.ok(!(x > 9 && x < 21 && y > 9 && y < 21), 'cut into island');
  const v = cam.vcarve([{ closed: true, pts: [[0, 0], [20, 0], [20, 2], [0, 2]] }], getTool('v-90'), { depth: 5 });
  const deepest = Math.min(...v.flatMap((p) => p.pts.map((q) => q[2])));
  assert.ok(deepest < -0.7 && deepest > -1.1, `${deepest}`);
});

test('g-code: tool change marker only between different bits', () => {
  const op = (tool) => ({ name: 'x', tool, feeds: { feed: 500, plunge: 100, rpm: 10000 }, paths: [{ pts: [[1, 1, -1], [5, 1, -1]] }] });
  const g = postProcess([op(flat), op(flat), op(getTool('ball-2'))]);
  assert.equal(g.filter((l) => l.startsWith('M6')).length, 1);
  const a = analyze(g);
  assert.equal(a.changes, 1);
  assert.equal(a.min[2], -1);
  const r = resumeFrom(g, g.findIndex((l) => l.startsWith('G1 X5')));
  assert.ok(r.includes('M3 S1000') && r.includes('G0 X1 Y1'));
  assert.equal(frameJob(a)[3], 'G0 X0 Y0'.replace('X0 Y0', `X${a.min[0]} Y${a.min[1]}`));
});

test('levelling offsets Z by the probed surface', () => {
  const out = applyLeveling(['G90', 'G1 Z-1 F100', 'G1 X10 Y0 Z-1'], { x0: 0, y0: 0, dx: 10, dy: 10, nx: 2, ny: 2, z: [0, 0.5, 0, 0.5] });
  assert.match(out.at(-1), /X10 Y0 Z-0.5/);
});

test('full job: relief + cut-out produces two bits, preview and a touch-off spot', () => {
  const img = { w: 8, h: 8, data: new Float32Array(64).map((_, i) => i / 64) };
  const r = generate({ machine: 'ttc3018', material: 'softwood', stock,
    components: [{ kind: 'image', x: 15, y: 15, w: 30, h: 30, depth: 3, img, opts: {} }],
    operations: [{ name: 'Rough', type: 'rough', tool: 'flat-3175' }, { name: 'Finish', type: 'finish', tool: 'taper-05' }] });
  assert.equal(r.stats.changes, 1);
  assert.ok(r.sim.owner.includes(1) && r.sim.hm.z.some((v) => v < -2.5));
  assert.ok(r.touch.x < 12);
});

async function rig() {
  const sim = createSimulator({ speed: 600, tick: 5 });
  const events = [];
  const grbl = new Grbl(sim, (type, data) => events.push({ type, data: structuredClone(data) }), { pollMs: 10 });
  await wait(() => events.some((e) => e.data.text?.startsWith('Grbl')));
  return { sim, grbl, events, last: (t) => events.filter((e) => e.type === t).at(-1)?.data };
}

test('driver streams within the 127 byte buffer and pauses for a tool change', async () => {
  const { sim, grbl, last } = await rig();
  const moves = Array.from({ length: 80 }, (_, i) => `G1 X${i}.5 Y${i % 7}.25 F3000`);
  grbl.start(['G21 G90', 'M3 S500', ...moves, 'M5', 'M6 (TOOL 2 mm ball)', 'G0 X1 Y1', 'M2']);
  await wait(() => last('toolchange'));
  assert.equal(last('toolchange').tool, '2 mm ball');
  assert.ok(Math.abs(sim.position[0] - 79.5) < 0.01, 'motion finished before prompting');
  await grbl.jog({ z: -2 });
  await grbl.zero('Z');
  grbl.resume();
  await wait(() => last('job')?.state === 'done');
  assert.ok(sim.maxRx <= 127, `buffer overflow ${sim.maxRx}`);
  grbl.dispose();
});

test('driver pause, resume and stop', async () => {
  const { sim, grbl, last } = await rig();
  grbl.start(Array.from({ length: 50 }, (_, i) => `G1 X${i * 10} F600`));
  await wait(() => sim.position[0] > 5);
  grbl.pause();
  await new Promise((r) => setTimeout(r, 40));
  const x = sim.position[0];
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(sim.position[0], x);
  grbl.resume();
  await wait(() => sim.position[0] > x);
  await grbl.stop(20);
  assert.equal(last('job').state, 'stopped');
  assert.equal(await grbl.send('G21'), 'ok');
  grbl.dispose();
});

test('driver zeroing, settings, probe and error reporting', async () => {
  const { grbl, last } = await rig();
  await grbl.jog({ x: 10, y: 5, feed: 3000 });
  await wait(() => grbl.status.mpos[0] === 10);
  await grbl.zero('XY');
  await wait(() => grbl.status.wpos[0] === 0 && grbl.status.wco[0] === 10);
  await grbl.send('$$');
  assert.equal(grbl.settings[130], 300);
  assert.ok((await grbl.probe('G38.2 Z-20 F50')).ok);
  grbl.start(['G21', '$H']);
  await wait(() => last('problem'));
  assert.match(last('problem').text, /failed/);
  await grbl.stop(10);
  grbl.dispose();
});

test('EPS and DXF importers', async () => {
  const { parseEPS } = await import('../src/core/eps.js');
  const { parseDXF } = await import('../src/core/dxf.js');
  const fs = await import('node:fs');
  const eps = parseEPS(fs.readFileSync('e2e/fixtures/shape.eps', 'utf8'));
  assert.equal(eps.length, 2);
  assert.ok(eps[0].startsWith('M10 10L110 10') && eps[0].endsWith('Z') && eps[1].includes('C'));
  assert.equal(parseDXF(fs.readFileSync('e2e/fixtures/part.dxf', 'utf8')).length, 2);
});

test('bitmap trace finds a square', async () => {
  const { traceBitmap } = await import('../src/core/trace.js');
  const data = new Float32Array(100).fill(1);
  for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) data[y * 10 + x] = 0;
  assert.equal(traceBitmap({ w: 10, h: 10, data }).length, 1);
});

test('cutting speed scales feeds but never passes the machine limit', () => {
  const m = machineProfile('tt1810');
  assert.equal(limitFeeds({ feed: 400, plunge: 100 }, m, 0.5).feed, 200);
  assert.equal(limitFeeds({ feed: 900, plunge: 400 }, m, 2).feed, m.maxFeed);
  assert.equal(limitFeeds({ feed: 900, plunge: 400 }, m, 2).plunge, m.maxPlunge);
  assert.equal(machineProfile('tt1810', { x: 195 }).x, 195);
});

test('deep passes are split into layers', () => {
  const out = layered([{ pts: [[0, 0, -3], [1, 0, -1]] }], 1);
  assert.deepEqual(out.map((p) => p.pts.map((q) => q[2])), [[-1, -1], [-2, -1], [-3, -1]]);
});

test('turning an image is a clockwise quarter turn', () => {
  const r = turnImage({ w: 2, h: 3, data: Float32Array.from([1, 2, 3, 4, 5, 6]) });
  assert.deepEqual([r.w, r.h, ...r.data], [3, 2, 5, 3, 1, 6, 4, 2]);
});

test('pixels far behind the subject are dropped from the mask', () => {
  const mask = new Float32Array(70).fill(1), depth = new Float32Array(70).fill(0.8);
  depth[3] = 0.1;
  dropFarPixels(mask, depth);
  assert.equal(mask[3], 0);
  assert.equal(mask[4], 1);
});

test('raised style clears a square; carved style leaves the surface around the picture', () => {
  const img = { w: 2, h: 2, data: Float32Array.from([0.5, 0.5, 0.5, 0.5]) };
  const base = { kind: 'image', x: 40, y: 30, w: 20, h: 40, depth: 4, img, opts: {} };
  const raised = composeHeightmap({ w: 100, h: 100, t: 10 }, [{ ...base, frame: 'square', border: 5 }], 1);
  assert.equal(raised.at(50, 50), -2);
  assert.equal(raised.at(30, 50), -4); // background inside the square
  assert.equal(raised.at(10, 50), 0);
  const carved = composeHeightmap({ w: 100, h: 100, t: 10 }, [{ ...base, style: 'carved' }], 1);
  assert.equal(carved.at(50, 50), -2);
  assert.equal(carved.at(30, 50), 0);
  assert.equal(frameOf(base, 'circle', 0).r, 20);
});

test('subject box and brush strokes edit the cut-out', () => {
  const m = editMask(new Uint8Array(100).fill(1), 10, 10, [0, 0, 0.5, 1], [
    { keep: true, size: 0.1, pts: [[0.85, 0.5]] },
    { keep: false, size: 0.1, pts: [[0.25, 0.25]] },
  ]);
  assert.equal(m[5 * 10 + 8], 1); // painted back outside the box
  assert.equal(m[9], 0); // outside the box
  assert.equal(m[2 * 10 + 2], 0); // erased
  assert.equal(m[8 * 10 + 2], 1);
});

test('photo editor pixels: brush respects the selection, wand, heal and layers', () => {
  const img = R.blank(20, 20, [100, 100, 100, 255]);
  const sel = R.selectShape(20, 20, 'rect', [[0, 0], [10, 20]]);
  R.dab(img, 10, 10, { size: 8, hardness: 1, color: [255, 255, 255], sel });
  assert.equal(img.data[(10 * 20 + 8) * 4], 255);
  assert.equal(img.data[(10 * 20 + 12) * 4], 100);
  assert.equal(R.wand(img, 15, 15, 5)[10 * 20 + 8], 0);
  R.heal(img, 8, 10, 10);
  assert.ok(Math.abs(img.data[(10 * 20 + 8) * 4] - 100) < 25);
  const top = R.blank(20, 20, [200, 200, 200, 255]);
  const mixed = R.composite(20, 20, [{ img: R.blank(20, 20, [100, 100, 100, 255]), visible: true }, { img: top, visible: true, blend: 'multiply' }]);
  assert.equal(mixed.data[0], 78);
  assert.equal(R.adjust(top, 'invert').data[0], 55);
  assert.deepEqual([R.rotate90(R.blank(3, 5)).w, R.curveLut([[0, 0], [255, 255]])[128]], [5, 128]);
});

for (const [id, t] of Object.entries(TEMPLATES)) {
  test(`example "${id}" produces safe toolpaths inside its stock`, () => {
    const operations = t.ops().map(({ params, ...o }) => ({ ...o, enabled: true, params }));
    const r = run({ machine: 'tt1810', material: t.material ?? 'softwood', stock: t.stock, operations });
    assert.ok(r.ops.every((o) => o.paths.length), 'every pass cuts something');
    assert.ok(r.stats.min[2] >= -t.stock.t - 0.01);
    assert.ok(r.stats.min[0] > -1 && r.stats.max[0] < t.stock.w + 1);
  });
}

test('tiling clips paths at the tile edge and keeps depth', () => {
  assert.equal(tiles({ w: 300, h: 90 }, 180, 100).length, 2);
  const [a] = clipPaths([{ pts: [[0, 5, -1], [20, 5, -3]] }], 0, 0, 10, 10);
  assert.deepEqual(a.pts, [[0, 5, -1], [10, 5, -2]]);
});

test('brightness mode ignores AI depth', async () => {
  const { processImage } = await import('../src/core/heightmap.js');
  const img = { w: 2, h: 1, data: [0.2, 0.8] }, ai = { w: 2, h: 1, depth: [1, 0], mask: [1, 1] };
  const [a, b] = processImage(img, { ai, luma: true }).data;
  assert.ok(a < b);
});

test('laser: fill leaves holes empty, never moves Z, beam off between shapes', async () => {
  const L = await import('../src/core/laser.js');
  const sq = (a, b) => ({ closed: true, pts: [[a, a], [b, a], [b, b], [a, b]] });
  const paths = L.fillPaths([sq(0, 10), sq(3, 7)], { interval: 1 });
  const mid = paths.find((p) => Math.abs(p.pts[0][1] - 4.5) < 0.01);
  assert.deepEqual(mid.pts.map((p) => p[2]), [0, 1, 0, 1]);
  const code = L.laserGcode([{ name: 'a', kind: 'fill', speed: 1000, power: 50, passes: 2, paths }]).join('\n');
  assert.ok(!code.includes('Z'));
  assert.ok(code.includes('S500') && code.endsWith('M2'));
  const photo = L.photoPaths({ x: 0, y: 0, w: 2, h: 1 }, { w: 2, h: 1, data: [0, 1] }, { interval: 0.5, dither: 'threshold' });
  assert.ok(photo.every((p) => Math.max(...p.pts.filter((q) => q[2]).map((q) => q[0])) <= 1.001));
  assert.ok(L.testGrid().length === 21);
});
