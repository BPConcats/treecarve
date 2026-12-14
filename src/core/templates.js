// Ready-made starting projects for common carvings. Coordinates in mm, y up.
const circle = (cx, cy, r, n = 120) => ({ closed: true, pts: Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)]) });
export function roundRect(x, y, w, h, r) {
  const pts = [];
  for (const [cx, cy, a] of [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]])
    for (let i = 0; i <= 10; i++) { const t = ((a + i * 9) * Math.PI) / 180; pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
  return { closed: true, pts };
}
const line = (...pts) => ({ closed: false, pts });
const star = (cx, cy, r) => ({ closed: true, pts: Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + (i * Math.PI) / 5, k = i % 2 ? r * 0.45 : r; return [cx + k * Math.cos(a), cy + k * Math.sin(a)]; }) });
const op = (type, name, tool, shapes, params) => ({ type, name, tool, shapes, params });

export const TEMPLATES = {
  coaster: { name: 'Dished coaster', stock: { w: 100, h: 100, t: 12 }, ops: () => [
    op('pocket', 'Dish', 'flat-3175', [circle(50, 50, 38)], { depth: 2 }),
    op('chamfer', 'Bevel the rim', 'v-90', [circle(50, 50, 45)], { width: 1 }),
    op('profile', 'Cut out', 'flat-3175', [circle(50, 50, 45)], { depth: 12, side: 'outside', tabs: 4 })] },
  board: { name: 'Cutting board juice groove', stock: { w: 170, h: 95, t: 18 }, ops: () => [
    op('engrave', 'Juice groove', 'ball-3175', [roundRect(9, 9, 152, 77, 12)], { depth: 2.4 })] },
  tray: { name: 'Two-part tray', stock: { w: 160, h: 90, t: 18 }, ops: () => [
    op('pocket', 'Compartments', 'flat-3175', [roundRect(8, 8, 90, 74, 8), roundRect(104, 8, 48, 74, 8)], { depth: 10 })] },
  sign: { name: 'Hanging plaque with fluting', stock: { w: 160, h: 90, t: 18 }, ops: () => [
    op('texture', 'Rippled panel', 'ball-3175', [roundRect(20, 24, 120, 42, 6)], { depth: 0.8 }),
    op('flute', 'Flutes', 'ball-3175', [line([20, 13], [140, 13]), line([20, 77], [140, 77])], { depth: 2 }),
    op('keyhole', 'Hanging slot (cut from the back)', 'keyhole', [line([80, 55], [80, 68])], { depth: 7, on: false })] },
  inlay: { name: 'Star inlay', stock: { w: 100, h: 90, t: 12 }, ops: () => [
    op('inlayPocket', 'Inlay pocket (base wood)', 'flat-1', [star(50, 45, 30)], { depth: 2.5 }),
    op('inlayPiece', 'Inlay piece (swap to contrast wood)', 'flat-1', [star(50, 45, 30)], { depth: 3, tabs: 3, on: false })] },
  cribbage: { name: 'Peg game board', stock: { w: 170, h: 70, t: 15 }, ops: () => [
    op('drill', 'Peg holes', 'drill-3', Array.from({ length: 36 }, (_, i) => circle(12 + (i % 18) * 8.6, 25 + Math.floor(i / 18) * 20, 1.5, 12)), { depth: 7 }),
    op('chamfer', 'Bevel the edge', 'v-90', [roundRect(4, 4, 162, 62, 6)], { width: 1.2 })] },
  pcb: { name: 'PCB isolation (simple LED board)', stock: { w: 60, h: 40, t: 1.6 }, material: 'pcb', ops: () => [
    op('isolation', 'Isolate copper', 'v-30', [circle(12, 20, 4), circle(48, 20, 4), roundRect(20, 17, 18, 6, 1)], { depth: 0.1, passes: 3 })] },
};
