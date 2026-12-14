// Toolpath generators. A "path" is {pts:[[x,y,z],...]}; the post-processor adds rapids and plunges.
import ClipperLib from 'clipper-lib';
import { toolProfile } from './tools.js';

const S = 1000;
const toC = (p) => p.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const fromC = (p) => p.map((q) => [q.X / S, q.Y / S]);

// Closed rings -> clean region with correct hole orientation (even-odd).
export function toRegion(rings) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(rings.map(toC), ClipperLib.PolyType.ptSubject, true);
  const out = new ClipperLib.Paths();
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
  return out;
}

export function offsetRegion(region, delta) {
  const co = new ClipperLib.ClipperOffset(2, 0.01 * S);
  co.AddPaths(region, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out = new ClipperLib.Paths();
  co.Execute(out, delta * S);
  return out;
}

const close = (ring) => [...ring, ring[0]];
const depths = (total, step) => {
  const n = Math.max(1, Math.ceil(total / step - 1e-9));
  return Array.from({ length: n }, (_, i) => -Math.min(total, ((i + 1) * total) / n));
};

function tabbed(ring, z, { tabs = 0, tabWidth = 4, tabHeight = 1.5, depth }) {
  const zTab = -depth + tabHeight;
  if (!tabs || z >= zTab) return ring.map(([x, y]) => [x, y, z]);
  let total = 0;
  for (let i = 1; i < ring.length; i++) total += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
  const spans = Array.from({ length: tabs }, (_, i) => {
    const mid = ((i + 0.5) * total) / tabs;
    return [mid - tabWidth / 2, mid + tabWidth / 2];
  });
  const inTab = (d) => spans.some(([a, b]) => d > a && d < b);
  const out = [[ring[0][0], ring[0][1], inTab(0) ? zTab : z]];
  let done = 0;
  for (let i = 1; i < ring.length; i++) {
    const [x0, y0] = ring[i - 1], [x1, y1] = ring[i];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const cuts = spans.flat().filter((d) => d > done && d < done + len).sort((a, b) => a - b);
    let prev = done;
    for (const d of [...cuts, done + len]) {
      const t = len ? (d - done) / len : 1;
      const p = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      const zz = inTab((prev + d) / 2) ? zTab : z;
      const from = len ? (prev - done) / len : 0;
      out.push([x0 + (x1 - x0) * from, y0 + (y1 - y0) * from, zz], [p[0], p[1], zz]);
      prev = d;
    }
    done += len;
  }
  return out;
}

// shapes: [{pts:[[x,y]], closed}]
export function profile(shapes, tool, o) {
  const closed = shapes.filter((s) => s.closed).map((s) => s.pts);
  const r = tool.dia / 2;
  let rings = [];
  if (closed.length) {
    const region = toRegion(closed);
    const off = o.side === 'on' ? region : offsetRegion(region, o.side === 'inside' ? -r : r);
    rings = off.map(fromC).map(close);
  }
  const open = shapes.filter((s) => !s.closed).map((s) => s.pts);
  const paths = [];
  for (const ring of [...rings, ...open])
    for (const z of depths(o.depth, o.doc)) paths.push({ pts: tabbed(ring, z, o) });
  return paths;
}

export function pocket(shapes, tool, o) {
  const region = toRegion(shapes.filter((s) => s.closed).map((s) => s.pts));
  const rings = [];
  for (let d = tool.dia / 2; rings.length < 5000; d += o.stepover) {
    const off = offsetRegion(region, -d);
    if (!off.length) break;
    rings.push(...off.map(fromC).map(close));
  }
  rings.reverse(); // inside out, finishing wall last
  return depths(o.depth, o.doc).flatMap((z) => rings.map((r) => ({ pts: r.map(([x, y]) => [x, y, z]) })));
}

export function engrave(shapes, tool, o) {
  return shapes.flatMap((s) =>
    depths(o.depth, o.doc).map((z) => ({ pts: (s.closed ? close(s.pts) : s.pts).map(([x, y]) => [x, y, z]) })));
}

export function vcarve(shapes, tool, o) {
  const region = toRegion(shapes.filter((s) => s.closed).map((s) => s.pts));
  const tan = Math.tan((tool.angle * Math.PI) / 360);
  const tip = (tool.tip ?? 0) / 2;
  const maxR = Math.min(tool.dia / 2, tip + o.depth * tan);
  const step = o.stepover ?? 0.15;
  const paths = [];
  for (let d = Math.max(step / 2, tip); paths.length < 8000; d += step) {
    const dd = Math.min(d, maxR);
    const off = offsetRegion(region, -dd);
    if (!off.length) break;
    const z = -Math.min(o.depth, (dd - tip) / tan);
    for (const r of off.map(fromC)) paths.push({ pts: close(r).map(([x, y]) => [x, y, Math.min(z, -0.05)]) });
    if (dd >= maxR) break;
  }
  return paths;
}

// Cut deep paths in several passes, none taking more than `step` from the one before.
export function layered(paths, step) {
  return paths.flatMap((path) => {
    const low = Math.min(...path.pts.map((p) => p[2]));
    return depths(-low, step).map((level) => ({ pts: path.pts.map(([x, y, z]) => [x, y, Math.max(z, level)]) }));
  });
}

// Flat floor of a wide V-carve, cleared with an end mill (second bit).
export function vcarveClear(shapes, vTool, flat, o) {
  const region = toRegion(shapes.filter((s) => s.closed).map((s) => s.pts));
  const wall = (vTool.tip ?? 0) / 2 + o.depth * Math.tan((vTool.angle * Math.PI) / 360);
  const inner = offsetRegion(region, -wall);
  if (!inner.length) return [];
  return pocket(inner.map((r) => ({ pts: fromC(r), closed: true })), flat, { ...o, stepover: flat.dia * 0.4 });
}

export function drill(shapes, tool, o) {
  return shapes.flatMap((s) => {
    const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
    return depths(o.depth, o.peck ?? 1.5).map((z) => ({ pts: [[x, y, z]] }));
  });
}

export function laserLines(shapes) {
  return shapes.map((s) => ({ pts: (s.closed ? close(s.pts) : s.pts).map(([x, y]) => [x, y, 0]) }));
}

// Lowest legal tool-tip height at (x,y) so no part of the bit gouges the surface.
export function makeDropCutter(hm, tool, stockToLeave = 0) {
  const R = tool.dia / 2, k = Math.ceil(R / hm.res);
  const off = [];
  for (let dj = -k; dj <= k; dj++)
    for (let di = -k; di <= k; di++) {
      const r = Math.hypot(di, dj) * hm.res;
      // Half a cell of margin so walls between samples are not clipped.
      const f = toolProfile(tool, Math.max(0, r - hm.res * 0.5));
      if (Number.isFinite(f)) off.push([di, dj, f]);
    }
  off.sort((a, b) => a[2] - b[2]);
  const { nx, ny, z } = hm;
  return (i, j) => {
    let best = -Infinity;
    for (const [di, dj, f] of off) {
      if (-f <= best) break; // nothing further out can be higher (surface <= 0)
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const v = z[b * nx + a] - f;
      if (v > best) best = v;
    }
    return Math.min(0, (best === -Infinity ? 0 : best) + stockToLeave);
  };
}

function simplify(pts, tol = 0.01) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  let anchor = 0;
  for (let i = 2; i < pts.length; i++) {
    const a = pts[anchor], b = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = dx * dx + dy * dy + dz * dz;
    for (let k = anchor + 1; k < i; k++) {
      const p = pts[k];
      const t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / L : 0;
      if (Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy, p[2] - a[2] - t * dz) > tol) {
        anchor = i - 1;
        out.push(pts[anchor]);
        break;
      }
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function scanlines(hm, tool, stepover, stockToLeave) {
  const drop = makeDropCutter(hm, tool, stockToLeave);
  const every = Math.max(1, Math.round(stepover / hm.res));
  const rows = [];
  for (let j = 0, n = 0; j < hm.ny; j += every, n++) {
    const row = [];
    for (let i = 0; i < hm.nx; i++) row.push([i * hm.res, j * hm.res, drop(i, j)]);
    rows.push(n % 2 ? row.reverse() : row);
  }
  return rows;
}

// Split rows into runs that actually remove material.
function runs(row, zOf) {
  const out = [];
  let cur = [];
  for (const p of row) {
    const z = zOf(p[2]);
    if (z < -0.02) cur.push([p[0], p[1], z]);
    else if (cur.length) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out;
}

export function roughing(hm, tool, o) {
  const rows = scanlines(hm, tool, o.stepover, o.leave ?? 0.3);
  const lowest = Math.min(0, ...rows.map((r) => r.reduce((m, p) => Math.min(m, p[2]), 0)));
  if (lowest > -0.02) return [];
  const paths = [];
  let prev = 0;
  for (const level of depths(-lowest, o.doc)) {
    for (const row of rows)
      // Skip points already at final height on an earlier layer.
      for (const run of runs(row, (z) => (z < prev - 1e-4 ? Math.max(z, level) : 0))) paths.push({ pts: simplify(run) });
    prev = level;
  }
  return paths;
}

export function finishing(hm, tool, o) {
  return scanlines(hm, tool, o.stepover, 0).flatMap((r) => runs(r, (z) => z)).map((pts) => ({ pts: simplify(pts) }));
}

// Raster laser engraving: power follows darkness.
export function laserRaster(comp, img, o) {
  const step = o.stepover ?? 0.15, paths = [];
  const nx = Math.floor(comp.w / step), ny = Math.floor(comp.h / step);
  for (let j = 0; j < ny; j++) {
    const pts = [];
    for (let k = 0; k <= nx; k++) {
      const i = j % 2 ? nx - k : k;
      const u = i / nx, v = 1 - j / ny;
      const g = img.data[Math.round(v * (img.h - 1)) * img.w + Math.round(u * (img.w - 1))];
      pts.push([comp.x + i * step, comp.y + j * step, 0, +(1 - g).toFixed(2)]);
    }
    if (pts.some((p) => p[3] > 0.02)) paths.push({ pts });
  }
  return paths;
}

// ---- decorative and speciality passes ----
const lengthOf = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let t = 1; t <= n; t++) out.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]);
  }
  return out;
}

