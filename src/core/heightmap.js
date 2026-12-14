import { segmentSubject, cleanMask, dome } from './portrait.js';

// Target surface as a grid. z <= 0, stock top is 0. Row 0 is y = 0 (front of machine).
export class Heightmap {
  constructor(width, height, res, fill = 0) {
    this.res = res;
    this.width = width;
    this.height = height;
    this.nx = Math.max(2, Math.ceil(width / res) + 1);
    this.ny = Math.max(2, Math.ceil(height / res) + 1);
    this.z = new Float32Array(this.nx * this.ny).fill(fill);
  }
  clone() {
    const h = new Heightmap(this.width, this.height, this.res);
    h.z.set(this.z);
    return h;
  }
  at(x, y) {
    const i = Math.min(this.nx - 1, Math.max(0, Math.round(x / this.res)));
    const j = Math.min(this.ny - 1, Math.max(0, Math.round(y / this.res)));
    return this.z[j * this.nx + i];
  }
  get min() {
    let m = 0;
    for (const v of this.z) if (v < m) m = v;
    return m;
  }
}

function sampleGray(img, u, v) {
  const x = Math.min(img.w - 1, Math.max(0, u * (img.w - 1)));
  const y = Math.min(img.h - 1, Math.max(0, v * (img.h - 1)));
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(img.w - 1, x0 + 1), y1 = Math.min(img.h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0, d = img.data, w = img.w;
  return (d[y0 * w + x0] * (1 - fx) + d[y0 * w + x1] * fx) * (1 - fy)
    + (d[y1 * w + x0] * (1 - fx) + d[y1 * w + x1] * fx) * fy;
}

export function boxBlur(src, w, h, radius, passes = 3) {
  let a = Float32Array.from(src);
  const r = Math.round(radius);
  if (r < 1) return a;
  const b = new Float32Array(a.length);
  const run = (from, to, len, lines, step, stride) => {
    for (let l = 0; l < lines; l++) {
      const o = l * stride;
      const get = (k) => from[o + Math.min(len - 1, Math.max(0, k)) * step];
      let s = 0;
      for (let k = -r; k <= r; k++) s += get(k);
      for (let k = 0; k < len; k++) {
        to[o + k * step] = s / (2 * r + 1);
        s += get(k + r + 1) - get(k - r);
      }
    }
  };
  for (let p = 0; p < passes; p++) {
    run(a, b, w, h, 1, w);
    run(b, a, h, w, w, 1);
  }
  return a;
}

// Even-odd fill of rings given in 0..1 image coordinates.
function fillOutline(rings, w, h) {
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h, xs = [];
    for (const r of rings)
      for (let i = 0; i < r.length; i++) {
        const [ax, ay] = r[i], [bx, by] = r[(i + 1) % r.length];
        if (ay > v !== by > v) xs.push((ax + ((v - ay) * (bx - ax)) / (by - ay)) * w);
      }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) mask.fill(1, y * w + Math.max(0, Math.round(xs[i])), y * w + Math.min(w, Math.round(xs[i + 1])));
  }
  return mask;
}

function resize(src, sw, sh, w, h) {
  if (sw === w && sh === h) return src;
  const from = { w: sw, h: sh, data: src };
  return Float32Array.from({ length: w * h }, (_, i) => sampleGray(from, (i % w) / (w - 1), ((i / w) | 0) / (h - 1)));
}

// Map the 1st..99th percentile inside the mask to 0..1.
function stretch(depth, mask) {
  const inside = depth.filter((_, i) => !mask || mask[i]).sort();
  const lo = inside[Math.floor(inside.length * 0.01)] ?? 0, hi = inside[Math.floor(inside.length * 0.99)] ?? 1;
  return Float32Array.from(depth, (v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1))));
}

// Quarter turn clockwise, so a tall photo can use the long side of a wide bed.
export function turnImage({ w, h, data }) {
  return { w: h, h: w, data: Float32Array.from({ length: w * h }, (_, i) => data[(h - 1 - (i % h)) * w + ((i / h) | 0)]) };
}

// Hand corrections: the subject box and keep / erase brush strokes, all in 0..1 image units.
export function editMask(mask, w, h, box, strokes = []) {
  if (box) {
    const [bx, by, bw, bh] = box;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) if (x < bx * w || x > (bx + bw) * w || y < by * h || y > (by + bh) * h) mask[y * w + x] = 0;
  }
  for (const { keep, size, pts } of strokes) {
    const r = Math.max(1, size * w);
    const dab = (cx, cy) => {
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, cy + r); y++)
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, cx + r); x++)
          if (Math.hypot(x - cx, y - cy) <= r) mask[y * w + x] = keep ? 1 : 0;
    };
    pts.forEach(([u, v], i) => {
      const [pu, pv] = pts[Math.max(0, i - 1)];
      const n = Math.max(1, Math.ceil(Math.hypot((u - pu) * w, (v - pv) * h) / (r / 2)));
      for (let t = 1; t <= n; t++) dab((pu + ((u - pu) * t) / n) * w, (pv + ((v - pv) * t) / n) * h);
    });
  }
  return mask;
}

