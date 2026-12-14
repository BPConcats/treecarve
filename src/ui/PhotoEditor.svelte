<script>
  // Raster editor with Photoshop's tools, layout and keys.
  import * as I from '@lucide/svelte';
  import * as R from '../core/raster.js';
  import { onMount } from 'svelte';
  import { ui, notify } from './state.svelte.js';
  import { saveEditedImage } from './project.svelte.js';

  let { component } = $props();
  const TOOLS = [
    ['move', 'Move (V)', I.Move, 'v'], ['rect', 'Rectangle select (M)', I.SquareDashed, 'm'], ['ellipse', 'Ellipse select (Shift+M)', I.CircleDashed, ''],
    ['lasso', 'Lasso (L)', I.Lasso, 'l'], ['wand', 'Magic wand (W)', I.Wand, 'w'], ['crop', 'Crop (C)', I.Crop, 'c'], ['pick', 'Eyedropper (I)', I.Pipette, 'i'],
    ['heal', 'Spot healing (J)', I.Bandage, 'j'], ['paint', 'Brush (B)', I.Brush, 'b'], ['clone', 'Clone stamp (S), Alt-click the source', I.Stamp, 's'],
    ['erase', 'Eraser (E)', I.Eraser, 'e'], ['gradient', 'Gradient (G)', I.Blend, 'g'], ['bucket', 'Paint bucket (Shift+G)', I.PaintBucket, ''],
    ['blur', 'Blur (R)', I.Droplet, 'r'], ['dodge', 'Dodge, raises a heightmap (O)', I.Sun, 'o'], ['burn', 'Burn, lowers a heightmap (Shift+O)', I.Moon, ''],
    ['text', 'Text (T)', I.Type, 't'], ['hand', 'Hand (H or Space)', I.Hand, 'h'], ['zoom', 'Zoom (Z), Alt-click out', I.ZoomIn, 'z'],
  ];
  const BRUSHES = ['paint', 'erase', 'clone', 'blur', 'dodge', 'burn', 'heal'];

  let w = $state(0), h = $state(0), layers = $state.raw([]), active = $state(0), sel = $state.raw(null);
  let tool = $state('paint'), size = $state(30), hardness = $state(0.7), opacity = $state(1), tolerance = $state(32);
  let fg = $state('#ffffff'), bg = $state('#000000'), textValue = $state('Text'), textSize = $state(64);
  let zoom = $state(1), pan = $state([0, 0]), dialog = $state(null), undo = $state.raw([]), redo = $state.raw([]);
  let view, overlay, area, filePicker, drag = null, source = null, offset = null, space = false;

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const layer = () => layers[active];
  const snapshot = () => ({ w, h, layers, active, sel });
  const restore = (s) => ({ w, h, layers, active, sel } = s);
  // Layer pixels are replaced, never edited after they reach history.
  const remember = () => { undo = [...undo.slice(-29), snapshot()]; redo = []; };
  const setLayer = (patch, i = active) => { layers = layers.map((l, k) => (k === i ? { ...l, ...patch } : l)); };
  function stepBack() { if (!undo.length) return; redo = [...redo, snapshot()]; restore(undo.at(-1)); undo = undo.slice(0, -1); }
  function stepForward() { if (!redo.length) return; undo = [...undo, snapshot()]; restore(redo.at(-1)); redo = redo.slice(0, -1); }

  const newLayer = (img, name) => ({ img, name, visible: true, opacity: 1, blend: 'normal', x: 0, y: 0 });
  async function decode(src, maxSide = 1400) {
    const image = new Image();
    image.src = src;
    await image.decode();
    const k = Math.min(1, maxSide / Math.max(image.width, image.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * k), height: Math.round(image.height * k) });
    c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
    return { w: c.width, h: c.height, data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data };
  }
  onMount(async () => {
    const img = await decode(component.src);
    ({ w, h } = img);
    layers = [newLayer(img, 'Background')];
    fit();
  });
  function fit() {
    zoom = Math.min((area.clientWidth - 40) / w, (area.clientHeight - 40) / h);
    pan = [0, 0];
  }

  const flat = $derived(layers.length ? R.composite(w, h, layers) : null);
  $effect(() => {
    if (!flat || !view) return;
    view.width = overlay.width = flat.w;
    view.height = overlay.height = flat.h;
    view.getContext('2d').putImageData(new ImageData(flat.data, flat.w, flat.h), 0, 0);
    drawSelection();
  });
  function drawSelection() {
    const g = overlay.getContext('2d');
    g.clearRect(0, 0, w, h);
    if (!sel) return;
    const px = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!sel[i]) continue;
      const edge = !sel[i - 1] || !sel[i + 1] || !sel[i - w] || !sel[i + w];
      px.data.set(edge ? ((x + y) % 8 < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]) : [0, 174, 66, 45], i * 4);
    }
    g.putImageData(px, 0, 0);
  }

  const at = (e) => { const r = view.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * w, ((e.clientY - r.top) / r.height) * h]; };
  function stroke(p) {
    const l = layer(), from = drag.last ?? p, gap = Math.max(1, size / 8);
    const n = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / gap));
    for (let t = drag.last ? 1 : 0; t <= n; t++) {
      const x = from[0] + ((p[0] - from[0]) * t) / n - l.x, y = from[1] + ((p[1] - from[1]) * t) / n - l.y;
      R.dab(drag.img, x, y, { mode: tool, size, hardness, opacity: tool === 'clone' || tool === 'paint' || tool === 'erase' ? opacity : opacity * 0.6, color: rgb(fg), source: drag.source, offset, sel });
    }
    drag.last = p;
    setLayer({ img: { ...drag.img } });
  }
  function down(e) {
    if (!layer()) return;
    area.setPointerCapture(e.pointerId);
    const p = at(e), t = space || e.button === 1 ? 'hand' : tool;
    if (t === 'hand') { drag = { t, x: e.clientX - pan[0], y: e.clientY - pan[1] }; return; }
    if (t === 'zoom') { zoom *= e.altKey ? 1 / 1.5 : 1.5; return; }
    if (t === 'pick' || (e.altKey && t === 'paint')) {
      const i = (Math.round(p[1]) * w + Math.round(p[0])) * 4;
      fg = '#' + [0, 1, 2].map((c) => flat.data[i + c].toString(16).padStart(2, '0')).join('');
      return;
    }
    if (t === 'clone' && e.altKey) { source = p; offset = null; return notify('Clone source set'); }
    if (t === 'clone' && !source) return notify('Alt-click the area to copy from first.', 'error');
    if (BRUSHES.includes(t)) {
      remember();
      drag = { t, img: R.clone(layer().img), source: layer().img, last: null };
      if (t === 'clone') offset ??= [source[0] - p[0], source[1] - p[1]];
      if (t === 'heal') { R.heal(drag.img, p[0] - layer().x, p[1] - layer().y, size, sel); setLayer({ img: drag.img }); drag = null; return; }
      stroke(p);
    } else if (t === 'wand') { remember(); sel = R.wand(flat, ...p, tolerance); }
    else if (t === 'bucket') {
      remember();
      const region = R.wand(flat, ...p, tolerance);
      if (sel) for (let i = 0; i < region.length; i++) region[i] = Math.min(region[i], sel[i]);
      setLayer({ img: R.fill(layer().img, rgb(fg), region) });
    } else if (t === 'text') addText(p);
    else if (t === 'move') { remember(); drag = { t, from: p, x: layer().x, y: layer().y }; }
    else drag = { t, from: p, pts: [p] };
  }
  function move(e) {
    if (!drag) return;
    if (drag.t === 'hand') { pan = [e.clientX - drag.x, e.clientY - drag.y]; return; }
    const p = at(e);
    if (BRUSHES.includes(drag.t)) stroke(p);
    else if (drag.t === 'move') setLayer({ x: Math.round(drag.x + p[0] - drag.from[0]), y: Math.round(drag.y + p[1] - drag.from[1]) });
    else {
      if (drag.t === 'lasso') drag.pts.push(p);
      drag.to = p;
      drawSelection();
      const g = overlay.getContext('2d'), [x, y] = drag.from;
      g.strokeStyle = '#00ae42';
      g.lineWidth = 1.5 / zoom;
      g.beginPath();
      if (drag.t === 'lasso') drag.pts.forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v)));
      else if (drag.t === 'gradient') { g.moveTo(x, y); g.lineTo(...p); }
      else if (drag.t === 'ellipse') g.ellipse((x + p[0]) / 2, (y + p[1]) / 2, Math.abs(p[0] - x) / 2, Math.abs(p[1] - y) / 2, 0, 0, Math.PI * 2);
      else g.rect(x, y, p[0] - x, p[1] - y);
      g.stroke();
    }
  }
  function up() {
    const d = drag;
    drag = null;
    if (!d?.to) return;
    remember();
    if (d.t === 'gradient') setLayer({ img: R.gradient(layer().img, d.from, d.to, rgb(fg), rgb(bg), sel) });
    else if (d.t === 'crop') {
      const x = Math.round(Math.max(0, Math.min(d.from[0], d.to[0]))), y = Math.round(Math.max(0, Math.min(d.from[1], d.to[1])));
      const cw = Math.round(Math.min(w - x, Math.abs(d.to[0] - d.from[0]))), ch = Math.round(Math.min(h - y, Math.abs(d.to[1] - d.from[1])));
      if (cw < 8 || ch < 8) return drawSelection();
      layers = layers.map((l) => ({ ...l, img: R.crop(l.img, x - l.x, y - l.y, cw, ch), x: 0, y: 0 }));
      [w, h, sel] = [cw, ch, null];
      fit();
    } else sel = R.selectShape(w, h, d.t, d.t === 'lasso' ? d.pts : [d.from, d.to]);
  }

  function addText([x, y]) {
    if (!textValue) return;
    remember();
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
    g.font = `700 ${textSize}px Inter Variable, sans-serif`;
    g.fillStyle = fg;
    g.fillText(textValue, x, y);
    layers = [...layers, newLayer({ w, h, data: g.getImageData(0, 0, w, h).data }, textValue)];
    active = layers.length - 1;
  }
  function addLayer(img = R.blank(w, h), name = `Layer ${layers.length}`) {
    remember();
    layers = [...layers.slice(0, active + 1), newLayer(img, name), ...layers.slice(active + 1)];
    active += 1;
  }
  async function placeImage(file) {
    const url = URL.createObjectURL(file);
    addLayer(await decode(url, Math.max(w, h)), file.name);
    URL.revokeObjectURL(url);
  }
  function removeLayer() {
    if (layers.length < 2) return;
    remember();
    layers = layers.filter((_, i) => i !== active);
    active = Math.max(0, active - 1);
  }
  function mergeDown() {
    if (!active) return;
    remember();
    const merged = R.composite(w, h, [layers[active - 1], layers[active]]);
    layers = [...layers.slice(0, active - 1), newLayer(merged, layers[active - 1].name), ...layers.slice(active + 1)];
    active -= 1;
  }
  function reorder(d) {
    const j = active + d;
    if (j < 0 || j >= layers.length) return;
    remember();
    const next = [...layers];
    [next[active], next[j]] = [next[j], next[active]];
    layers = next;
    active = j;
  }
  const selectAll = () => (sel = new Uint8Array(w * h).fill(255));
  const eachLayer = (fn) => { remember(); layers = layers.map((l) => ({ ...l, img: fn(l.img), x: 0, y: 0 })); [w, h, sel] = [layers[0].img.w, layers[0].img.h, null]; };
  const paintFill = (hex) => { remember(); setLayer({ img: R.fill(layer().img, rgb(hex), sel) }); };
  const clearSelection = () => {
    if (!sel) return removeLayer();
    remember();
    const img = R.clone(layer().img);
    for (let i = 0; i < sel.length; i++) img.data[i * 4 + 3] *= 1 - sel[i] / 255;
    setLayer({ img });
  };

  // Adjustments preview live and only enter history when accepted.
  function openAdjust(type) {
    if (!layer()) return;
    const spec = R.ADJUSTMENTS[type];
    if (!spec.params.length) { remember(); return setLayer({ img: R.adjust(layer().img, type, {}, sel) }); }
    dialog = { type, spec, before: snapshot(), values: Object.fromEntries(spec.params.map(([k, , , v]) => [k, v])) };
    preview();
  }
  function preview() {
    const base = dialog.before.layers[dialog.before.active].img;
    setLayer({ img: R.adjust(base, dialog.type, { ...dialog.values }, sel) });
  }
  function closeDialog(keep) {
    if (keep) { undo = [...undo, dialog.before]; redo = []; } else restore(dialog.before);
    dialog = null;
  }

  async function save() {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').putImageData(new ImageData(R.composite(w, h, layers).data, w, h), 0, 0);
    await saveEditedImage(component, c.toDataURL('image/png'));
    ui.modal = null;
  }

  function key(e) {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    let act;
    if (dialog) act = { enter: () => closeDialog(true), escape: () => closeDialog(false) }[k];
    else if (mod && e.shiftKey) act = { z: stepForward, i: () => sel && (sel = R.invertSelection(sel)), n: () => addLayer(), u: () => openAdjust('desaturate') }[k];
    else if (mod) act = { z: stepBack, y: stepForward, a: selectAll, d: () => (sel = null), i: () => openAdjust('invert'), l: () => openAdjust('levels'), m: () => openAdjust('curves'), u: () => openAdjust('hue'), j: () => addLayer(R.clone(layer().img), layer().name + ' copy'), e: mergeDown, s: save, 0: fit, '=': () => (zoom *= 1.25), '+': () => (zoom *= 1.25), '-': () => (zoom /= 1.25), ']': () => reorder(1), '[': () => reorder(-1), backspace: () => paintFill(bg) }[k];
    else if (e.altKey && k === 'backspace') act = () => paintFill(fg);
    else if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      const d = e.code === 'BracketLeft' ? -1 : 1;
      act = e.shiftKey ? () => (hardness = Math.min(1, Math.max(0, hardness + d * 0.25))) : () => (size = Math.max(1, Math.round(size + d * Math.max(1, size * 0.2))));
    } else if (/^[0-9]$/.test(k)) act = () => (opacity = k === '0' ? 1 : +k / 10);
    else if (e.shiftKey) act = { m: () => (tool = 'ellipse'), g: () => (tool = 'bucket'), o: () => (tool = 'burn') }[k];
    else {
      const t = TOOLS.find((q) => q[3] === k);
      act = { x: () => ([fg, bg] = [bg, fg]), d: () => ([fg, bg] = ['#000000', '#ffffff']), ' ': () => (space = true), delete: clearSelection, backspace: clearSelection }[k] ?? (t && (() => (tool = t[0])));
    }
    if (act) { e.preventDefault(); e.stopPropagation(); act(); }
  }
