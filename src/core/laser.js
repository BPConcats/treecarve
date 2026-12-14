// Laser jobs: line, fill and photo layers to GRBL laser-mode G-code. Z never moves (focus is set by hand).
const f = (n) => +n.toFixed(3);

// Starting points only: cheap diode modules differ a lot, so run the material test first.
export const LASER_PRESETS = {
  'Wood engrave': { kind: 'fill', speed: 3000, power: 40, passes: 1, interval: 0.1 },
  'Wood outline': { kind: 'line', speed: 1000, power: 40, passes: 1 },
  'Cut 3 mm plywood (10 W optical)': { kind: 'line', speed: 300, power: 100, passes: 4 },
  'Cardboard cut': { kind: 'line', speed: 800, power: 80, passes: 2 },
  'Leather engrave': { kind: 'fill', speed: 3000, power: 25, passes: 1, interval: 0.1 },
  'Photo on wood': { kind: 'photo', speed: 2500, power: 45, passes: 1, interval: 0.12, dither: 'floyd' },
};
export const defaultsFor = (kind) => ({ kind, speed: kind === 'line' ? 1000 : 3000, power: 30, minPower: 0, passes: 1, interval: kind === 'line' ? undefined : 0.1, angle: 0, dither: 'floyd', enabled: true });

const closeRing = (s) => (s.closed ? [...s.pts, s.pts[0]] : s.pts).map(([x, y]) => [x, y]);
export const linePaths = (shapes) => shapes.filter((s) => s.pts.length > 1).map((s) => ({ pts: closeRing(s).map(([x, y]) => [x, y, 1]) }));

// Parallel scan lines clipped to closed shapes (holes stay empty). pts[i][2] is the power fraction on the move to it.
export function fillPaths(shapes, { interval = 0.1, angle = 0 } = {}) {
  const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const turn = ([x, y]) => [x * c + y * s, -x * s + y * c], back = (x, y) => [x * c - y * s, x * s + y * c];
  const rings = shapes.filter((q) => q.closed && q.pts.length > 2).map((q) => q.pts.map(turn));
  if (!rings.length) return [];
  const ys = rings.flat().map((p) => p[1]), paths = [];
  const lo = Math.min(...ys), hi = Math.max(...ys);
  for (let row = 0, y = lo + interval / 2; y < hi; row++, y = lo + interval / 2 + row * interval) {
    const xs = [];
    for (const r of rings)
      for (let i = 0; i < r.length; i++) {
        const [p, q] = [r[i], r[(i + 1) % r.length]];
        if (p[1] > y !== q[1] > y) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
      }
    xs.sort((m, n) => m - n);
    const spans = [];
    for (let i = 0; i + 1 < xs.length; i += 2) spans.push([xs[i], xs[i + 1]]);
    if (!spans.length) continue;
    if (row % 2) spans.reverse().forEach((p) => p.reverse());
    const pts = [[...back(spans[0][0], y), 0]];
    spans.forEach(([from, to], i) => { if (i) pts.push([...back(from, y), 0]); pts.push([...back(to, y), 1]); });
    paths.push({ pts });
  }
  return paths;
}

// Darkness (0..1) grid -> burn values, row 0 at the top of the image.
export function dither(dark, w, h, mode) {
  if (mode === 'grayscale') return Float32Array.from(dark);
  if (mode === 'threshold') return Float32Array.from(dark, (v) => (v > 0.5 ? 1 : 0));
  const e = Float32Array.from(dark), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x, v = e[i] > 0.5 ? 1 : 0, err = e[i] - v;
      out[i] = v;
      if (x + 1 < w) e[i + 1] += (err * 7) / 16;
      if (y + 1 < h) {
        if (x > 0) e[i + w - 1] += (err * 3) / 16;
        e[i + w] += (err * 5) / 16;
        if (x + 1 < w) e[i + w + 1] += err / 16;
      }
    }
  return out;
}

// box = {x,y,w,h} in mm, img = {w,h,data: brightness 0..1}
export function photoPaths(box, img, { interval = 0.12, dither: mode = 'floyd', invert = false, contrast = 1, brightness = 0 } = {}) {
  const nx = Math.max(1, Math.round(box.w / interval)), ny = Math.max(1, Math.round(box.h / interval));
  const dark = new Float32Array(nx * ny);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const g = img.data[Math.floor(((y + 0.5) / ny) * img.h) * img.w + Math.floor(((x + 0.5) / nx) * img.w)];
      const v = Math.min(1, Math.max(0, (g - 0.5) * contrast + 0.5 + brightness));
      dark[y * nx + x] = invert ? v : 1 - v;
    }
  const burn = dither(dark, nx, ny, mode), dx = box.w / nx, dy = box.h / ny, paths = [];
  for (let j = 0; j < ny; j++) {
    const runs = [];
    for (let i = 0; i < nx; i++) {
      const v = +burn[j * nx + i].toFixed(2), last = runs[runs.length - 1];
      if (v <= 0.02) continue;
      if (last && last[1] === i && last[2] === v) last[1] = i + 1;
      else runs.push([i, i + 1, v]);
    }
    if (!runs.length) continue;
    const y = box.y + box.h - (j + 0.5) * dy, reverse = paths.length % 2 === 1;
    if (reverse) runs.reverse();
    const pts = [[box.x + (reverse ? runs[0][1] : runs[0][0]) * dx, y, 0]];
    for (const [a, b, v] of runs) {
      const [from, to] = reverse ? [b, a] : [a, b];
      pts.push([box.x + from * dx, y, 0], [box.x + to * dx, y, v]);
    }
    paths.push({ pts });
  }
  return paths;
}

