// Photo understanding with two open models: Silueta (which pixels are the subject)
// and Depth Anything V2 Small (how near each pixel is). Runs offline with ONNX Runtime.
import path from 'node:path';

export const MODELS = {
  cutout: {
    file: 'silueta.onnx', size: 44173029, sha256: '75da6c8d2f8096ec743d071951be73b4a8bc7b3e51d9a6625d63644f90ffeedb',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx',
  },
  depth: {
    file: 'depth_anything_v2_vits.onnx', size: 99373606, sha256: 'd2b11a11c1d4a12b47608fa65a17ee9a4c605b55ee1730c8e3b526304f2562be',
    url: 'https://github.com/fabio-sim/Depth-Anything-ONNX/releases/download/v2.0.0/depth_anything_v2_vits.onnx',
  },
};

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

// Bilinear sample of a single channel stored every `stride` values.
function sample(d, w, h, x, y, stride = 1, c = 0) {
  x = Math.min(w - 1, Math.max(0, x));
  y = Math.min(h - 1, Math.max(0, y));
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const at = (i, j) => d[(j * w + i) * stride + c];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

// RGBA image -> normalised planar tensor. map() turns a model pixel into an image pixel.
function tensor(rgba, w, h, size, map) {
  const out = new Float32Array(3 * size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) v += sample(rgba, w, h, ...map(x + ox, y + oy), 4, c);
        out[c * size * size + y * size + x] = (v / 4 / 255 - MEAN[c]) / STD[c];
      }
  return out;
}

function normalise(a) {
  let lo = Infinity, hi = -Infinity;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return Float32Array.from(a, (v) => (v - lo) / (hi - lo || 1));
}

export async function createAnalyzer(folder) {
  const ort = (await import('onnxruntime-node')).default ?? (await import('onnxruntime-node'));
  const load = (m) => ort.InferenceSession.create(path.join(folder, m.file));
  const cut = await load(MODELS.cutout), depth = await load(MODELS.depth);
  const run = async (session, data, size) => {
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, size, size]) });
    return out[session.outputNames[0]].data.slice(0, size * size);
  };

  return async function analyze({ w, h, rgba, box = [0, 0, 1, 1] }, step = () => {}) {
    step('Finding the subject');
    const S = 320;
    // A chosen subject box: the cut-out model only looks inside it.
    const [bx, by, bw, bh] = [box[0] * w, box[1] * h, Math.max(2, box[2] * w), Math.max(2, box[3] * h)];
    // Keep the proportions: squashing a tall close-up into a square confuses the model.
    const cs = Math.max(bw, bh), cx = bx - (cs - bw) / 2, cy = by - (cs - bh) / 2;
    const m = normalise(await run(cut, tensor(rgba, w, h, S, (x, y) => [cx + (x * cs) / S - 0.5, cy + (y * cs) / S - 0.5]), S));
    step('Measuring depth');
    // The depth model wants a square, so pad by repeating the edge pixels.
    const D = 518, side = Math.max(w, h), px = (side - w) / 2, py = (side - h) / 2;
    const d = normalise(await run(depth, tensor(rgba, w, h, D, (x, y) => [(x * side) / D - px - 0.5, (y * side) / D - py - 0.5]), D));

    const n = w * h, outD = new Float32Array(n), outM = new Float32Array(n);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const inside = x + 0.5 >= bx && x + 0.5 <= bx + bw && y + 0.5 >= by && y + 0.5 <= by + bh;
        outM[i] = inside ? sample(m, S, S, ((x + 0.5 - cx) * S) / cs - 0.5, ((y + 0.5 - cy) * S) / cs - 0.5) : 0;
        outD[i] = sample(d, D, D, ((x + px + 0.5) * D) / side - 0.5, ((y + py + 0.5) * D) / side - 0.5);
      }
    dropFarPixels(outM, outD);
    return { w, h, depth: outD, mask: outM };
  };
}

// Things far behind the subject (a lamp above a head) are not part of it.
export function dropFarPixels(mask, depth) {
  const near = [];
  for (let i = 0; i < mask.length; i += 7) if (mask[i] > 0.5) near.push(depth[i]);
  if (!near.length) return;
  near.sort((a, b) => a - b);
  const limit = near[near.length >> 1] * 0.5;
  for (let i = 0; i < mask.length; i++) if (depth[i] < limit) mask[i] = 0;
}
