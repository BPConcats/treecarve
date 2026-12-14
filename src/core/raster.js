// Pixel operations for the photo editor. Images are {w,h,data: RGBA bytes}; `sel` is an
// optional Uint8 selection (0..255) that every operation respects.
import { boxBlur } from './heightmap.js';

export const blank = (w, h, rgba = [0, 0, 0, 0]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  if (rgba.some(Boolean)) for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { w, h, data };
};
export const clone = (img) => ({ w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) });

// Blend `out` back over `img` by selection strength.
function within(img, out, sel) {
  if (sel) for (let i = 0; i < sel.length; i++) {
    const k = sel[i] / 255;
    if (k < 1) for (let c = 0; c < 4; c++) out.data[i * 4 + c] = img.data[i * 4 + c] + (out.data[i * 4 + c] - img.data[i * 4 + c]) * k;
  }
  return out;
}

/**
 * One brush dab at (cx,cy), changing `img` in place.
 * mode: paint | erase | dodge | burn | blur | clone
 */
export function dab(img, cx, cy, { mode = 'paint', size = 20, hardness = 0.7, opacity = 1, color = [0, 0, 0], source = null, offset = [0, 0], sel = null }) {
  const { w, h, data } = img, r = Math.max(0.5, size / 2);
  const src = mode === 'blur' ? clone(img).data : source?.data;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
      const d = Math.hypot(x - cx, y - cy) / r;
      if (d > 1) continue;
      const soft = d <= hardness ? 1 : 1 - (d - hardness) / (1 - hardness + 1e-6);
      const p = y * w + x, i = p * 4, k = soft * opacity * (sel ? sel[p] / 255 : 1);
      if (k <= 0) continue;
      if (mode === 'paint') {
        const a = data[i + 3] / 255, na = k + a * (1 - k);
        for (let c = 0; c < 3; c++) data[i + c] = (color[c] * k + data[i + c] * a * (1 - k)) / na;
        data[i + 3] = na * 255;
      } else if (mode === 'erase') data[i + 3] *= 1 - k;
      else if (mode === 'dodge') for (let c = 0; c < 3; c++) data[i + c] += (255 - data[i + c]) * k * 0.25;
      else if (mode === 'burn') for (let c = 0; c < 3; c++) data[i + c] *= 1 - k * 0.25;
      else if (mode === 'clone') {
        const sx = Math.round(x + offset[0]), sy = Math.round(y + offset[1]);
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        for (let c = 0; c < 4; c++) data[i + c] += (src[(sy * w + sx) * 4 + c] - data[i + c]) * k;
      } else if (mode === 'blur') {
        const sum = [0, 0, 0, 0];
        let n = 0;
        for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++)
          for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++, n++) for (let c = 0; c < 4; c++) sum[c] += src[(v * w + u) * 4 + c];
        for (let c = 0; c < 4; c++) data[i + c] += (sum[c] / n - data[i + c]) * k;
      }
    }
  return img;
}

// Spot healing: rebuild a round blemish by spreading the surrounding pixels inwards.
export function heal(img, cx, cy, size, sel = null) {
  const { w, h, data } = img, r = size / 2, inside = [];
  for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(h - 2, cy + r); y++)
    for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(w - 2, cx + r); x++)
      if (Math.hypot(x - cx, y - cy) <= r && (!sel || sel[y * w + x])) inside.push((y * w + x) * 4);
  for (let pass = 0; pass < Math.min(400, size * 6); pass++)
    for (const i of inside)
      for (let c = 0; c < 3; c++) data[i + c] = (data[i - 4 + c] + data[i + 4 + c] + data[i - w * 4 + c] + data[i + w * 4 + c]) / 4 + 0.01;
  return img;
}

export function selectShape(w, h, kind, pts) {
  const sel = new Uint8Array(w * h);
  const [[x0, y0], [x1, y1] = [0, 0]] = pts;
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    if (kind === 'lasso') {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
        if (ay > yc !== by > yc) xs.push(ax + ((yc - ay) * (bx - ax)) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) sel.fill(255, y * w + Math.max(0, Math.round(xs[i])), y * w + Math.min(w, Math.round(xs[i + 1])));
    } else {
      for (let x = 0; x < w; x++) {
        const xc = x + 0.5;
        const hit = kind === 'ellipse'
          ? ((xc - (x0 + x1) / 2) / (Math.abs(x1 - x0) / 2 || 1)) ** 2 + ((yc - (y0 + y1) / 2) / (Math.abs(y1 - y0) / 2 || 1)) ** 2 <= 1
          : xc >= Math.min(x0, x1) && xc <= Math.max(x0, x1) && yc >= Math.min(y0, y1) && yc <= Math.max(y0, y1);
        if (hit) sel[y * w + x] = 255;
      }
    }
  }
  return sel;
}

