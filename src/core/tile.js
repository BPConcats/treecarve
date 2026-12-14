// Jobs bigger than the bed are split into tiles; slide the stock over between tiles.
export function clipPaths(paths, x0, y0, x1, y1) {
  const out = [];
  const inBox = (p) => p[0] >= x0 - 1e-9 && p[0] <= x1 + 1e-9 && p[1] >= y0 - 1e-9 && p[1] <= y1 + 1e-9;
  for (const { pts } of paths) {
    if (pts.length === 1) { if (inBox(pts[0])) out.push({ pts }); continue; }
    let cur = [];
    const flush = () => { if (cur.length > 1) out.push({ pts: cur }); cur = []; };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      let t0 = 0, t1 = 1, ok = true;
      for (const [p, q] of [[a[0] - b[0], a[0] - x0], [b[0] - a[0], x1 - a[0]], [a[1] - b[1], a[1] - y0], [b[1] - a[1], y1 - a[1]]]) {
        if (Math.abs(p) < 1e-12) { if (q < 0) ok = false; continue; }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
      }
      if (!ok || t0 > t1) { flush(); continue; }
      const at = (t) => a.map((v, k) => v + (b[k] - v) * t);
      if (t0 > 0) flush();
      if (!cur.length) cur.push(at(t0));
      cur.push(at(t1));
      if (t1 < 1) flush();
    }
    flush();
  }
  return out;
}

export function tiles(stock, bedX, bedY) {
  const nx = Math.max(1, Math.ceil(stock.w / bedX - 1e-9)), ny = Math.max(1, Math.ceil(stock.h / bedY - 1e-9));
  const w = stock.w / nx, h = stock.h / ny, list = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) list.push({ col: i + 1, row: j + 1, x0: i * w, y0: j * h, x1: (i + 1) * w, y1: (j + 1) * h });
  return list;
}