// Turn a photo into relief height (0..1, 1 = highest) with beginner controls.
export function processImage(img, o = {}) {
  const { invert = false, gamma = 1, contrast = 1, smooth = 0, detail = 0, detailSize = 1, clarity = 0, cutoff = 0,
    cutout = false, trim = 0.5, lift = 0.6, ai = null, mask: drawn = null, outline = null, subject = null, strokes = [], luma = false } = o;
  const { w, h } = img, n = w * h;
  const lum = Float32Array.from(img.data);
  // `luma` carves by brightness alone (lithophanes, photo V-carve).
  const depth = !luma && ai && resize(ai.depth, ai.w, ai.h, w, h);
  let mask = drawn && drawn.length === n ? drawn : null;
  if (!mask && cutout && outline) mask = fillOutline(outline, w, h);
  if (!mask && cutout && ai) {
    // Higher tightness asks the model to be surer before keeping a pixel.
    const sure = resize(ai.mask, ai.w, ai.h, w, h), t = 0.1 + 0.6 * trim;
    mask = cleanMask(Uint8Array.from(sure, (v) => (v > t ? 1 : 0)), w, h);
  }
  if (!mask && cutout && img.rgb) mask = segmentSubject(img, trim);
  if (mask && (subject || strokes.length)) mask = editMask(Uint8Array.from(mask), w, h, subject, strokes);
  // Spread the subject's own depth over the full carving height.
  const base = depth ? stretch(depth, mask) : lum;

  let out = boxBlur(base, w, h, smooth, 2);
  for (let i = 0; i < n; i++) {
    let v = Math.min(1, Math.max(0, (out[i] - 0.5) * contrast + 0.5));
    if (invert) v = 1 - v;
    out[i] = Math.pow(v, gamma);
  }
  if (mask) {
    // Roundness comes from the outline, so dark hair and shirts do not sink into holes.
    const shape = dome(mask, w, h, Math.max(4, w * 0.2));
    const round = depth ? lift * 0.5 : lift; // real depth needs less help
    for (let i = 0; i < n; i++) out[i] = out[i] * (1 - round) + shape[i] * round;
  }
  // Two bands of texture from the photo: fine strands and features, then broader local contrast.
  const grain = depth ? 0.55 : 1; // real depth carries the form, so keep texture gentle
  for (const [amount, radius] of [[detail * grain, Math.max(1, (w / 160) * detailSize)], [clarity * grain, Math.max(3, w / 22)]]) {
    if (amount <= 0) continue;
    const low = boxBlur(lum, w, h, radius);
    for (let i = 0; i < n; i++) out[i] += (lum[i] - low[i]) * amount * (invert ? -1 : 1);
  }
  for (let i = 0; i < n; i++) {
    let v = Math.min(1, Math.max(0, out[i]));
    if (mask) v = mask[i] ? 0.2 + 0.8 * v : 0;
    out[i] = v <= cutoff ? 0 : v;
  }
  return { w, h, data: out, mask };
}

// Rasterise a triangle soup [x,y,z,...] into top and bottom surfaces over the grid.
export function rasterizeMesh(tris, hm) {
  const top = new Float32Array(hm.z.length).fill(-Infinity);
  const bot = new Float32Array(hm.z.length).fill(Infinity);
  const { nx, ny, res } = hm;
  for (let t = 0; t + 8 < tris.length; t += 9) {
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2], bx = tris[t + 3], by = tris[t + 4], bz = tris[t + 5], cx = tris[t + 6], cy = tris[t + 7], cz = tris[t + 8];
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) / res)), i1 = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx) / res));
    const j0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) / res)), j1 = Math.min(ny - 1, Math.floor(Math.max(ay, by, cy) / res));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = i * res, y = j * res;
        const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
        const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
        const w = 1 - u - v;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        const z = u * az + v * bz + w * cz, k = j * nx + i;
        if (z > top[k]) top[k] = z;
        if (z < bot[k]) bot[k] = z;
      }
    }
  }
  return { top, bot };
}

