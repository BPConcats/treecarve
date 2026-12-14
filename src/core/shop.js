// Laser fit-up (kerf, cut order, rotary) and workshop bookkeeping (cost, bit wear, camera maths).
import { toRegion, offsetRegion } from './cam.js';
import { analyze } from './gcode.js';

const fromClipper = (p) => p.map((q) => [q.X / 1000, q.Y / 1000]);

// Widen outlines and shrink holes by half the beam's cut, so finished parts come out to size.
export function applyKerf(shapes, kerf = 0) {
  const closed = shapes.filter((s) => s.closed && s.pts.length > 2);
  if (!kerf || !closed.length) return shapes;
  const grown = offsetRegion(toRegion(closed.map((s) => s.pts)), kerf / 2).map((r) => ({ closed: true, pts: fromClipper(r) }));
  return [...shapes.filter((s) => !closed.includes(s)), ...grown];
}

function inside([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
// Open lines first, then closed shapes from the most deeply nested outwards, so nothing shifts before it is finished.
export function innerFirst(shapes) {
  const depth = (s) => (s.closed ? shapes.filter((o) => o !== s && o.closed && inside(s.pts[0], o.pts)).length : Infinity);
  return shapes.map((s) => [depth(s), s]).sort((a, b) => b[0] - a[0]).map((e) => e[1]);
}

// A rotary turns where Y used to move: machine Y units per millimetre of the object's surface.
// Chuck: `perTurn` is the Y travel for one turn. Roller: `travel` is how far the surface moves for 100 mm of Y.
export function rotaryScale(r) {
  if (!r?.on) return 1;
  if (r.type === 'roller') return r.travel > 0 ? 100 / r.travel : 1;
  return r.perTurn > 0 && r.diameter > 0 ? r.perTurn / (Math.PI * r.diameter) : 1;
}

// Estimated seconds on each bit, read from the (TOOL name) markers in a program.
export function toolSeconds(lines) {
  const out = {};
  let name = null, from = 0;
  const add = (to) => { if (name) out[name] = (out[name] ?? 0) + analyze(lines.slice(from, to)).seconds; };
  lines.forEach((l, i) => {
    const m = l.match(/\(TOOL (.*)\)\s*$/);
    if (m) { add(i); name = m[1]; from = i; }
  });
  add(lines.length);
  return out;
}

export const jobCost = (job, rates) => (job.material ?? 0) + (job.seconds / 3600) * (job.type === 'laser' ? rates.laser : rates.carve);

// Hours cut with each bit since it was last replaced. Actual run time is shared out by the estimate.
export function bitHours(jobs, replaced = {}) {
  const hours = {};
  for (const j of jobs) {
    const total = Object.values(j.tools ?? {}).reduce((a, b) => a + b, 0);
    if (!total) continue;
    for (const [name, s] of Object.entries(j.tools)) {
      if (j.start < (replaced[name] ?? 0)) continue;
      hours[name] = (hours[name] ?? 0) + (j.seconds * (s / total)) / 3600;
    }
  }
  return hours;
}

// 3x3 homography taking four `from` points to four `to` points (used to square up a camera photo).
export function homography(from, to) {
  const m = from.flatMap(([x, y], i) => {
    const [u, v] = to[i];
    return [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]];
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-9) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = m[r][c] / m[c][c];
      for (let i = c; i < 9; i++) m[r][i] -= k * m[c][i];
    }
  }
  return [...m.map((row, i) => row[8] / row[i]), 1];
}
export const project = (h, [x, y]) => {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
};
