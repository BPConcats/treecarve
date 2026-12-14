<script>
  import { onMount } from 'svelte';
  import * as I from '@lucide/svelte';
  import { createEditor } from './editor.js';
  import { app, ui, setEditor, getEditor, notify } from './state.svelte.js';
  import { importArt } from './project.svelte.js';
  import TextDialog from './TextDialog.svelte';
  import DesignPanel from './DesignPanel.svelte';

  const TOOLS = [
    ['select', 'Select (V)', I.MousePointer2, 'v'], ['node', 'Edit points (A)', I.Spline, 'a'], null,
    ['pen', 'Pen (P)', I.PenTool, 'p'], ['pencil', 'Pencil (N)', I.Pencil, 'n'], ['line', 'Line (\\)', I.Minus, '\\'],
    ['rect', 'Rectangle (M)', I.Square, 'm'], ['roundrect', 'Rounded rectangle', I.SquareRoundCorner, ''], ['ellipse', 'Ellipse (L)', I.Circle, 'l'],
    ['polygon', 'Hexagon', I.Hexagon, ''], ['star', 'Star', I.Star, ''], ['text', 'Text (T)', I.Type, 't'], null,
    ['hand', 'Pan (H or Space)', I.Hand, 'h'], ['zoom', 'Zoom (Z)', I.ZoomIn, 'z'],
  ];
  let canvas, picker;
  let textAt = $state(null);
  let snap = $state(false);

  onMount(() => {
    const ed = createEditor(canvas, {
      onSelect: (s) => (ui.sel = s),
      onTool: (t) => (ui.tool = t),
      onChange: (art) => { app.project.artwork = art; ui.stale = true; },
    });
    setEditor(ed);
    ed.onText = (at) => (textAt = [at.x, at.y]);
  });

  $effect(() => { const s = app.project.stock; if (getEditor()) getEditor().stock = { w: s.w, h: s.h }; });
  $effect(() => {
    const frames = app.project.components.map((c) => c.kind === 'image'
      ? { x: c.x, y: c.y, w: c.w, h: c.h, src: c.turn ? c.turned : c.src }
      : { x: c.x - c.w / 2, y: c.y - c.w / 2, w: c.w, h: c.w });
    if (getEditor()) getEditor().frames = frames;
  });

  $effect(() => { const url = ui.backdrop; if (getEditor()) getEditor().photo = url; });

  function key(e) {
    const ed = getEditor();
    if (ui.tab !== 'design' || !ed || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || ui.modal || textAt) return;
    const mod = e.ctrlKey || e.metaKey;
    // Alt changes e.key on some layouts, so digits are read from the physical key.
    const k = e.code.startsWith('Digit') ? e.code.slice(5) : e.key.toLowerCase();
    const tools = TOOLS.find((t) => t?.[3] === k);
    let act;
    if (mod && e.altKey) act = { 2: ed.unlockAll, 3: ed.showAll }[k];
    else if (mod) act = {
      z: () => (e.shiftKey ? ed.redo() : ed.undo()), y: ed.redo, x: ed.cut, c: ed.copy, v: () => (e.shiftKey ? ed.pasteInPlace() : ed.paste()), f: ed.pasteInPlace,
      j: ed.duplicate, d: ed.duplicate, a: () => (e.shiftKey ? ed.deselect() : ed.selectAll()), g: () => (e.shiftKey ? ed.ungroup() : ed.group()),
      ']': () => (e.shiftKey ? ed.order(true) : ed.step(true)), '[': () => (e.shiftKey ? ed.order(false) : ed.step(false)),
      '}': () => ed.order(true), '{': () => ed.order(false),
      2: ed.lock, 3: ed.hide, 8: ed.compound, 0: ed.fit, '=': () => ed.zoomBy(1.25), '+': () => ed.zoomBy(1.25), '-': () => ed.zoomBy(0.8),
    }[k];
    else act = {
      delete: ed.remove, backspace: ed.remove, escape: ed.deselect, enter: ed.finishPen,
      arrowleft: () => ed.nudge(e.shiftKey ? -10 : -1, 0), arrowright: () => ed.nudge(e.shiftKey ? 10 : 1, 0),
      arrowup: () => ed.nudge(0, e.shiftKey ? -10 : -1), arrowdown: () => ed.nudge(0, e.shiftKey ? 10 : 1),
      ' ': () => (ed.space = true), o: () => ed.flip('x'),
    }[k] ?? (tools ? () => ed.setTool(tools[0]) : null);
    if (act) { e.preventDefault(); act(); }
  }
  const run = (fn) => { const msg = fn(getEditor()); if (typeof msg === 'string') notify(msg, 'error'); };