// Scale, rotate (degrees) and centre a mesh. Returns triangles centred on the origin.
export function transformMesh(tris, { sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0 } = {}) {
  const out = new Float32Array(tris.length);
  const [a, b, c] = [rx, ry, rz].map((d) => (d * Math.PI) / 180);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) {
    let x = tris[i], y = tris[i + 1], z = tris[i + 2];
    [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
    [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
    const p = [x, y, z];
    for (let k = 0; k < 3; k++) {
      out[i + k] = p[k];
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  }
  const size = hi.map((h, k) => h - lo[k]);
  const mid = hi.map((h, k) => (h + lo[k]) / 2);
  const s = [sx, sy, sz];
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - mid[i % 3]) * s[i % 3];
  return { tris: out, size: size.map((v, k) => v * s[k]) };
}

// The cleared background around a picture: its own outline, a box, a square or a circle.
export function frameOf({ x, y, w, h }, shape = 'photo', border = 0) {
  const cx = x + w / 2, cy = y + h / 2;
  if (shape === 'circle') {
    const r = Math.max(w, h) / 2 + border;
    return { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, cx, cy, r };
  }
  if (shape === 'square') {
    const s = Math.max(w, h) + 2 * border;
    return { x: cx - s / 2, y: cy - s / 2, w: s, h: s, cx, cy };
  }
  const b = shape === 'rect' ? border : 0;
  return { x: x - b, y: y - b, w: w + 2 * b, h: h + 2 * b, cx, cy };
}

/**
 * Build the target surface from components.
 * image: {kind:'image', x,y,w,h, depth, img:{w,h,data}, opts}
 * model: {kind:'model', mode:'add'|'cut', tris, x,y (centre), w (mm), depth, z, rx,ry,rz}
 */
export function composeHeightmap(stock, components, res) {
  const hm = new Heightmap(stock.w, stock.h, res);
  const floor = stock.t;
  const each = (x, y, w, h, fn) => {
    const i0 = Math.max(0, Math.ceil(x / res - 1e-6)), i1 = Math.min(hm.nx - 1, Math.floor((x + w) / res + 1e-6));
    const j0 = Math.max(0, Math.ceil(y / res - 1e-6)), j1 = Math.min(hm.ny - 1, Math.floor((y + h) / res + 1e-6));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * hm.nx + i, i * res, j * res);
  };
  const adds = components.filter((c) => c.kind === 'image' || c.mode !== 'cut');
  const prepared = adds.map((c) => {
    const depth = Math.min(c.depth, floor);
    if (c.kind === 'image') {
      const flat = processImage(c.img, c.opts);
      return { c, depth, x: c.x, y: c.y, w: c.w, h: c.h, img: c.turn ? turnImage(flat) : flat };
    }
    const probe = transformMesh(c.tris, c);
    const s = c.w / (probe.size[0] || 1);
    const m = transformMesh(c.tris, { ...c, sx: s, sy: s, sz: depth / (probe.size[2] || 1) });
    const moved = m.tris.map((v, i) => v + [c.x, c.y, depth / 2][i % 3]);
    return { c, depth, tris: moved, x: c.x - m.size[0] / 2, y: c.y - m.size[1] / 2, w: m.size[0], h: m.size[1] };
  });
  // "carved" cuts only the picture itself into the surface. Otherwise the background is
  // cleared inside a frame first, so the subject is left standing up.
  const carved = (p) => p.c.style === 'carved';
  const raised = prepared.filter((p) => !carved(p));
  for (const p of raised) {
    const model = p.c.kind === 'model';
    const f = frameOf(p, p.c.frame ?? (model ? 'rect' : 'photo'), p.c.border ?? (model ? p.c.margin ?? 4 : 0));
    each(f.x, f.y, f.w, f.h, (k, x, y) => {
      if (!f.r || Math.hypot(x - f.cx, y - f.cy) <= f.r) hm.z[k] = Math.min(hm.z[k], -p.depth);
    });
  }
  for (const p of [...raised, ...prepared.filter(carved)]) {
    const put = (k, z) => { hm.z[k] = carved(p) ? Math.min(hm.z[k], z) : Math.max(hm.z[k], z); };
    if (p.c.kind === 'image') {
      each(p.x, p.y, p.w, p.h, (k, x, y) => {
        const v = sampleGray(p.img, (x - p.x) / p.w, 1 - (y - p.y) / p.h);
        if (!carved(p) || v > 0.1) put(k, -p.depth * (1 - v));
      });
    } else {
      const { top } = rasterizeMesh(p.tris, hm);
      each(p.x, p.y, p.w, p.h, (k) => {
        if (top[k] > -Infinity) put(k, Math.min(0, -p.depth + top[k]));
      });
    }
  }
  // Boolean subtraction: remove everything above the underside of the cutting body.
  for (const c of components.filter((q) => q.kind === 'model' && q.mode === 'cut')) {
    const probe = transformMesh(c.tris, c);
    const s = c.w / (probe.size[0] || 1);
    const m = transformMesh(c.tris, { ...c, sx: s, sy: s, sz: s });
    const moved = m.tris.map((v, i) => v + [c.x, c.y, c.z ?? 0][i % 3]);
    const { bot } = rasterizeMesh(moved, hm);
    for (let k = 0; k < hm.z.length; k++) if (bot[k] < hm.z[k]) hm.z[k] = Math.max(-floor, bot[k]);
  }
  return hm;
}
