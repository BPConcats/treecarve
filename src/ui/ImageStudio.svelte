<script>
  // Full-size tuning screen: photo on the left, live carved preview on the right.
  import { app, ui, getEditor, notify } from './state.svelte.js';
  import { loadImage, analyzePhoto, cropImage, IMAGE_PRESETS } from './project.svelte.js';
  import { processImage } from '../core/heightmap.js';
  import { segmentSubject } from '../core/portrait.js';

  let { component: c } = $props();
  let canvas, img = $state.raw(null), cached = { key: '', mask: null };

  const SLIDERS = [
    ['Shape', [['lift', 'Roundness', 0, 1, 'How much the subject puffs out from its outline'], ['trim', 'Cut-out tightness', 0, 1, 'Higher removes more of the background']]],
    ['Detail', [['detail', 'Fine detail', 0, 2.5, 'Hair strands, eyelashes, fabric'], ['detailSize', 'Detail size', 0.4, 4, 'Small picks up freckles, large picks up folds'], ['clarity', 'Definition', 0, 1.5, 'Separates features such as nose and lips'], ['smooth', 'Smoothing', 0, 8, 'Removes grain and noise']]],
    ['Tone', [['contrast', 'Contrast', 0.4, 2.5, ''], ['gamma', 'Midtones', 0.3, 3, ''], ['cutoff', 'Flatten low areas', 0, 0.8, '']]],
  ];

  const MAP_SLIDERS = [['Levels', [['contrast', 'Steepness', 0.25, 3, 'Higher makes changes in level sharper'], ['gamma', 'Midtones', 0.3, 3, 'Raises or lowers the middle heights'], ['smooth', 'Soften edges', 0, 8, 'Turns cliffs into slopes'], ['cutoff', 'Flatten low areas', 0, 0.8, '']]]];
  const maxDepth = $derived(Math.max(1, Math.min(20, app.project.stock.t - 1)));

  // Drag a box on the photo to crop it.
  // The same pointer handling also picks a subject and paints keep / erase strokes.
  let photo, tool = $state(null), box = $state(null), start = null, stroke = null;
  let brush = $state(0.04), overlay, mask = $state.raw(null);
  function at(e) {
    const r = photo.getBoundingClientRect(), k = Math.min(r.width / photo.naturalWidth, r.height / photo.naturalHeight);
    const w = photo.naturalWidth * k, h = photo.naturalHeight * k;
    const clamp = (v) => Math.min(1, Math.max(0, v));
    return [clamp((e.clientX - r.left - (r.width - w) / 2) / w), clamp((e.clientY - r.top - (r.height - h) / 2) / h)];
  }
  function down(e) {
    if (!tool) return;
    photo.setPointerCapture(e.pointerId);
    if (tool === 'crop' || tool === 'subject') { start = at(e); box = [...start, 0, 0]; return; }
    c.opts.strokes = [...(c.opts.strokes ?? []), { keep: tool === 'keep', size: brush, pts: [at(e)] }];
    stroke = c.opts.strokes.at(-1);
    c.opts.cutout = true;
    ui.stale = true;
  }
  function move(e) {
    if (stroke) return void stroke.pts.push(at(e));
    if (!start) return;
    const p = at(e);
    box = [Math.min(start[0], p[0]), Math.min(start[1], p[1]), Math.abs(p[0] - start[0]), Math.abs(p[1] - start[1])];
  }
  // Outline of the dragged box, positioned over the letterboxed picture.
  const marker = $derived.by(() => {
    if (!box || !photo) return null;
    const W = photo.clientWidth, H = photo.clientHeight, k = Math.min(W / photo.naturalWidth, H / photo.naturalHeight);
    const w = photo.naturalWidth * k, h = photo.naturalHeight * k;
    return `left:${photo.offsetLeft + (W - w) / 2 + box[0] * w}px;top:${photo.offsetTop + (H - h) / 2 + box[1] * h}px;width:${box[2] * w}px;height:${box[3] * h}px`;
  });
  async function applyBox() {
    const chosen = $state.snapshot(box), was = tool;
    tool = null;
    box = null;
    if (was === 'crop') return cropImage(c, chosen);
    c.opts.subject = chosen;
    c.opts.cutout = true;
    ui.stale = true;
    await analyzePhoto(c);
  }
  async function clearEdits() {
    c.opts.subject = c.opts.strokes = undefined;
    ui.stale = true;
    await analyzePhoto(c);
  }
  // Shade whatever will be removed, so the choice is visible on the photo itself.
  $effect(() => {
    if (!overlay || !photo) return;
    if (!mask || !c.opts.cutout) return void (overlay.width = 1);
    overlay.width = mask.w;
    overlay.height = mask.h;
    const g = overlay.getContext('2d'), px = g.createImageData(mask.w, mask.h);
    for (let i = 0; i < mask.data.length; i++) if (!mask.data[i]) px.data.set([214, 60, 60, 140], i * 4);
    g.putImageData(px, 0, 0);
  });

  $effect(() => { loadImage(c.src, 460, c.heightmap ? '#000' : '#fff').then((i) => (img = i)); });
  $effect(() => {
    if (!img || !canvas) return;
    const o = $state.snapshot(c.opts);
    if (c.ai) o.ai = c.ai;
    const timer = setTimeout(() => draw(img, o), 40);
    return () => clearTimeout(timer);
  });

  function draw(source, o) {
    if (o.cutout && !o.outline && !o.ai) {
      const key = `${o.trim}`;
      if (cached.key !== key) cached = { key, mask: segmentSubject(source, o.trim) };
      o.mask = cached.mask;
    }
    const { w, h, data: z, mask: cut } = processImage(source, o);
    mask = cut && { w, h, data: cut };
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d'), out = g.createImageData(w, h);
    // Relief exaggeration follows carve depth so the preview matches the proportions.
    const k = (c.depth / c.w) * w * 0.5;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const dx = (z[y * w + Math.min(w - 1, x + 1)] - z[y * w + Math.max(0, x - 1)]) * k;
        const dy = (z[Math.min(h - 1, y + 1) * w + x] - z[Math.max(0, y - 1) * w + x]) * k;
        // Light from the top left, so raised areas read as raised.
        const lit = Math.max(0, (dx * 0.55 + dy * 0.55 + 0.63) / Math.hypot(dx, dy, 1));
        const shade = 0.25 + 0.72 * lit + 0.18 * z[i];
        out.data.set([Math.min(255, 196 * shade), Math.min(255, 138 * shade), Math.min(255, 80 * shade), 255], i * 4);
      }
    g.putImageData(out, 0, 0);
  }

  const set = (key, value) => { c.opts[key] = value; ui.stale = true; };
  function preset(name) {
    Object.assign(c.opts, IMAGE_PRESETS[name]);
    // A lithophane is about 3 mm of relief over a thin floor that lets light through.
    if (name === 'Lithophane') Object.assign(c, { depth: Math.max(1, Math.min(3, app.project.stock.t - 0.8)), frame: 'photo', style: 'recess' });
    c.opts.outline = undefined;
    ui.stale = true;
  }
  function useOutline() {
    const stockShapes = getEditor().shapes(getEditor().info().ids).filter((s) => s.closed);
    if (!getEditor().info().count || !stockShapes.length) return notify('Draw around the subject with the pencil or pen, select that shape, then press this again.', 'error');
    c.opts.outline = stockShapes.map((s) => s.pts.map(([x, y]) => {
      const u = (x - c.x) / c.w, v = 1 - (y - c.y) / c.h;
      return c.turn ? [v, 1 - u] : [u, v];
    }));
    set('cutout', true);
  }
