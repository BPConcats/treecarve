// G-code post-processor for GRBL 1.1, plus analysis helpers.
const f = (n) => +n.toFixed(3);

// ops: [{name, tool, feeds:{feed,plunge,rpm}, paths, power}]
export function postProcess(ops, { safeZ = 5, changeZ = 25, sMax = 1000, maxRpm = 10000, origin = [0, 0] } = {}) {
  const lines = ['(TreeCarve)', 'G21 G90 G17 G94', 'M5'];
  const [ox, oy] = origin;
  const X = (x) => f(x - ox), Y = (y) => f(y - oy);
  let tool = null, changes = 0, last = null;
  lines.push(`G0 Z${safeZ}`);
  for (const op of ops) {
    if (!op.paths.length) continue;
    const laser = op.tool.type === 'laser';
    const spindle = laser ? 'M4 S0' : `M3 S${Math.round((Math.min(op.feeds.rpm, maxRpm) / maxRpm) * sMax)}`;
    if (op.tool.id !== tool) {
      if (tool !== null) {
        lines.push('M5', `G0 Z${changeZ}`);
        changes++;
      }
      // The first tool is loaded and zeroed before the job starts, so only later ones pause.
      lines.push(tool === null ? `(TOOL ${op.tool.name})` : `M6 (TOOL ${op.tool.name})`);
      tool = op.tool.id;
      last = null;
    }
    lines.push(`(OP ${op.name.replace(/[()]/g, '')} | ${op.tool.id})`, 'G21 G90', `G0 Z${safeZ}`, spindle);
    if (!laser) lines.push('G4 P3');
    for (const path of op.paths) {
      const [first] = path.pts;
      const near = last && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3;
      if (laser) {
        lines.push(`G0 X${X(first[0])} Y${Y(first[1])}`);
        let feed = false;
        for (const p of path.pts.slice(1)) {
          const s = Math.round((op.power ?? 0.6) * (p[3] ?? 1) * sMax);
          lines.push(`G1 X${X(p[0])} Y${Y(p[1])} S${s}${feed ? '' : ` F${op.feeds.feed}`}`);
          feed = true;
        }
        continue;
      }
      if (!near) lines.push(`G0 Z${safeZ}`, `G0 X${X(first[0])} Y${Y(first[1])}`);
      lines.push(`G1 Z${f(first[2])} F${op.feeds.plunge}`);
      let feed = false;
      for (const p of path.pts.slice(1)) {
        lines.push(`G1 X${X(p[0])} Y${Y(p[1])} Z${f(p[2])}${feed ? '' : ` F${op.feeds.feed}`}`);
        feed = true;
      }
      last = path.pts[path.pts.length - 1];
      if (op.tool.type === 'drill') { lines.push(`G0 Z${safeZ}`); last = null; }
    }
    if (!laser) lines.push(`G0 Z${safeZ}`);
  }
  lines.push('M5', `G0 Z${changes ? changeZ : safeZ}`, 'G0 X0 Y0', 'M2');
  return lines;
}

const WORD = /([A-Z])\s*(-?\d*\.?\d+)/g;
export const stripComment = (l) => l.replace(/\([^)]*\)|;.*/g, '').trim().toUpperCase();

// Walk a program and report each motion with its end position and modal state.
export function walk(lines, visit) {
  const s = { x: 0, y: 0, z: 0, f: 0, s: 0, motion: 0, abs: true, spindle: 'M5' };
  lines.forEach((raw, i) => {
    const l = stripComment(raw);
    if (!l || l[0] === '$') return;
    const words = [...l.matchAll(WORD)].map((m) => [m[1], +m[2]]);
    const from = { x: s.x, y: s.y, z: s.z };
    let moved = false, dwell = 0;
    const isDwell = words.some(([k, v]) => k === 'G' && v === 4);
    for (const [k, v] of words) {
      if (k === 'G' && v <= 3) s.motion = v;
      else if (k === 'G' && v === 90) s.abs = true;
      else if (k === 'G' && v === 91) s.abs = false;
      else if (k === 'M' && (v === 3 || v === 4 || v === 5)) s.spindle = `M${v}`;
      else if (k === 'F') s.f = v;
      else if (k === 'S') s.s = v;
      else if (k === 'P' && isDwell) dwell = v;
      else if ('XYZ'.includes(k)) { const a = k.toLowerCase(); s[a] = s.abs ? v : s[a] + v; moved = true; }
    }
    visit({ i, from, state: s, moved, dwell });
  });
}

