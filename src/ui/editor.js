// Vector editor built on paper.js. Project units are millimetres, y down; the stock is (0,0)-(w,h).
import paper from 'paper/dist/paper-core';
import { parse as parseFont } from 'opentype.js';
import { toRegion, offsetRegion } from '../core/cam.js';

const ACCENT = '#00ae42';
const INK = '#20252b';

export function createEditor(canvas, { onChange, onSelect, onTool }) {
  const scope = new paper.PaperScope();
  scope.setup(canvas);
  const { project, view } = scope;
  scope.settings.handleSize = 8;
  const artBase = project.activeLayer;
  const under = new scope.Layer({ name: '__under' });
  const over = new scope.Layer({ name: '__over' });
  under.sendToBack();
  artBase.name = 'Layer 1';
  artBase.activate();

  let stock = { w: 150, h: 150 }, tool = 'select', snap = false, grid = 5, uid = 1;
  let undo = [], redo = [], drag = null, pen = null, clip = [], space = false, frames = [], photo = null;
  const art = () => project.layers.filter((l) => !l.name?.startsWith('__'));
  const items = () => art().flatMap((l) => (l.visible && !l.locked ? l.children.filter((c) => c.visible && !c.locked) : []));
  const selected = () => items().filter((i) => i.selected || i.data.sel);
  const px = (n) => n / view.zoom;
  const snapPt = (p) => (snap ? new scope.Point(Math.round(p.x / grid) * grid, Math.round(p.y / grid) * grid) : p);

  function style(item) {
    item.strokeColor = INK;
    item.strokeWidth = 1.25;
    item.strokeScaling = false;
    item.fillColor = item.closed === false ? null : new scope.Color(0.13, 0.15, 0.17, 0.1);
    if (item instanceof scope.Group) item.children.forEach(style);
    if (item instanceof scope.CompoundPath) item.fillRule = 'evenodd';
    return item;
  }
  function tag(item) {
    item.data.id ||= `s${Date.now().toString(36)}${uid++}`;
    return item;
  }
  const finish = (item) => { tag(style(item)); return item; };

  const serialise = () => JSON.stringify(art().map((l) => ({ name: l.name, visible: l.visible, locked: l.locked, items: l.children.map((c) => c.exportJSON()) })));
  function restore(json) {
    const data = JSON.parse(json);
    art().forEach((l) => l.remove());
    for (const l of data) {
      const layer = new scope.Layer({ name: l.name });
      layer.insertBelow(over);
      for (const j of l.items) layer.importJSON(j);
      layer.visible = l.visible;
      layer.locked = l.locked;
    }
    art().at(-1)?.activate();
  }
  let state = serialise();
  function commit() {
    const next = serialise();
    if (next !== state) { undo.push(state); if (undo.length > 80) undo.shift(); redo = []; state = next; }
    refresh();
    onChange?.(state);
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(state);
    state = from.pop();
    restore(state);
    refresh();
    onChange?.(state);
  }

  function selectionBounds(list = selected()) {
    return list.length ? list.map((i) => i.bounds).reduce((a, b) => a.unite(b)) : null;
  }
  function info() {
    const list = selected(), b = selectionBounds(list);
    return {
      ids: list.map((i) => i.data.id), count: list.length,
      x: b ? b.left : 0, y: b ? stock.h - b.bottom : 0, w: b ? b.width : 0, h: b ? b.height : 0,
      layers: art().map((l) => ({ name: l.name, visible: l.visible, locked: l.locked, count: l.children.length, active: l === project.activeLayer })).reverse(),
      shapes: items().length, canUndo: undo.length > 0, canRedo: redo.length > 0, zoom: view.zoom,
    };
  }

  const HANDLES = [['topLeft', 'bottomRight'], ['topCenter', 'bottomCenter'], ['topRight', 'bottomLeft'], ['rightCenter', 'leftCenter'], ['bottomRight', 'topLeft'], ['bottomCenter', 'topCenter'], ['bottomLeft', 'topRight'], ['leftCenter', 'rightCenter']];
  function refresh() {
    over.removeChildren();
    items().forEach((i) => { i.selected = false; i.fullySelected = false; });
    const list = items().filter((i) => i.data.sel);
    if (tool === 'node') list.forEach((i) => { i.fullySelected = true; });
    else list.forEach((i) => { i.selected = false; });
    const b = selectionBounds(list);
    if (b && tool === 'select') {
      const opts = { strokeColor: ACCENT, strokeWidth: 1, strokeScaling: false, parent: over };
      list.forEach((i) => Object.assign(i.clone({ insert: false }), { fillColor: null, parent: over, strokeColor: ACCENT, strokeWidth: 1.5 }));
      new scope.Path.Rectangle({ rectangle: b, ...opts, dashArray: [px(4), px(3)] }).strokeScaling = true;
      over.lastChild.strokeWidth = px(1);
      for (const [h] of HANDLES)
        new scope.Path.Rectangle({ center: b[h], size: px(8), fillColor: 'white', ...opts, data: { handle: h } });
      const top = b.topCenter;
      new scope.Path.Line({ from: top, to: top.subtract([0, px(22)]), ...opts });
      new scope.Path.Circle({ center: top.subtract([0, px(22)]), radius: px(5), fillColor: 'white', ...opts, data: { handle: 'rotate' } });
    }
    onSelect?.(info());
    view.update();
  }

  function background() {
    under.removeChildren();
    const { w, h } = stock;
    new scope.Path.Rectangle({ rectangle: [0, 0, w, h], fillColor: '#e9d3ac', parent: under });
    if (photo) {
      const r = new scope.Raster({ source: photo, parent: under });
      r.onLoad = () => { r.bounds = new scope.Rectangle(0, 0, w, h); view.update(); };
    }
    const every = w > 400 ? 50 : 10;
    for (let x = 0; x <= w; x += every) new scope.Path.Line({ from: [x, 0], to: [x, h], strokeColor: new scope.Color(0.35, 0.22, 0.08, x % 50 ? 0.12 : 0.25), strokeWidth: 1, strokeScaling: false, parent: under });
    for (let y = h; y >= 0; y -= every) new scope.Path.Line({ from: [0, y], to: [w, y], strokeColor: new scope.Color(0.35, 0.22, 0.08, (h - y) % 50 ? 0.12 : 0.25), strokeWidth: 1, strokeScaling: false, parent: under });
    for (const f of frames) {
      const rect = new scope.Rectangle(f.x, h - f.y - f.h, f.w, f.h);
      if (f.src) {
        const r = new scope.Raster({ source: f.src, parent: under });
        r.onLoad = () => { r.bounds = rect; r.opacity = 0.85; view.update(); };
      }
      new scope.Path.Rectangle({ rectangle: rect, strokeColor: '#1668c4', strokeWidth: 1, strokeScaling: false, dashArray: [3, 2], parent: under });
    }
    new scope.Path.Circle({ center: [0, h], radius: px(6), fillColor: ACCENT, parent: under });
    for (const [to, color] of [[[px(34), h], '#e5484d'], [[0, h - px(34)], '#30a46c']])
      new scope.Path.Line({ from: [0, h], to, strokeColor: color, strokeWidth: 2, strokeScaling: false, parent: under });
    view.update();
  }

  function fit() {
    view.zoom = Math.min((view.viewSize.width - 80) / stock.w, (view.viewSize.height - 80) / stock.h);
    view.center = new scope.Point(stock.w / 2, stock.h / 2);
    background();
    refresh();
  }
  function zoomBy(k, at = view.center) {
    const z = Math.min(200, Math.max(0.2, view.zoom * k));
    const shift = at.subtract(view.center).multiply(1 - view.zoom / z);
    view.zoom = z;
    view.center = view.center.add(shift);
    background();
    refresh();
  }

  function pick(point) {
    for (const item of items().reverse()) {
      if (item.hitTest(point, { fill: true, stroke: true, segments: true, tolerance: px(6) })) return item;
      if ((item instanceof scope.Group) && item.bounds.contains(point)) return item;
    }
    return null;
  }
  const clearSel = () => items().forEach((i) => { i.data.sel = false; });

  function shapeFor(kind, a, b, shift) {
    let d = b.subtract(a);
    if (shift && kind !== 'line') { const s = Math.max(Math.abs(d.x), Math.abs(d.y)); d = new scope.Point(Math.sign(d.x || 1) * s, Math.sign(d.y || 1) * s); }
    const r = new scope.Rectangle(a, a.add(d));
    if (kind === 'rect') return new scope.Path.Rectangle(r);
    if (kind === 'roundrect') return new scope.Path.Rectangle({ rectangle: r, radius: Math.min(r.width, r.height) * 0.18 });
    if (kind === 'ellipse') return new scope.Path.Ellipse(r);
    if (kind === 'line') return new scope.Path.Line(a, b);
    const radius = a.getDistance(b);
    if (kind === 'polygon') return new scope.Path.RegularPolygon(a, 6, radius);
    return new scope.Path.Star(a, 5, radius * 0.45, radius);
  }

  const mouse = new scope.Tool();
  mouse.onMouseDown = (e) => {
    const p = e.point, ev = e.event;
    if (tool === 'zoom') { zoomBy(ev.altKey ? 1 / 1.5 : 1.5, p); return; }
    if (tool === 'hand' || space || ev.button === 1) { drag = { type: 'pan', x: ev.clientX, y: ev.clientY }; return; }
    if (tool === 'select') {
      const h = over.hitTest(p, { fill: true, tolerance: px(5), match: (r) => r.item.data.handle });
      if (h) {
        const name = h.item.data.handle, list = selected(), b = selectionBounds(list);
        drag = name === 'rotate' ? { type: 'rotate', list, c: b.center, last: p.subtract(b.center).angle }
          : { type: 'scale', list, name, anchor: b[HANDLES.find((q) => q[0] === name)[1]], start: b[name], last: new scope.Point(1, 1) };
        return;
      }
      const hit = pick(p);
      if (hit) {
        if (e.modifiers.shift) hit.data.sel = !hit.data.sel;
        else if (!hit.data.sel) { clearSel(); hit.data.sel = true; }
        if (e.modifiers.alt) { // Alt-drag leaves a copy behind, as in Illustrator
          for (const i of selected()) { const c = i.clone(); c.data = { sel: false }; tag(c); c.insertBelow(i); }
        }
        drag = { type: 'move', list: selected(), from: p, origin: selectionBounds()?.topLeft, at: selectionBounds()?.topLeft };
      } else {
        if (!e.modifiers.shift) clearSel();
        drag = { type: 'marquee', from: p };
      }
      refresh();
    } else if (tool === 'node') {
      const hit = project.hitTest(p, { segments: true, handles: true, stroke: true, fill: true, tolerance: px(7), match: (r) => !r.item.layer.name?.startsWith('__') && !r.item.layer.locked });
      if (!hit) { clearSel(); refresh(); return; }
      let top = hit.item;
      while (!(top.parent instanceof scope.Layer)) top = top.parent;
      if (!top.data.sel) { clearSel(); top.data.sel = true; refresh(); }
      drag = { type: 'node', hit, seg: hit.segment, last: p };
      if (hit.type === 'stroke' && ev.detail === 2) { drag.seg = hit.item.divideAt(hit.location); hit.type = 'segment'; drag.hit = hit; }
      api.node = drag.seg;
    } else if (tool === 'pen') {
      const q = snapPt(p);
      if (pen && pen.segments.length > 1 && q.getDistance(pen.firstSegment.point) < px(8)) { pen.closePath(); endPen(); return; }
      if (!pen) { pen = style(new scope.Path()); pen.fillColor = null; }
      pen.add(q);
      pen.fullySelected = true;
      drag = { type: 'pen', seg: pen.lastSegment };
    } else if (tool === 'pencil') {
      const path = style(new scope.Path({ segments: [p] }));
      path.fillColor = null;
      drag = { type: 'pencil', path };
    } else if (tool === 'text') {
      api.onText?.(snapPt(p));
    } else {
      drag = { type: 'shape', from: snapPt(p), item: null };
    }
  };
  mouse.onMouseDrag = (e) => {
    if (!drag) return;
    const p = e.point, shift = e.modifiers.shift;
    if (drag.type === 'pan') {
      view.center = view.center.subtract([(e.event.clientX - drag.x) / view.zoom, (e.event.clientY - drag.y) / view.zoom]);
      drag.x = e.event.clientX; drag.y = e.event.clientY;
    } else if (drag.type === 'move') {
      const target = snapPt(drag.origin.add(p.subtract(drag.from)));
      const delta = target.subtract(drag.at);
      drag.list.forEach((i) => i.translate(delta));
      drag.at = target;
      refresh();
    } else if (drag.type === 'scale') {
      const q = snapPt(p), base = drag.start.subtract(drag.anchor), now = q.subtract(drag.anchor);
      let sx = Math.abs(base.x) < 1e-6 || drag.name.endsWith('Center') && drag.name.startsWith('top') || drag.name === 'bottomCenter' ? 1 : now.x / base.x;
      let sy = Math.abs(base.y) < 1e-6 || drag.name === 'leftCenter' || drag.name === 'rightCenter' ? 1 : now.y / base.y;
      if (shift) { const s = Math.abs(sx) > Math.abs(sy) ? sx : sy; sx = sy = s; }
      sx = Math.abs(sx) < 0.01 ? 0.01 : sx; sy = Math.abs(sy) < 0.01 ? 0.01 : sy;
      drag.list.forEach((i) => i.scale(sx / drag.last.x, sy / drag.last.y, drag.anchor));
      drag.last = new scope.Point(sx, sy);
      refresh();
    } else if (drag.type === 'rotate') {
      let a = p.subtract(drag.c).angle;
      if (shift) a = Math.round(a / 15) * 15;
      drag.list.forEach((i) => i.rotate(a - drag.last, drag.c));
      drag.last = a;
      refresh();
    } else if (drag.type === 'marquee') {
      over.removeChildren();
      new scope.Path.Rectangle({ from: drag.from, to: p, strokeColor: ACCENT, strokeWidth: px(1), fillColor: new scope.Color(0, 0.68, 0.26, 0.08), parent: over });
      drag.to = p;
    } else if (drag.type === 'node') {
      const d = p.subtract(drag.last);
      drag.last = p;
      const { hit } = drag;
      if (hit.type === 'handle-in') hit.segment.handleIn = hit.segment.handleIn.add(d);
      else if (hit.type === 'handle-out') hit.segment.handleOut = hit.segment.handleOut.add(d);
      else if (drag.seg) drag.seg.point = drag.seg.point.add(d);
    } else if (drag.type === 'pen') {
      drag.seg.handleOut = p.subtract(drag.seg.point);
      drag.seg.handleIn = drag.seg.handleOut.multiply(-1);
    } else if (drag.type === 'pencil') drag.path.add(p);
    else if (drag.type === 'shape') {
      drag.item?.remove();
      drag.item = style(shapeFor(tool, drag.from, snapPt(p), shift));
    }
  };
  mouse.onMouseUp = () => {
    const d = drag;
    drag = null;
    if (!d || d.type === 'pan' || d.type === 'pen') return;
    if (d.type === 'marquee') {
      if (d.to) { const r = new scope.Rectangle(d.from, d.to); items().forEach((i) => { if (r.intersects(i.bounds) || r.contains(i.bounds)) i.data.sel = true; }); }
      refresh();
      return;
    }
    if (d.type === 'pencil') { d.path.simplify(px(3)); tag(d.path); }
    if (d.type === 'shape') {
      if (!d.item || d.item.bounds.width + d.item.bounds.height < px(4)) { d.item?.remove(); return; }
      finish(d.item);
      clearSel();
      d.item.data.sel = true;
      setTool('select');
    }
    commit();
  };
  mouse.onKeyDown = () => {};

  function endPen() {
    if (!pen) return;
    if (pen.segments.length < 2) pen.remove();
    else { pen.fullySelected = false; finish(pen); }
    pen = null;
    commit();
  }
  function setTool(t) {
    if (pen && t !== 'pen') endPen();
    tool = t;
    mouse.activate();
    onTool?.(t);
    refresh();
  }

  function boolean(op) {
    const list = selected().filter((i) => i instanceof scope.Path || i instanceof scope.CompoundPath);
    if (list.length < 2) return 'Select two or more closed shapes first.';
    let result = list[0];
    for (const other of list.slice(1)) {
      const next = result[op](other, { insert: false });
      if (result !== list[0]) result.remove();
      result = next;
    }
    result.data = {};
    project.activeLayer.addChild(result);
    list.forEach((i) => i.remove());
    finish(result);
    result.data.sel = true;
    commit();
  }
  function align(edge) {
    const list = selected();
    if (!list.length) return;
    const b = list.length > 1 ? selectionBounds(list) : new scope.Rectangle(0, 0, stock.w, stock.h);
    for (const i of list) {
      const r = i.bounds;
      const dx = { left: b.left - r.left, centerX: b.center.x - r.center.x, right: b.right - r.right }[edge] ?? 0;
      const dy = { top: b.top - r.top, centerY: b.center.y - r.center.y, bottom: b.bottom - r.bottom }[edge] ?? 0;
      i.translate([dx, dy]);
    }
    commit();
  }
  function distribute(axis) {
    const list = selected().sort((a, b) => a.bounds.center[axis] - b.bounds.center[axis]);
    if (list.length < 3) return 'Select three or more shapes first.';
    const lo = list[0].bounds.center[axis], hi = list.at(-1).bounds.center[axis];
    list.forEach((i, k) => { const d = lo + ((hi - lo) * k) / (list.length - 1) - i.bounds.center[axis]; i.translate(axis === 'x' ? [d, 0] : [0, d]); });
    commit();
  }

  // Flatten chosen shapes to machine-space polylines (y up).
  function shapes(ids) {
    const out = [];
    const walk = (item) => {
      if (item.children) return item.children.forEach(walk);
      if (!item.segments || item.segments.length < 2) return;
      const c = item.clone({ insert: false });
      c.flatten(0.03);
      const pts = c.segments.map((s) => [+s.point.x.toFixed(3), +(stock.h - s.point.y).toFixed(3)]);
      if (pts.length > 1) out.push({ pts, closed: c.closed && pts.length > 2 });
    };
    art().filter((l) => l.visible).flatMap((l) => l.children).filter((i) => i.visible && (!ids || ids.includes(i.data.id))).forEach(walk);
    return out;
  }

  function addItems(list, { fitTo = false } = {}) {
    if (!list.length) return;
    clearSel();
    for (const i of list) { project.activeLayer.addChild(i); finish(i); i.data.sel = true; }
    if (fitTo) {
      const b = selectionBounds(list);
      if (b.width > stock.w || b.height > stock.h) {
        const k = Math.min((stock.w * 0.85) / b.width, (stock.h * 0.85) / b.height);
        list.forEach((i) => i.scale(k, b.center));
      }
      const delta = new scope.Point(stock.w / 2, stock.h / 2).subtract(selectionBounds(list).center);
      list.forEach((i) => i.translate(delta));
    }
    setTool('select');
    commit();
  }

  const api = {
    scope, node: null, onText: null, setTool, commit, boolean, align, distribute, shapes, fit, zoomBy, info,
    set stock(s) { stock = { ...s }; fit(); },
    set frames(f) { frames = f; background(); },
    set photo(url) { photo = url; background(); },
    set snap(v) { snap = v; },
    set space(v) { space = v; },
    undo: () => step(undo, redo),
    redo: () => step(redo, undo),
    serialise,
    load(json) { if (json) restore(json); else art().forEach((l) => l.removeChildren()); state = serialise(); undo = []; redo = []; refresh(); },
    selectAll() { items().forEach((i) => { i.data.sel = true; }); refresh(); },
    deselect() { if (pen) endPen(); clearSel(); refresh(); },
    finishPen: endPen,
    remove() {
      if (tool === 'node' && api.node?.path) { api.node.remove(); api.node = null; } else selected().forEach((i) => i.remove());
      commit();
    },
    // Machine-space polylines (y up) in, new item ids out.
    addShapes(list) {
      const made = list.map((s) => finish(new scope.Path({ segments: s.pts.map(([x, y]) => [x, stock.h - y]), closed: s.closed, insert: false })));
      made.forEach((i) => { if (!i.closed) i.fillColor = null; project.activeLayer.addChild(i); });
      clearSel();
      commit();
      return made.map((i) => i.data.id);
    },
    array(cols, rows, gap) {
      const b = selectionBounds(), list = selected();
      if (!b) return 'Select something to repeat first.';
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        if (!r && !c) continue;
        for (const i of list) { const n = i.clone(); n.data = { sel: false }; tag(n); n.translate([c * (b.width + gap), -r * (b.height + gap)]); }
      }
      commit();
    },
    cut() { api.copy(); selected().forEach((i) => i.remove()); commit(); },
    pasteInPlace() { addItems(clip.map((j) => { const i = project.activeLayer.importJSON(j); i.data = {}; return i; })); },
    lock() { selected().forEach((i) => { i.data.sel = false; i.locked = true; }); commit(); },
    hide() { selected().forEach((i) => { i.data.sel = false; i.visible = false; }); commit(); },
    unlockAll() { art().forEach((l) => l.children.forEach((i) => { i.locked = false; })); commit(); },
    showAll() { art().forEach((l) => l.children.forEach((i) => { i.visible = true; })); commit(); },
    compound() {
      const list = selected().filter((i) => i instanceof scope.Path);
      if (list.length < 2) return;
      addItems([new scope.CompoundPath({ children: list.map((i) => i.clone({ insert: false })), insert: false })]);
      list.forEach((i) => i.remove());
      commit();
    },
    step(front) { selected().forEach((i) => { const other = front ? i.nextSibling : i.previousSibling; if (other) i[front ? 'insertAbove' : 'insertBelow'](other); }); commit(); },
    copy() { clip = selected().map((i) => i.exportJSON()); },
    paste() {
      addItems(clip.map((j) => { const i = project.activeLayer.importJSON(j); i.data = {}; i.translate([px(14), px(14)]); return i; }));
    },
    duplicate() { api.copy(); api.paste(); },
    group() {
      const list = selected();
      if (list.length < 2) return;
      const g = tag(new scope.Group(list));
      clearSel();
      list.forEach((i) => { i.data.sel = false; });
      g.data.sel = true;
      commit();
    },
    ungroup() {
      for (const g of selected().filter((i) => i instanceof scope.Group)) {
        for (const c of [...g.children]) { c.insertAbove(g); tag(c); c.data.sel = true; }
        g.remove();
      }
      commit();
    },
    flip(axis) {
      const b = selectionBounds();
      if (b) selected().forEach((i) => i.scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1, b.center));
      commit();
    },
    order(front) { const l = selected(); (front ? l : l.reverse()).forEach((i) => (front ? i.bringToFront() : i.sendToBack())); commit(); },
    nudge(dx, dy) { selected().forEach((i) => i.translate([dx, dy])); commit(); },
    setBounds(key, value) {
      const b = selectionBounds();
      if (!b || !Number.isFinite(value)) return;
      if (key === 'x') selected().forEach((i) => i.translate([value - b.left, 0]));
      if (key === 'y') selected().forEach((i) => i.translate([0, stock.h - value - b.bottom]));
      if (key === 'w' && value > 0 && b.width) selected().forEach((i) => i.scale(value / b.width, 1, b.bottomLeft));
      if (key === 'h' && value > 0 && b.height) selected().forEach((i) => i.scale(1, value / b.height, b.bottomLeft));
      commit();
    },
    rotate(deg) { const b = selectionBounds(); if (b) selected().forEach((i) => i.rotate(deg, b.center)); commit(); },
    toggleSmooth() {
      const s = api.node;
      if (!s?.path) return;
      if (s.hasHandles()) s.clearHandles(); else s.smooth();
      commit();
    },
    simplify() { selected().forEach((i) => (i.children ?? [i]).forEach((c) => c.simplify?.(0.15))); commit(); },
    offset(mm) {
      const src = shapes(selected().map((i) => i.data.id)).filter((s) => s.closed);
      if (!src.length) return 'Select a closed shape first.';
      const rings = offsetRegion(toRegion(src.map((s) => s.pts)), mm);
      const paths = rings.map((r) => new scope.Path({ segments: r.map((q) => [q.X / 1000, stock.h - q.Y / 1000]), closed: true, insert: false }));
      if (!paths.length) return 'Offset is too large for that shape.';
      addItems([paths.length > 1 ? new scope.CompoundPath({ children: paths, insert: false }) : paths[0]]);
    },
    async addText(text, fontBuffer, sizeMm, at) {
      const font = parseFont(fontBuffer);
      const d = font.getPath(text, 0, 0, sizeMm).toPathData(3);
      if (!d) return;
      const item = new scope.CompoundPath({ pathData: d, insert: false });
      item.translate(at ?? [stock.w / 2 - item.bounds.width / 2, stock.h / 2 + item.bounds.height / 2]);
      // Glyph contours arrive without a close command: join each end back to its start.
      for (const c of item.children) {
        if (c.segments.length > 2 && c.firstSegment.point.isClose(c.lastSegment.point, 1e-3)) {
          c.firstSegment.handleIn = c.lastSegment.handleIn;
          c.lastSegment.remove();
        }
        c.closed = true;
      }
      item.data.text = text;
      item.data.isText = true;
      addItems([item]);
    },
    addPolylines(loops, rect) {
      const paths = loops.map((pts) => {
        const p = new scope.Path({ segments: pts.map(([u, v]) => [rect.x + u * rect.w, rect.y + v * rect.h]), closed: true, insert: false });
        p.simplify(rect.w / 600);
        return p;
      });
      if (paths.length) addItems([new scope.CompoundPath({ children: paths, insert: false })]);
    },
    // `from` marks what another mode drew, so sending it again replaces it instead of piling up copies.
    importSVG(svg, from = null) {
      const root = project.importSVG(svg, { expandShapes: true, insert: false });
      if (!root) return 'Could not read that SVG.';
      const flat = [];
      const walk = (i) => {
        if (i.clipMask || i instanceof scope.Raster || i instanceof scope.PointText) return;
        if (i instanceof scope.Group) return [...i.children].forEach(walk);
        flat.push(i);
      };
      walk(root);
      if (!flat.length) return 'No shapes found. Convert text to outlines before exporting.';
      // CSS pixels to millimetres when the file has no physical size.
      const head = svg.match(/<svg[^>]*>/i)?.[0] ?? '';
      const phys = head.match(/width="([\d.]+)\s*(mm|cm|in)"/);
      const vb = head.match(/viewBox="[\d.-]+[ ,]+[\d.-]+[ ,]+([\d.]+)/);
      const k = phys && vb ? (+phys[1] * { mm: 1, cm: 10, in: 25.4 }[phys[2]]) / +vb[1] : 25.4 / 96;
      flat.forEach((i) => i.scale(k, [0, 0]));
      const old = from ? art().flatMap((l) => l.children.filter((c) => c.data.from === from)) : [];
      const was = old.length ? selectionBounds(old).center : null;
      old.forEach((i) => i.remove());
      if (from) flat.forEach((i) => { i.data.from = from; });
      // A page the size of the stock keeps everything where it was drawn; anything else is centred.
      const page = from && phys && Math.abs(+phys[1] * { mm: 1, cm: 10, in: 25.4 }[phys[2]] - stock.w) < 1;
      addItems(flat, { fitTo: !page });
      if (was && !page) { const delta = was.subtract(selectionBounds(flat).center); flat.forEach((i) => i.translate(delta)); commit(); }
    },
    importPaths(ds, unit) {
      const list = ds.map((d) => new scope.CompoundPath({ pathData: d, insert: false }));
      list.forEach((i) => i.scale(unit, -unit, [0, 0]));
      if (!list.length) return 'No paths found in that file.';
      addItems([list.length > 1 ? new scope.Group({ children: list, insert: false }) : list[0]], { fitTo: true });
    },
    claim(from) { art().forEach((l) => l.children.forEach((i) => { i.data.from = from; })); commit(); },
    exportSVG() {
      const d = art().filter((l) => l.visible).flatMap((l) => l.children).map((i) => {
        const c = i.clone({ insert: false });
        const parts = [];
        const walk = (x) => (x.children ? x.children.forEach(walk) : parts.push(x.pathData));
        walk(c);
        return `<path d="${parts.join(' ')}" fill="none" stroke="#000" stroke-width="0.25" fill-rule="evenodd"/>`;
      }).join('\n');
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${stock.w}mm" height="${stock.h}mm" viewBox="0 0 ${stock.w} ${stock.h}">\n${d}\n</svg>\n`;
    },
    shapeInfo(ids) {
      const list = items().filter((i) => !ids?.length || ids.includes(i.data.id));
      if (!list.length) return null;
      const polys = shapes(list.map((i) => i.data.id));
      const closed = polys.some((s) => s.closed);
      let minWidth = 1e9;
      for (const s of polys.filter((q) => q.closed)) {
        let area = 0, per = 0;
        s.pts.forEach((a, i) => { const b = s.pts[(i + 1) % s.pts.length]; area += a[0] * b[1] - b[0] * a[1]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); });
        minWidth = Math.min(minWidth, (2 * Math.abs(area / 2)) / per * 1.6);
      }
      const b = selectionBounds(list);
      return { closed, minWidth, isText: list.some((i) => i.data.isText), size: Math.max(b.width, b.height) };
    },
    layer: {
      add() { const l = new scope.Layer({ name: `Layer ${art().length + 1}` }); l.insertBelow(over); l.activate(); commit(); },
      activate(name) { art().find((l) => l.name === name)?.activate(); refresh(); },
      toggle(name, key) { const l = art().find((q) => q.name === name); if (l) l[key] = !l[key]; commit(); },
      remove(name) { if (art().length < 2) return; art().find((l) => l.name === name)?.remove(); art().at(-1).activate(); commit(); },
    },
  };
  view.onResize = () => refresh();
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomBy(Math.exp(-e.deltaY * 0.0015), view.viewToProject(new scope.Point(e.offsetX, e.offsetY)));
  }, { passive: false });
  mouse.activate();
  fit();
  return api;
}