</script>

<div class="modal-back">
  <div class="studio" role="dialog" aria-label="Adjust image">
    <div class="views">
      <figure>
        <img bind:this={photo} class:tooling={tool} src={c.src} alt="Original" draggable="false" onpointerdown={down} onpointermove={move} onpointerup={() => { start = null; stroke = null; }} />
        <canvas bind:this={overlay} class="shade" aria-hidden="true"></canvas>
        {#if marker}<div class="marker" style={marker}></div>{/if}
        <figcaption>
          {#if tool === 'crop' || tool === 'subject'}
            Drag a box around {tool === 'crop' ? 'what to keep' : 'the person or pet'}
            <button class="primary" disabled={!box || box[2] < 0.05 || box[3] < 0.05} onclick={applyBox}>{tool === 'crop' ? 'Apply crop' : 'Use this subject'}</button>
            <button class="ghost" onclick={() => { tool = null; box = null; }}>Cancel</button>
          {:else if tool}
            Paint to {tool === 'keep' ? 'keep' : 'erase'}
            <button class:on={tool === 'keep'} onclick={() => (tool = 'keep')}>Keep</button>
            <button class:on={tool === 'erase'} onclick={() => (tool = 'erase')}>Erase</button>
            <input type="range" aria-label="Brush size" min="0.01" max="0.12" step="0.01" bind:value={brush} />
            <button class="primary" onclick={() => (tool = null)}>Finish</button>
          {:else}
            <button onclick={() => (tool = 'crop')}>Crop</button>
            {#if !c.heightmap}
              <button onclick={() => (tool = 'subject')}>Choose subject</button>
              <button onclick={() => (tool = 'erase')}>Brush</button>
              {#if c.opts.subject || c.opts.strokes?.length}<button class="ghost" onclick={clearEdits}>Reset selection</button>{/if}
            {/if}
            {#if c.original}<button class="ghost" onclick={() => cropImage(c, null)}>Undo crop</button>{/if}
          {/if}
        </figcaption>
      </figure>
      <figure><canvas bind:this={canvas} data-testid="relief-preview"></canvas><figcaption>Carving preview{c.opts.cutout && !c.heightmap ? ', red on the photo is removed' : ''}</figcaption></figure>
    </div>
    <div class="controls">
      {#if c.heightmap}
      <section>
        <h3>Heightmap</h3>
        <p class="hint">White stays high and black is cut deepest.</p>
        <label class="check"><input type="checkbox" aria-label="Inverse" checked={c.opts.invert} onchange={(e) => set('invert', e.currentTarget.checked)} /> Inverse</label>
      </section>
      {:else}
      <section>
        <h3>Presets</h3>
        <div class="row">{#each Object.keys(IMAGE_PRESETS) as name}<button onclick={() => preset(name)}>{name}</button>{/each}</div>
        <label class="check"><input type="checkbox" aria-label="Cut out background" checked={c.opts.cutout} onchange={(e) => set('cutout', e.currentTarget.checked)} /> Cut out background</label>
        <label class="check"><input type="checkbox" aria-label="Inverse" checked={c.opts.invert} onchange={(e) => set('invert', e.currentTarget.checked)} /> Inverse (dark areas stand proud)</label>
        <div class="row" style="margin-top: 8px">
          {#if c.opts.outline}<button onclick={() => set('outline', undefined)}>Back to automatic cut-out</button>
          {:else}<button onclick={useOutline}>Use selected shape as cut-out</button>{/if}
          {#if !c.ai}<button class="primary" disabled={!!ui.busy} onclick={() => analyzePhoto(c, { download: true })}>Improve with AI</button>
          {:else}<button class="ghost" onclick={() => { c.ai = undefined; ui.stale = true; }}>Use basic cut-out</button>{/if}
        </div>
        <p class="hint">{c.ai ? 'AI depth and cut-out are on.' : 'First use downloads 144 MB, then works offline.'}</p>
      </section>
      {/if}
      <section>
        <h3>Height</h3>
        <div class="slider" title="How far down the lowest point is cut">
          <span>Carve height</span>
          <input type="range" aria-label="Carve height" min="0.5" max={maxDepth} step="0.25" value={c.depth} oninput={(e) => { c.depth = +e.currentTarget.value; ui.stale = true; }} />
          <output>{c.depth}</output>
        </div>
        <p class="hint">In millimetres. A taller carving has steeper sides and takes longer.</p>
      </section>
      {#each c.heightmap ? MAP_SLIDERS : SLIDERS as [group, list]}
        <section>
          <h3>{group}</h3>
          {#each list as [key, label, lo, hi, help]}
            <div class="slider" title={help}>
              <span>{label}</span>
              <input type="range" aria-label={label} min={lo} max={hi} step="0.05" value={c.opts[key] ?? 0} oninput={(e) => set(key, +e.currentTarget.value)} />
              <output>{(+(c.opts[key] ?? 0)).toFixed(2)}</output>
            </div>
          {/each}
        </section>
      {/each}
      <div class="done"><button class="primary big" onclick={() => (ui.modal = null)}>Done</button></div>
    </div>
  </div>
</div>

<style>
  .studio { display: flex; width: min(1220px, 95vw); height: min(780px, 92vh); background: var(--panel); border-radius: 12px; overflow: hidden; box-shadow: 0 24px 70px rgb(0 0 0 / 0.55); }
  .views { flex: 1; min-width: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 14px; padding: 18px; background: #141517; }
  figure { margin: 0; min-width: 0; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; }
  img, figure > canvas { width: 100%; height: calc(min(780px, 92vh) - 130px); object-fit: contain; }
  figcaption { color: var(--muted); display: flex; gap: 8px; align-items: center; min-height: 30px; }
  figure { position: relative; }
  img.tooling { cursor: crosshair; touch-action: none; }
  .marker { position: absolute; border: 2px solid var(--accent); box-shadow: 0 0 0 999px rgb(0 0 0 / 0.35); pointer-events: none; }
  .views { overflow: hidden; }
  figure > canvas.shade { position: absolute; left: 0; top: 0; height: calc(min(780px, 92vh) - 130px); pointer-events: none; }
  figcaption { flex-wrap: wrap; justify-content: center; }
  figcaption input { width: 90px; }
  .controls { width: 340px; flex: none; overflow-y: auto; }
  .check { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
  .slider { display: grid; grid-template-columns: 112px 1fr 34px; gap: 8px; align-items: center; margin-top: 8px; }
  .slider span { color: var(--muted); }
  output { text-align: right; font-variant-numeric: tabular-nums; }
  .done { position: sticky; bottom: 0; padding: 12px 14px; background: var(--panel); display: grid; }
</style>
