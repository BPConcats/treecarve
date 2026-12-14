// Subject cut-out and "inflated" form, so a portrait stands proud of a sunken background.
import { boxBlur } from './heightmap.js';

function kmeans(samples, k = 6, rounds = 8) {
  const centres = Array.from({ length: k }, (_, i) => samples[Math.floor(((i + 0.5) * samples.length) / k)].slice());
  for (let r = 0; r < rounds; r++) {
    const sum = centres.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      let best = 0, bd = Infinity;
      centres.forEach((c, i) => { const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2; if (d < bd) { bd = d; best = i; } });
      for (let j = 0; j < 3; j++) sum[best][j] += s[j];
      sum[best][3]++;
    }
    sum.forEach((s, i) => { if (s[3]) centres[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return centres;
}

// Keep the biggest blob and fill any holes inside it.
export function cleanMask(mask, w, h) {
  const label = new Int32Array(w * h), stack = [];
  const flood = (start, value, id) => {
    let n = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p / w) | 0;
      n++;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
        if (q >= 0 && !label[q] && mask[q] === value) { label[q] = id; stack.push(q); }
    }
    return n;
  };
  let id = 0, best = 0, bestN = 0;
  for (let i = 0; i < w * h; i++) if (mask[i] && !label[i]) { const n = flood(i, 1, ++id); if (n > bestN) { bestN = n; best = id; } }
  const keep = Uint8Array.from(label, (l) => (l === best && best ? 1 : 0));
  // Holes are background that cannot be reached from the top or sides.
  mask.set(keep);
  label.fill(0);
  for (let x = 0; x < w; x++) if (!mask[x] && !label[x]) flood(x, 0, 1);
  for (let y = 0; y < h; y++) for (const i of [y * w, y * w + w - 1]) if (!mask[i] && !label[i]) flood(i, 0, 1);
  return Uint8Array.from(mask, (m, i) => (m || !label[i] ? 1 : 0));
}

// img: {w,h,data (gray), rgb (RGBA bytes)}. strength 0..1: higher trims more background.
export function segmentSubject(img, strength = 0.5) {
  const { w, h, rgb, data } = img;
  const px = (x, y) => { const o = (y * w + x) * 4; return [rgb[o], rgb[o + 1], rgb[o + 2]]; };
  const bg = [], fg = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const u = x / w, v = y / h;
    if (v < 0.07 || ((u < 0.06 || u > 0.94) && v < 0.6)) bg.push(px(x, y));
    else if (((u - 0.5) / 0.16) ** 2 + ((v - 0.44) / 0.2) ** 2 < 1 || ((u - 0.5) / 0.22) ** 2 + ((v - 0.9) / 0.1) ** 2 < 1) fg.push(px(x, y));
  }
  const cb = kmeans(bg), cf = kmeans(fg);
  const near = (p, set) => Math.sqrt(Math.min(...set.map((c) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2)));
  // Portrait backgrounds are usually soft focus, so sharpness is a useful clue.
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    grad[i] = Math.abs(data[i + 1] - data[i - 1]) + Math.abs(data[i + w] - data[i - w]);
  }
  const sharp = boxBlur(grad, w, h, Math.max(2, w / 50), 2);
  const sorted = Float32Array.from(sharp).sort();
  const hi = sorted[Math.floor(sorted.length * 0.85)] || 1;
  const score = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = px(x, y), db = near(p, cb), df = near(p, cf);
    const u = x / w - 0.5, v = y / h;
    const prior = Math.max(0, 1 - (u / (v > 0.7 ? 0.55 : 0.34)) ** 2) * (v < 0.12 ? v / 0.12 : 1);
    score[i] = 0.45 * (db / (db + df + 1e-6)) + 0.25 * Math.min(1, sharp[i] / hi) + 0.3 * prior;
  }
  const soft = boxBlur(score, w, h, Math.max(1, w / 130), 2);
  const t = 0.3 + 0.35 * strength;
  const mask = cleanMask(Uint8Array.from(soft, (s) => (s > t ? 1 : 0)), w, h);
  const round = boxBlur(Float32Array.from(mask), w, h, Math.max(1, w / 90), 2);
  return Uint8Array.from(round, (s) => (s > 0.5 ? 1 : 0));
}

// Pillow-shaped height from the outline: 0 at the edge, 1 beyond `radius` pixels inside.
export function dome(mask, w, h, radius) {
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 1e9 : 0;
  const sweep = (from, to, step, sx) => {
    for (let y = from; y !== to; y += step)
      for (let x = sx > 0 ? 0 : w - 1; x >= 0 && x < w; x += sx) {
        const i = y * w + x;
        if (!d[i]) continue;
        const relax = (dx, dy, cost) => {
          const a = x + dx, b = y + dy;
          // The bottom edge is where the photo was cropped, not an outline.
          if (b >= h) return;
          const v = a < 0 || b < 0 || a >= w ? radius : d[b * w + a] + cost;
          if (v < d[i]) d[i] = v;
        };
        relax(-sx, 0, 1); relax(0, -step, 1); relax(-sx, -step, 1.414); relax(sx, -step, 1.414);
      }
  };
  sweep(0, h, 1, 1);
  sweep(h - 1, -1, -1, -1);
  return Float32Array.from(d, (v) => { const t = Math.min(1, v / radius); return Math.sqrt(1 - (1 - t) * (1 - t)); });
}
