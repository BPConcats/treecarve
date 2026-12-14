import test from 'node:test';
import assert from 'node:assert/strict';
import { applyKerf, innerFirst, rotaryScale, toolSeconds, jobCost, bitHours, homography, project } from '../src/core/shop.js';
import { laserGcode, laserFrame } from '../src/core/laser.js';

const sq = (x, y, s) => ({ closed: true, pts: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]] });
const span = (pts) => Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));

test('kerf grows the outline, shrinks the hole and leaves open lines', () => {
  const open = { closed: false, pts: [[0, 0], [1, 1]] };
  const out = applyKerf([sq(0, 0, 40), sq(10, 10, 20), open], 0.2);
  assert.equal(out.length, 3);
  const widths = out.filter((s) => s.closed).map((s) => span(s.pts)).sort((a, b) => a - b);
  assert.ok(Math.abs(widths[0] - 19.8) < 0.01 && Math.abs(widths[1] - 40.2) < 0.01, String(widths));
});

test('inner shapes are cut before the shapes around them', () => {
  const outer = sq(0, 0, 50), mid = sq(5, 5, 30), inner = sq(10, 10, 5);
  assert.deepEqual(innerFirst([outer, inner, mid]), [inner, mid, outer]);
});

test('rotary stretches Y and keeps the surface speed', () => {
  const k = rotaryScale({ on: true, perTurn: 80, diameter: 80 });
  assert.ok(Math.abs(k - 1 / Math.PI) < 1e-9);
  assert.equal(rotaryScale({ on: false, perTurn: 80, diameter: 80 }), 1);
  const layer = { name: 'a', kind: 'line', speed: 900, power: 50, paths: [{ pts: [[0, 0, 1], [0, 31.416, 1], [10, 31.416, 1]] }] };
  const code = laserGcode([layer], { yScale: k }).join('\n');
  assert.match(code, /Y10 S500 F286/);
  assert.match(code, /X10 Y10 S500 F900/);
  assert.match(laserFrame({ min: [0, 0], max: [10, 31.416] }, { yScale: k }).join('\n'), /G1 Y10\n/);
});

test('bit time, cost and wear add up', () => {
  const t = toolSeconds(['(TOOL A)', 'G1 X100 F100', '(PAUSE)', 'M6 (TOOL B)', 'G1 X100 F100']);
  assert.ok(t.A > 0 && Math.abs(t.A - t.B) < 1e-6);
  assert.equal(jobCost({ type: 'carve', seconds: 1800, material: 4 }, { carve: 10, laser: 2 }), 9);
  const jobs = [{ start: 100, seconds: 7200, tools: { A: 1, B: 3 } }];
  assert.deepEqual(bitHours(jobs), { A: 0.5, B: 1.5 });
  assert.deepEqual(bitHours(jobs, { B: 200 }), { A: 0.5 });
});

test('homography maps the clicked corners onto the stock', () => {
  const from = [[12, 90], [210, 95], [180, 20], [40, 15]], to = [[0, 0], [150, 0], [150, 95], [0, 95]];
  const h = homography(from, to);
  from.forEach((p, i) => project(h, p).forEach((v, k) => assert.ok(Math.abs(v - to[i][k]) < 1e-6)));
  assert.equal(homography([[0, 0], [1, 1], [2, 2], [3, 3]], to), null);
});