// Magic wand: connected pixels within `tolerance` of the clicked colour.
export function wand(img, x, y, tolerance = 32, contiguous = true) {
  const { w, h, data } = img, sel = new Uint8Array(w * h);
  const start = (Math.round(y) * w + Math.round(x)) * 4;
  const like = (p) => Math.max(...[0, 1, 2, 3].map((c) => Math.abs(data[p * 4 + c] - data[start + c]))) <= tolerance;
  if (!contiguous) { for (let p = 0; p < w * h; p++) if (like(p)) sel[p] = 255; return sel; }
  const stack = [start / 4];
  sel[start / 4] = 255;
  while (stack.length) {
    const p = stack.pop(), px = p % w, py = (p / w) | 0;
    for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1])
      if (q >= 0 && !sel[q] && like(q)) { sel[q] = 255; stack.push(q); }
  }
  return sel;
}

export const invertSelection = (sel) => sel.map((v) => 255 - v);

export function fill(img, color, sel = null) {
  return within(img, blank(img.w, img.h, [...color, 255]), sel);
}

export function gradient(img, a, b, from, to, sel = null) {
  const out = clone(img), dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / L));
      out.data.set([0, 1, 2].map((c) => from[c] + (to[c] - from[c]) * t).concat(255), (y * img.w + x) * 4);
    }
  return within(img, out, sel);
}

// Smooth curve through the control points, as a 256 entry lookup table.
export function curveLut(points) {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  return Uint8ClampedArray.from({ length: 256 }, (_, x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p.at(-1)[0]) return p.at(-1)[1];
    const i = p.findIndex((q) => q[0] >= x) - 1;
    const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(p.length - 1, i + 2)]];
    const t = (x - b[0]) / (c[0] - b[0]);
    return 0.5 * (2 * b[1] + (c[1] - a[1]) * t + (2 * a[1] - 5 * b[1] + 4 * c[1] - d[1]) * t * t + (3 * b[1] - a[1] - 3 * c[1] + d[1]) * t ** 3);
  });
}

const grey = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

export const ADJUSTMENTS = {
  brightness: { name: 'Brightness / Contrast', params: [['brightness', -100, 100, 0], ['contrast', -100, 100, 0]] },
  levels: { name: 'Levels', params: [['black', 0, 254, 0], ['midtones', 0.2, 3, 1], ['white', 1, 255, 255]] },
  curves: { name: 'Curves', params: [['shadows', 0, 255, 64], ['middle', 0, 255, 128], ['highlights', 0, 255, 192]] },
  hue: { name: 'Hue / Saturation', params: [['hue', -180, 180, 0], ['saturation', -100, 100, 0]] },
  threshold: { name: 'Threshold', params: [['level', 1, 254, 128]] },
  posterize: { name: 'Posterize', params: [['levels', 2, 16, 4]] },
  blur: { name: 'Gaussian Blur', params: [['radius', 0, 20, 2]] },
  sharpen: { name: 'Unsharp Mask', params: [['amount', 0, 3, 1], ['radius', 1, 12, 2]] },
  noise: { name: 'Reduce Noise', params: [['strength', 1, 3, 1]] },
  edges: { name: 'Find Edges', params: [['amount', 0.5, 6, 2]] },
  invert: { name: 'Invert', params: [] },
  desaturate: { name: 'Desaturate', params: [] },
};