export function analyze(lines, rapid = 1500) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let seconds = 0, changes = 0;
  walk(lines, ({ i, from, state, moved, dwell }) => {
    if (/\bM0?6\b/.test(stripComment(lines[i]))) changes++;
    seconds += dwell;
    if (!moved) return;
    const d = Math.hypot(state.x - from.x, state.y - from.y, state.z - from.z);
    seconds += (d / (state.motion === 0 ? rapid : state.f || rapid)) * 60 * 1.1;
    if (state.motion !== 0) [state.x, state.y, state.z].forEach((v, k) => { min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v); });
  });
  return { min, max, seconds, changes, lines: lines.length };
}

// Preamble that restores machine state so a job can restart part way through.
export function resumeFrom(lines, start, safeZ = 5) {
  let state = null, tool = '';
  walk(lines.slice(0, start), (e) => { state = { ...e.state }; });
  for (const l of lines.slice(0, start)) if (/\(TOOL /.test(l)) tool = l;
  if (!state) return lines;
  const out = ['(RESUME)', tool.replace(/M0?6\s*/i, ''), 'G21 G90 G17 G94', `G0 Z${safeZ}`];
  if (state.spindle !== 'M5') out.push(`${state.spindle} S${state.s}`, 'G4 P3');
  out.push(`G0 X${f(state.x)} Y${f(state.y)}`, `G1 Z${f(state.z)} F100`, `G${state.motion} F${state.f || 300}`);
  return [...out, ...lines.slice(start)];
}

export function frameJob(bounds, safeZ = 5, feed = 800) {
  const [x0, y0] = bounds.min, [x1, y1] = bounds.max;
  return ['G21 G90', 'M5', `G0 Z${safeZ}`, `G0 X${f(x0)} Y${f(y0)}`,
    `G1 X${f(x1)} F${feed}`, `G1 Y${f(y1)}`, `G1 X${f(x0)}`, `G1 Y${f(y0)}`];
}

// Surface height map from probing: bilinear Z correction applied to the program.
export function applyLeveling(lines, grid, seg = 5) {
  const { x0, y0, dx, dy, nx, ny, z } = grid;
  const off = (x, y) => {
    const u = Math.min(nx - 1, Math.max(0, (x - x0) / dx)), v = Math.min(ny - 1, Math.max(0, (y - y0) / dy));
    const i = Math.min(nx - 2, u | 0), j = Math.min(ny - 2, v | 0), a = u - i, b = v - j;
    const g = (p, q) => z[q * nx + p];
    return (g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b;
  };
  const out = [];
  let i0 = 0;
  walk(lines, ({ i, from, state, moved }) => {
    if (!moved || state.motion !== 1 || !state.abs) return;
    while (i0 < i) out.push(lines[i0++]);
    i0++;
    const n = Math.max(1, Math.ceil(Math.hypot(state.x - from.x, state.y - from.y) / seg));
    for (let k = 1; k <= n; k++) {
      const x = from.x + ((state.x - from.x) * k) / n, y = from.y + ((state.y - from.y) * k) / n, zz = from.z + ((state.z - from.z) * k) / n;
      out.push(`G1 X${f(x)} Y${f(y)} Z${f(zz + off(x, y))} F${state.f}`);
    }
  });
  while (i0 < lines.length) out.push(lines[i0++]);
  return out;
}
