// Bitmap -> outlines by walking the boundary between dark and light pixels.
export function traceBitmap(img, threshold = 0.5, minArea = 8) {
  const { w, h, data } = img;
  const dark = (x, y) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] < threshold;
  const edges = new Map();
  const add = (a, b) => { const k = a.join(); if (!edges.has(k)) edges.set(k, []); edges.get(k).push(b); };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!dark(x, y)) continue;
      if (!dark(x, y - 1)) add([x, y], [x + 1, y]);
      if (!dark(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
      if (!dark(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
      if (!dark(x - 1, y)) add([x, y + 1], [x, y]);
    }
  const loops = [];
  for (const [key, list] of edges) {
    while (list.length) {
      const loop = [key.split(',').map(Number)];
      let next = list.pop();
      while (next && next.join() !== key) {
        loop.push(next);
        next = edges.get(next.join())?.pop();
      }
      let area = 0;
      for (let i = 0; i < loop.length; i++) { const a = loop[i], b = loop[(i + 1) % loop.length]; area += a[0] * b[1] - b[0] * a[1]; }
      // Midpoints of each unit step turn the staircase into smooth diagonals.
      if (Math.abs(area / 2) >= minArea) loops.push(loop.map((p, i) => { const q = loop[(i + 1) % loop.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; }));
    }
  }
  return loops;
}