// Bevel an edge with a V-bit; `width` is the bevel seen from above.
export function chamfer(shapes, tool, o) {
  const depth = (o.width ?? 1) / Math.tan((tool.angle * Math.PI) / 360);
  return engrave(shapes, tool, { ...o, depth });
}

// Grooves that ramp in and out at the ends.
export function flute(shapes, tool, o) {
  return shapes.flatMap((s) => {
    const pts = resample(s.closed ? close(s.pts) : s.pts, 0.5), total = lengthOf(pts);
    const ramp = s.closed ? 0 : Math.min(o.ramp ?? 8, total / 2);
    let run = 0;
    const full = pts.map(([x, y], i) => {
      if (i) run += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1]);
      return [x, y, -o.depth * (ramp ? Math.min(1, run / ramp, (total - run) / ramp) : 1)];
    });
    return layered([{ pts: full }], o.doc);
  });
}

const inside = (rings, x, y) => rings.reduce((hit, r) => r.reduce((h, a, i) => {
  const b = r[(i + 1) % r.length];
  return a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) ? !h : h;
}, hit), false);

// Rippled background texture inside closed shapes (best with a ball nose).
export function texture(shapes, tool, o) {
  const rings = shapes.filter((s) => s.closed).map((s) => s.pts), all = rings.flat();
  if (!all.length) return [];
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), paths = [];
  const spacing = o.spacing ?? tool.dia * 0.8, wave = o.wave ?? 8;
  for (let y = Math.min(...ys) + spacing / 2, row = 0; y < Math.max(...ys); y += spacing, row++) {
    let cur = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.4) {
      if (inside(rings, x, y)) cur.push([x, y, -o.depth * (0.55 + 0.45 * Math.sin((x / wave) * 2 * Math.PI + row * 2.1))]);
      else { if (cur.length > 1) paths.push({ pts: cur }); cur = []; }
    }
    if (cur.length > 1) paths.push({ pts: cur });
  }
  return paths;
}