export function adjust(img, type, p = {}, sel = null) {
  const { w, h } = img, out = clone(img), d = out.data;
  const map = (fn) => { for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = fn(d[i + c]); };
  const planes = () => [0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => img.data[i * 4 + c]));
  if (type === 'brightness') {
    const k = (100 + p.contrast) / Math.max(1, 100 - p.contrast);
    map((v) => (v - 128) * k + 128 + p.brightness * 1.27);
  } else if (type === 'levels') map((v) => 255 * Math.max(0, Math.min(1, (v - p.black) / Math.max(1, p.white - p.black))) ** (1 / p.midtones));
  else if (type === 'curves') { const lut = curveLut([[0, 0], [64, p.shadows], [128, p.middle], [192, p.highlights], [255, 255]]); map((v) => lut[v]); }
  else if (type === 'invert') map((v) => 255 - v);
  else if (type === 'posterize') { const n = Math.round(p.levels) - 1; map((v) => (Math.round((v / 255) * n) / n) * 255); }
  else if (type === 'threshold' || type === 'desaturate') for (let i = 0; i < d.length; i += 4) { const g = grey(d, i); d[i] = d[i + 1] = d[i + 2] = type === 'threshold' ? (g >= p.level ? 255 : 0) : g; }
  else if (type === 'hue') {
    const a = (p.hue * Math.PI) / 180, s = 1 + p.saturation / 100, cos = Math.cos(a), sin = Math.sin(a);
    for (let i = 0; i < d.length; i += 4) {
      // Rotate and scale the colour part in YIQ, leaving brightness alone.
      const [r, g, b] = [d[i], d[i + 1], d[i + 2]], y = grey(d, i);
      const I = 0.596 * r - 0.274 * g - 0.322 * b, Q = 0.211 * r - 0.523 * g + 0.312 * b;
      const I2 = (I * cos - Q * sin) * s, Q2 = (I * sin + Q * cos) * s;
      d.set([y + 0.956 * I2 + 0.621 * Q2, y - 0.272 * I2 - 0.647 * Q2, y - 1.106 * I2 + 1.703 * Q2], i);
    }
  } else if (type === 'blur' || type === 'sharpen') {
    planes().forEach((src, c) => {
      const low = boxBlur(src, w, h, p.radius);
      for (let i = 0; i < w * h; i++) d[i * 4 + c] = type === 'blur' ? low[i] : src[i] + (src[i] - low[i]) * p.amount;
    });
  } else if (type === 'noise') {
    const r = Math.round(p.strength), near = [];
    planes().forEach((src, c) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        near.length = 0;
        for (let v = Math.max(0, y - r); v <= Math.min(h - 1, y + r); v++) for (let u = Math.max(0, x - r); u <= Math.min(w - 1, x + r); u++) near.push(src[v * w + u]);
        near.sort((a, b) => a - b);
        d[(y * w + x) * 4 + c] = near[near.length >> 1];
      }
    });
  } else if (type === 'edges') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = (u, v) => grey(img.data, (Math.min(h - 1, Math.max(0, v)) * w + Math.min(w - 1, Math.max(0, u))) * 4);
      const e = Math.hypot(at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1)) * p.amount;
      d.set([255 - e, 255 - e, 255 - e], (y * w + x) * 4);
    }
  }
  return within(img, out, sel);
}

const BLEND = {
  normal: (a, b) => b,
  multiply: (a, b) => (a * b) / 255,
  screen: (a, b) => 255 - ((255 - a) * (255 - b)) / 255,
  overlay: (a, b) => (a < 128 ? (2 * a * b) / 255 : 255 - (2 * (255 - a) * (255 - b)) / 255),
  darken: Math.min,
  lighten: Math.max,
};
export const BLEND_MODES = Object.keys(BLEND);

// Flatten layers [{img, visible, opacity, blend, x, y}] bottom-up onto a w × h canvas.
export function composite(w, h, layers) {
  const out = blank(w, h), d = out.data;
  for (const l of layers) {
    if (!l.visible) continue;
    const fn = BLEND[l.blend] ?? BLEND.normal, { img } = l, ox = Math.round(l.x ?? 0), oy = Math.round(l.y ?? 0);
    for (let y = Math.max(0, oy); y < Math.min(h, oy + img.h); y++)
      for (let x = Math.max(0, ox); x < Math.min(w, ox + img.w); x++) {
        const i = (y * w + x) * 4, j = ((y - oy) * img.w + (x - ox)) * 4;
        const sa = (img.data[j + 3] / 255) * (l.opacity ?? 1);
        if (!sa) continue;
        const da = d[i + 3] / 255, na = sa + da * (1 - sa);
        for (let c = 0; c < 3; c++) {
          const mixed = (1 - da) * img.data[j + c] + da * fn(d[i + c], img.data[j + c]);
          d[i + c] = (mixed * sa + d[i + c] * da * (1 - sa)) / na;
        }
        d[i + 3] = na * 255;
      }
  }
  return out;
}

export function flip(img, axis) {
  const out = blank(img.w, img.h);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const i = (y * img.w + x) * 4, j = ((axis === 'y' ? img.h - 1 - y : y) * img.w + (axis === 'x' ? img.w - 1 - x : x)) * 4;
    out.data.set(img.data.subarray(j, j + 4), i);
  }
  return out;
}

export function rotate90(img) {
  const out = blank(img.h, img.w);
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const j = ((img.h - 1 - x) * img.w + y) * 4;
    out.data.set(img.data.subarray(j, j + 4), (y * out.w + x) * 4);
  }
  return out;
}

export function crop(img, x, y, w, h) {
  const out = blank(w, h);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const sx = x + u, sy = y + v;
    if (sx >= 0 && sy >= 0 && sx < img.w && sy < img.h) out.data.set(img.data.subarray((sy * img.w + sx) * 4, (sy * img.w + sx) * 4 + 4), (v * w + u) * 4);
  }
  return out;
}