</script>

<svelte:window onkeydown={key} onkeyup={(e) => e.key === ' ' && (space = false)} />

<div class="editor" role="dialog" aria-label="Photo editor">
  <header>
    <strong>Photo editor</strong>
    <select aria-label="Adjustments" value="" onchange={(e) => { openAdjust(e.currentTarget.value); e.currentTarget.value = ''; e.currentTarget.blur(); }}>
      <option value="" disabled>Image adjustments and filters</option>
      {#each Object.entries(R.ADJUSTMENTS) as [id, a]}<option value={id}>{a.name}</option>{/each}
    </select>
    <button class="icon ghost" title="Undo (Ctrl+Z)" aria-label="Undo edit" disabled={!undo.length} onclick={stepBack}><I.Undo2 size={15} /></button>
    <button class="icon ghost" title="Redo (Ctrl+Shift+Z)" aria-label="Redo edit" disabled={!redo.length} onclick={stepForward}><I.Redo2 size={15} /></button>
    <button class="icon ghost" title="Flip horizontal" aria-label="Flip canvas" onclick={() => eachLayer((i) => R.flip(i, 'x'))}><I.FlipHorizontal2 size={15} /></button>
    <button class="icon ghost" title="Rotate 90°" aria-label="Rotate canvas" onclick={() => { eachLayer(R.rotate90); fit(); }}><I.RotateCw size={15} /></button>
    <span class="sep"></span>
    {#if BRUSHES.includes(tool)}
      <label>Size <input type="range" aria-label="Brush size" min="1" max="300" bind:value={size} /> {size}</label>
      <label>Hardness <input type="range" aria-label="Hardness" min="0" max="1" step="0.05" bind:value={hardness} /></label>
      <label>Opacity <input type="range" aria-label="Opacity" min="0.05" max="1" step="0.05" bind:value={opacity} /></label>
    {:else if tool === 'wand' || tool === 'bucket'}
      <label>Tolerance <input type="range" aria-label="Tolerance" min="0" max="128" bind:value={tolerance} /> {tolerance}</label>
    {:else if tool === 'text'}
      <input type="text" aria-label="Layer text" bind:value={textValue} />
      <label>Size <input type="number" aria-label="Text pixels" bind:value={textSize} min="8" max="600" /></label>
    {/if}
    <span style="flex: 1"></span>
    <button class="ghost" onclick={() => (ui.modal = null)}>Cancel</button>
    <button class="primary" onclick={save}>Save to carving</button>
  </header>
  <div class="body">
    <div class="rail" role="toolbar" aria-label="Photo tools">
      {#each TOOLS as [id, label, Icon]}
        <button class="icon ghost" class:on={tool === id} title={label} aria-label={label} onclick={() => (tool = id)}><Icon size={16} /></button>
      {/each}
      <input type="color" aria-label="Foreground colour" title="Foreground (X swaps, D resets)" bind:value={fg} />
      <input type="color" aria-label="Background colour" title="Background" bind:value={bg} />
    </div>
    <div class="area" bind:this={area} data-testid="photo-area" onpointerdown={down} onpointermove={move} onpointerup={up} role="application"
      onwheel={(e) => (zoom = Math.min(20, Math.max(0.05, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))))}>
      <div class="sheet" style:width={w * zoom + 'px'} style:height={h * zoom + 'px'} style:transform={`translate(${pan[0]}px, ${pan[1]}px)`}>
        <canvas bind:this={view} data-testid="photo-canvas"></canvas>
        <canvas bind:this={overlay}></canvas>
      </div>
    </div>
    <div class="layers">
      <div class="row" style="justify-content: space-between">
        <h3>Layers</h3>
        <span>
          <button class="icon ghost" title="New layer (Ctrl+Shift+N)" aria-label="Add layer" onclick={() => addLayer()}><I.Plus size={14} /></button>
          <button class="icon ghost" title="Place image as a layer" aria-label="Place image" onclick={() => filePicker.click()}><I.ImagePlus size={14} /></button>
          <button class="icon ghost" title="Delete layer" aria-label="Delete current layer" onclick={removeLayer}><I.Trash2 size={13} /></button>
        </span>
        <input bind:this={filePicker} type="file" hidden accept="image/*" onchange={(e) => { if (e.currentTarget.files[0]) placeImage(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
      </div>
      {#if layers[active]}
        <label class="field">Blend <select aria-label="Blend mode" value={layers[active].blend} onchange={(e) => { remember(); setLayer({ blend: e.currentTarget.value }); }}>
          {#each R.BLEND_MODES as m}<option value={m}>{m}</option>{/each}</select></label>
        <label class="field">Opacity <input type="range" aria-label="Layer opacity" min="0" max="1" step="0.05" value={layers[active].opacity} oninput={(e) => setLayer({ opacity: +e.currentTarget.value })} /></label>
      {/if}
      {#each layers.map((l, i) => [l, i]).reverse() as [l, i]}
        <div class="layer" class:active={i === active}>
          <button class="icon ghost" aria-label={'Show or hide ' + l.name} onclick={() => setLayer({ visible: !l.visible }, i)}>{#if l.visible}<I.Eye size={14} />{:else}<I.EyeOff size={14} />{/if}</button>
          <button class="ghost name" onclick={() => (active = i)}>{l.name}</button>
        </div>
      {/each}
    </div>
  </div>
  {#if dialog}
    <div class="adjust" role="dialog" aria-label={dialog.spec.name}>
      <h3>{dialog.spec.name}</h3>
      {#each dialog.spec.params as [name, lo, hi]}
        <label class="field">{name}
          <span class="row" style="flex-wrap: nowrap"><input type="range" aria-label={name} min={lo} max={hi} step={hi <= 6 ? 0.05 : 1} value={dialog.values[name]}
            onchange={(e) => { dialog.values[name] = +e.currentTarget.value; preview(); }} />{dialog.values[name]}</span></label>
      {/each}
      <div class="row" style="justify-content: flex-end; margin-top: 10px">
        <button class="ghost" onclick={() => closeDialog(false)}>Cancel</button><button class="primary" onclick={() => closeDialog(true)}>OK</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .editor { position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column; background: var(--panel); }
  header { display: flex; align-items: center; gap: 8px; height: 46px; flex: none; padding: 0 12px; border-bottom: 1px solid var(--line); }
  header label { display: flex; align-items: center; gap: 6px; color: var(--muted); }
  header label input[type='range'] { width: 100px; }
  header select { width: 230px; flex: none; }
  header strong { white-space: nowrap; }
  header input[type='text'] { width: 220px; }
  header input[type='number'] { width: 80px; }
  .body { display: flex; flex: 1; min-height: 0; }
  .rail { display: flex; flex-direction: column; gap: 2px; width: 45px; padding: 6px 7px; overflow-y: auto; scrollbar-width: none; border-right: 1px solid var(--line); }
  .rail input[type='color'] { width: 30px; height: 24px; flex: none; padding: 0; border: 0; background: none; }
  .area { flex: 1; min-width: 0; display: grid; place-items: center; overflow: hidden; background: #141517; touch-action: none; cursor: crosshair; }
  .sheet { position: relative; flex: none; background: repeating-conic-gradient(#3a3b3e 0 25%, #2c2d30 0 50%) 0 0 / 16px 16px; }
  .sheet canvas { position: absolute; inset: 0; width: 100%; height: 100%; image-rendering: pixelated; }
  .layers { width: 250px; flex: none; padding: 12px; overflow-y: auto; border-left: 1px solid var(--line); }
  .layer { display: flex; align-items: center; margin-top: 4px; border-radius: 6px; }
  .layer.active { background: var(--raised); }
  .name { flex: 1; justify-content: flex-start; min-width: 0; overflow: hidden; }
  .adjust { position: absolute; right: 270px; top: 60px; width: 320px; padding: 14px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 16px 40px rgb(0 0 0 / 0.5); }
</style>