// Seven-segment digits, so the test grid can label itself.
const SEG = { a: [0, 2, 1, 2], b: [1, 2, 1, 1], c: [1, 1, 1, 0], d: [0, 0, 1, 0], e: [0, 0, 0, 1], f: [0, 1, 0, 2], g: [0, 1, 1, 1] };
const DIGIT = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcfgd'];
export const number = (n, x, y, size = 2) => [...String(n)].flatMap((ch, k) =>
  [...DIGIT[+ch]].map((s) => ({ pts: [[x + (k * 1.6 + SEG[s][0]) * size, y + SEG[s][1] * size, 1], [x + (k * 1.6 + SEG[s][2]) * size, y + SEG[s][3] * size, 1]] })));

// Squares at rising power (bottom to top) and speed (left to right).
export function testGrid({ powers = [20, 40, 60, 80, 100], speeds = [500, 1000, 2000, 3000], size = 8, gap = 2, interval = 0.15 } = {}) {
  const layers = [], labels = [], left = 10, bottom = 6;
  powers.forEach((power, r) => speeds.forEach((speed, c) => {
    const x = left + c * (size + gap), y = bottom + r * (size + gap);
    const square = { closed: true, pts: [[x, y], [x + size, y], [x + size, y + size], [x, y + size]] };
    layers.push({ name: `${power}% at ${speed}`, kind: 'fill', power, speed, passes: 1, paths: fillPaths([square], { interval }) });
  }));
  powers.forEach((p, r) => labels.push(...number(p, 1, bottom + r * (size + gap) + size / 2 - 1.2, 1.2)));
  speeds.forEach((v, c) => labels.push(...number(v, left + c * (size + gap), 1, 1)));
  return [{ name: 'Labels', kind: 'line', power: 25, speed: 1500, passes: 1, paths: labels }, ...layers];
}

export function bounds(layers) {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const l of layers) for (const p of l.paths) for (const q of p.pts)
    for (let k = 0; k < 2; k++) { min[k] = Math.min(min[k], q[k]); max[k] = Math.max(max[k], q[k]); }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

// layers: [{name, kind, speed, power, minPower, passes, paths}]
// yScale stretches Y for a rotary; the feed is adjusted so the speed over the surface stays as set.
export function laserGcode(layers, { sMax = 1000, air = false, offset = [0, 0], overscan = 2, yScale = 1 } = {}) {
  const lines = ['(TreeCarve laser)', 'G21 G90 G17 G94', 'M5'];
  const X = (x) => f(x + offset[0]), Y = (y) => f(y * yScale + offset[1]);
  const F = (speed, [ax, ay], [bx, by]) => {
    const d = Math.hypot(bx - ax, by - ay);
    return yScale === 1 || !d ? speed : Math.max(1, Math.round((speed * Math.hypot(bx - ax, (by - ay) * yScale)) / d));
  };
  if (air) lines.push('M8');
  for (const layer of layers) {
    if (!layer.paths.length) continue;
    // M4 scales power with speed, which keeps corners from burning darker.
    lines.push(`(LAYER ${layer.name.replace(/[()]/g, '')})`, 'M4 S0');
    const s = (v) => (v > 0 ? Math.round((((layer.minPower ?? 0) + (layer.power - (layer.minPower ?? 0)) * v) / 100) * sMax) : 0);
    for (let pass = 0; pass < (layer.passes ?? 1); pass++) {
      for (const { pts } of layer.paths) {
        // Scan layers get a lead-in and lead-out with the beam off, so the head is at speed at the edges.
        let lead = null;
        if (layer.kind !== 'line' && overscan && pts.length > 1) {
          const [a, b] = [pts[0], pts[pts.length - 1]], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (d > 1e-6) lead = [((b[0] - a[0]) / d) * overscan, ((b[1] - a[1]) / d) * overscan];
        }
        const [x0, y0] = pts[0];
        lines.push(`G0 X${X(x0 - (lead?.[0] ?? 0))} Y${Y(y0 - (lead?.[1] ?? 0))} S0`);
        if (lead) lines.push(`G1 X${X(x0)} Y${Y(y0)} S0 F${F(layer.speed, [x0 - lead[0], y0 - lead[1]], [x0, y0])}`);
        pts.slice(1).forEach(([x, y, v], i) => lines.push(`G1 X${X(x)} Y${Y(y)} S${s(v)} F${F(layer.speed, pts[i], [x, y])}`));
        if (lead) { const [x, y] = pts[pts.length - 1]; lines.push(`G1 X${X(x + lead[0])} Y${Y(y + lead[1])} S0`); }
      }
    }
  }
  lines.push('M5', ...(air ? ['M9'] : []), `G0 X${f(offset[0])} Y${f(offset[1])}`, 'M2');
  return lines;
}

// Trace the job's outline with the beam off (or barely on) to check placement.
export function laserFrame(box, { offset = [0, 0], sMax = 1000, power = 0, feed = 1500, yScale = 1 } = {}) {
  const place = (v, i) => f(v * (i ? yScale : 1) + offset[i]);
  const [x0, y0] = box.min.map(place), [x1, y1] = box.max.map(place);
  return ['G21 G90', 'M5', `G0 X${x0} Y${y0}`, ...(power ? [`M3 S${Math.max(1, Math.round((power / 100) * sMax))}`] : []),
    `G1 X${x1} F${feed}`, `G1 Y${y1}`, `G1 X${x0}`, `G1 Y${y0}`, 'M5'];
}