</script>

<svelte:window onkeydown={key} onkeyup={(e) => e.key === ' ' && getEditor() && (getEditor().space = false)} />

<div class="workspace">
  <div class="rail" role="toolbar" aria-label="Drawing tools">
    {#each TOOLS as t}
      {#if t}
        {@const Icon = t[2]}
        <button class="icon ghost" class:on={ui.tool === t[0]} title={t[1]} aria-label={t[1]} onclick={() => getEditor().setTool(t[0])}><Icon size={17} /></button>
      {:else}<hr />{/if}
    {/each}
  </div>

  <div class="center">
    <div class="bar">
      <button onclick={() => picker.click()}><I.Upload size={14} /> Import</button>
      <input bind:this={picker} data-testid="import-art" type="file" hidden multiple accept=".svg,.eps,.ai,.dxf,.png,.jpg,.jpeg,.webp,.bmp"
        onchange={async (e) => { const input = e.currentTarget; for (const f of [...input.files]) await importArt(f); input.value = ''; }} />
      <button class="icon ghost" title="Line up with a camera" aria-label="Line up with a camera" onclick={() => (ui.modal = 'camera')}><I.Camera size={15} /></button>
      <button class="icon ghost" title="Export SVG" aria-label="Export SVG" onclick={async () => { await window.tc.save(`${app.project.name}.svg`, getEditor().exportSVG()); }}><I.FileCode size={15} /></button>
      <span class="sep"></span>
      <button class="icon ghost" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!ui.sel.canUndo} onclick={() => getEditor().undo()}><I.Undo2 size={15} /></button>
      <button class="icon ghost" title="Redo" aria-label="Redo" disabled={!ui.sel.canRedo} onclick={() => getEditor().redo()}><I.Redo2 size={15} /></button>
      <span class="sep"></span>
      {#each [['unite', 'Unite', I.SquaresUnite], ['subtract', 'Subtract', I.SquaresSubtract], ['intersect', 'Intersect', I.SquaresIntersect], ['exclude', 'Exclude overlap', I.SquaresExclude]] as [op, label, Icon]}
        <button class="icon ghost" title={label} aria-label={label} disabled={ui.sel.count < 2} onclick={() => run((e) => e.boolean(op))}><Icon size={15} /></button>
      {/each}
      <span class="sep"></span>
      {#each [['left', 'Align left', I.AlignStartVertical], ['centerX', 'Align centre', I.AlignCenterVertical], ['right', 'Align right', I.AlignEndVertical], ['top', 'Align top', I.AlignStartHorizontal], ['centerY', 'Align middle', I.AlignCenterHorizontal], ['bottom', 'Align bottom', I.AlignEndHorizontal]] as [edge, label, Icon]}
        <button class="icon ghost" title={label} aria-label={label} disabled={!ui.sel.count} onclick={() => run((e) => e.align(edge))}><Icon size={15} /></button>
      {/each}
      <span class="sep"></span>
      <button class="icon ghost" class:on={snap} title="Snap to 5 mm grid" aria-label="Snap to grid" onclick={() => { snap = !snap; getEditor().snap = snap; }}><I.Magnet size={15} /></button>
      <button class="icon ghost" title="Fit stock to window" aria-label="Fit to window" onclick={() => getEditor().fit()}><I.Maximize size={15} /></button>
    </div>
    <div class="stage"><canvas bind:this={canvas} data-testid="canvas" data-paper-resize="true"></canvas>
      <div class="legend muted">{app.project.stock.w} × {app.project.stock.h} × {app.project.stock.t} mm stock, green dot is X0 Y0</div>
    </div>
  </div>

  <div class="side"><DesignPanel /></div>
</div>

{#if textAt}<TextDialog at={textAt} onclose={() => (textAt = null)} />{/if}

<style>
  .rail { display: flex; flex-direction: column; gap: 3px; width: 45px; flex: none; padding: 8px 7px; overflow-x: hidden; scrollbar-width: none; background: var(--panel); border-right: 1px solid var(--line); overflow-y: auto; }
  .rail hr { width: 100%; border: 0; border-top: 1px solid var(--line); margin: 4px 0; }
  .center { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .bar { display: flex; align-items: center; gap: 1px; height: 42px; flex: none; padding: 0 8px; background: var(--panel); border-bottom: 1px solid var(--line); overflow-x: auto; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .legend { position: absolute; left: 12px; bottom: 9px; font-size: 11px; pointer-events: none; }
</style>