// Photo as parallel V grooves: darker means deeper, so wider.
export function photoVcarve(comp, img, tool, o) {
  const spacing = o.spacing ?? 0.8, tan = Math.tan((tool.angle * Math.PI) / 360);
  const max = Math.min(o.depth ?? 2, Math.max(0.1, (spacing - (tool.tip ?? 0)) / 2 / tan));
  const paths = [];
  for (let y = comp.y, row = 0; y <= comp.y + comp.h; y += spacing, row++) {
    let cur = [];
    const flush = () => { if (cur.length > 1) paths.push({ pts: row % 2 ? cur.reverse() : cur }); cur = []; };
    for (let x = comp.x; x <= comp.x + comp.w; x += 0.3) {
      const u = (x - comp.x) / comp.w, v = 1 - (y - comp.y) / comp.h;
      const g = img.data[Math.round(v * (img.h - 1)) * img.w + Math.round(u * (img.w - 1))];
      if (1 - g > 0.06) cur.push([x, y, -max * (1 - g)]);
      else flush();
    }
    flush();
  }
  return paths;
}

// Hanging slot: plunge, slide along the line, come back out the same hole.
export function keyhole(shapes, tool, o) {
  return shapes.filter((s) => s.pts.length > 1).map((s) => {
    const [a, b] = [s.pts[0], s.pts.at(-1)];
    return { pts: [[...a, -o.depth], [...b, -o.depth], [...a, -o.depth], [...a, 0]] };
  });
}

// PCB: mill a gap around every copper shape.
export function isolation(shapes, tool, o) {
  const region = toRegion(shapes.filter((s) => s.closed).map((s) => s.pts));
  const tip = tool.tip || 0.1;
  return Array.from({ length: o.passes ?? 2 }, (_, k) => offsetRegion(region, tip / 2 + k * tip * 0.8))
    .flatMap((r) => r.map(fromC).map((ring) => ({ pts: close(ring).map(([x, y]) => [x, y, -(o.depth ?? 0.08)]) })));
}

// A round bit cannot cut sharp inside corners, so both halves of an inlay get the same rounding.
const rounded = (shapes, r) => offsetRegion(offsetRegion(toRegion(shapes.filter((s) => s.closed).map((s) => s.pts)), -r), r)
  .map((ring) => ({ pts: fromC(ring), closed: true }));
export const inlayPocket = (shapes, tool, o) => pocket(rounded(shapes, tool.dia / 2), tool, o);
export function inlayPiece(shapes, tool, o) {
  const fit = offsetRegion(toRegion(rounded(shapes, tool.dia / 2).map((s) => s.pts)), -(o.clearance ?? 0.08));
  return profile(fit.map((r) => ({ pts: fromC(r), closed: true })), tool, { ...o, side: 'outside' });
}
