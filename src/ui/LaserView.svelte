<script>
  import { Trash2 } from '@lucide/svelte';
  import { app, ui, machine, call, notify, getEditor, profileOf } from './state.svelte.js';
  import { loadImage } from './project.svelte.js';
  import { turnImage } from '../core/heightmap.js';
  import { analyze } from '../core/gcode.js';
  import { LASER_PRESETS, defaultsFor, linePaths, fillPaths, photoPaths, testGrid, bounds, laserGcode, laserFrame } from '../core/laser.js';
  import Num from './Num.svelte';
  import { shop, keep, ask, beginJob, dropJob } from './shop.svelte.js';
  import { applyKerf, innerFirst, rotaryScale } from '../core/shop.js';

  const KINDS = { line: 'Line (cut or score)', fill: 'Fill (engrave)', photo: 'Photo' };
  const COLORS = ['#e5484d', '#4c8dff', '#f5a524', '#a86bd6', '#2bb8a3', '#d6d9de'];
  app.project.laser ??= { layers: [], air: false, start: 'zero' };
  const job = $derived(app.project.laser);
  let test = $state(false), built = $state.raw([]), canvas, dot = $state(false);
  const images = new Map();

  function add(kind, extra = {}) {
    const ids = getEditor().info().ids;
    job.layers.push({ id: crypto.randomUUID(), name: KINDS[kind], ...defaultsFor(kind), itemIds: ids.length ? [...ids] : null, ...extra });
    test = false;
  }
  async function pathsFor(layer) {
    if (layer.kind === 'line') {
      const shapes = applyKerf(getEditor().shapes(layer.itemIds), layer.kerf);
      return linePaths(layer.inner === false ? shapes : innerFirst(shapes));
    }
    if (layer.kind === 'fill') return fillPaths(getEditor().shapes(layer.itemIds), layer);
    const all = app.project.components.filter((q) => q.kind === 'image');
    const c = all.find((q) => q.id === job.photoId) ?? all[0];
    if (!c) return [];
    if (!images.has(c.src)) images.set(c.src, await loadImage(c.src, 1200));
    const img = images.get(c.src);
    return photoPaths(c, c.turn ? turnImage(img) : img, layer);
  }
  let turn = 0;
  async function rebuild(snapshot, isTest) {
    const mine = ++turn;
    const next = isTest ? testGrid() : await Promise.all(snapshot.filter((l) => l.enabled).map(async (l) => ({ ...l, paths: await pathsFor(l) })));
    if (mine === turn) built = next;
  }
  $effect(() => {
    app.project.components.map((c) => [c.src, c.x, c.y, c.w, c.h, c.turn]);
    ui.sel.canUndo;
    rebuild($state.snapshot(job.layers), test);
  });

  const box = $derived(bounds(built));
  const bed = $derived(profileOf());
  const sMax = $derived(machine.settings['30'] ?? 1000);
  job.rotary ??= { on: false, type: 'chuck', diameter: 80, perTurn: 100, travel: 100 };
  job.combo ??= { on: false, dx: 0, dy: 0 };
  const yScale = $derived(rotaryScale(job.rotary));
  // After a carve: the laser sits beside the bit, so the bit's zero is shifted by the measured gap.
  const offset = () => {
    if (job.combo.on) return [-job.combo.dx, -job.combo.dy];
    return job.start === 'here' && box ? [machine.status.wpos[0] - box.min[0], machine.status.wpos[1] - box.min[1] * yScale] : [0, 0];
  };
  const gcode = () => laserGcode(built, { sMax, air: job.air, offset: offset(), yScale });
  const stats = $derived(box ? analyze(laserGcode(built, { sMax, yScale })) : null);
  const tooBig = $derived(box && (box.max[0] - box.min[0] > bed.x || (!job.rotary.on && box.max[1] - box.min[1] > bed.y)));
  const wraps = $derived(job.rotary.on && job.rotary.type === 'chuck' && box && box.max[1] - box.min[1] > Math.PI * job.rotary.diameter);

  let materialName = $state('');
  const SETTINGS = ['kind', 'speed', 'power', 'minPower', 'passes', 'interval', 'angle', 'dither', 'invert', 'kerf', 'inner'];
  function saveMaterial(layer) {
    const name = materialName.trim();
    if (!name) return notify('Type a name for this material first, such as "3 mm birch".', 'error');
    const entry = { name, ...Object.fromEntries(SETTINGS.map((k) => [k, layer[k]])) };
    shop.materials = [...shop.materials.filter((m) => m.name !== name), entry];
    layer.name = name;
    materialName = '';
    keep();
    notify(`Saved "${name}"`);
  }
  function forget(name) { shop.materials = shop.materials.filter((m) => m.name !== name); keep(); }
  function pick(n) {
    const own = shop.materials.find((m) => 'own:' + m.name === n), preset = own ?? LASER_PRESETS[n];
    if (preset) add(preset.kind, { ...$state.snapshot(preset), name: own ? own.name : n });
  }

  // Measuring the gap: burn a dot, then bring the bit tip onto it.
  let mark = $state.raw(null);
  async function burnDot() {
    if (!machine.connected) return notify('Connect on the Machine tab first.', 'error');
    if (!laserOn || !confirm('Burn a small dot here? Laser glasses on.')) return;
    mark = [...machine.status.wpos];
    await call('send', `M3 G1 F100 S${Math.max(1, Math.round(sMax / 10))}`);
    await call('send', 'G4 P0.3');
    await call('send', 'M5');
  }
  function onDot() {
    job.combo.dx = +(machine.status.wpos[0] - mark[0]).toFixed(2);
    job.combo.dy = +(machine.status.wpos[1] - mark[1]).toFixed(2);
    mark = null;
    notify(`Laser offset saved: X ${job.combo.dx}, Y ${job.combo.dy} mm`);
  }
  let picture = $state.raw(null);
  $effect(() => {
    if (!ui.backdrop) { picture = null; return; }
    const img = new Image();
    img.onload = () => (picture = img);
    img.src = ui.backdrop;
  });
  const running = $derived(['running', 'paused', 'draining', 'toolchange'].includes(machine.job.state));
  const laserOn = $derived(machine.settings['32'] === 1);

  $effect(() => {
    const g = canvas.getContext('2d'), s = app.project.stock;
    const w = Math.max(s.w, box?.max[0] ?? 0), h = Math.max(s.h, box?.max[1] ?? 0);
    const k = Math.min(1600 / w, 1100 / h);
    canvas.width = Math.ceil(w * k); canvas.height = Math.ceil(h * k);
    g.fillStyle = '#c99a66'; g.fillRect(0, canvas.height - s.h * k, s.w * k, s.h * k);
    if (picture) g.drawImage(picture, 0, canvas.height - s.h * k, s.w * k, s.h * k);
    g.lineCap = 'round';
    built.forEach((l) => {
      g.lineWidth = Math.max(1, (l.interval ?? 0.25) * k);
      const depth = Math.min(1, 0.35 + (l.power / 100) * 0.65);
      // One stroke per shade: a dithered photo has far too many segments to stroke one at a time.
      const shades = new Map();
      for (const { pts } of l.paths)
        for (let i = 1; i < pts.length; i++) {
          if (!(pts[i][2] > 0)) continue;
          const key = Math.ceil(pts[i][2] * 10);
          let path = shades.get(key);
          if (!path) shades.set(key, (path = new Path2D()));
          path.moveTo(pts[i - 1][0] * k, canvas.height - pts[i - 1][1] * k);
          path.lineTo(pts[i][0] * k, canvas.height - pts[i][1] * k);
        }
      for (const [key, path] of shades) {
        g.strokeStyle = `rgba(48, 24, 8, ${(key / 10) * depth})`;
        g.stroke(path);
      }
    });
  });

  function ready() {
    if (!box) return notify('Add a layer with something to burn first.', 'error');
    if (!machine.connected) return notify('Connect on the Machine tab first.', 'error');
    return true;
  }
  async function start() {
    if (!ready()) return;
    if (!laserOn) return notify('Laser mode is off. Press "Turn laser mode on" first.', 'error');
    if ((job.combo.on || job.start === 'zero') && !machine.zeroXY) return notify('Zero X and Y on the Machine tab, or start from the current position.', 'error');
    const checks = ['Laser glasses on', 'Venting or a window open', 'Material flat and the laser focused', 'Material is safe to laser (never PVC or vinyl)', 'I will stay with it until it finishes'];
    if (job.rotary.on) checks.push('Rotary plugged into the Y motor, object secure and free to turn');
    if (job.combo.on) checks.push('Material and zero not moved since carving, chips brushed off');
    if (!(await ask('Before the laser starts', checks))) return;
    const lines = gcode();
    beginJob({ name: app.project.name, type: 'laser' });
    try { await window.tc.grbl('start', lines); } catch (e) { dropJob(); notify(e.message, 'error'); }
  }
  async function frame(power) {
    if (!ready()) return;
    if (power && (!laserOn || !confirm(`Frame with the beam on at ${power}%. Laser glasses on?`))) return;
    await call('start', laserFrame(box, { offset: offset(), sMax, power, yScale }));
  }
  async function focusDot() {
    if (!machine.connected) return notify('Connect on the Machine tab first.', 'error');
    if (!dot && (!laserOn || !confirm('Turn on a 1% focus dot? Laser glasses on.'))) return;
    await call('send', dot ? 'M5' : `M3 G1 F100 S${Math.max(1, Math.round(sMax / 100))}`);
    dot = !dot;
  }
  async function mode(on) {
    if (!confirm(on ? 'Set $32=1 (laser mode) on the controller?' : 'Set $32=0 (spindle mode) on the controller?')) return;
    await call('send', `$32=${on ? 1 : 0}`);
    await call('send', '$$');
  }
  async function save() {
    if (!box) return notify('Add a layer with something to burn first.', 'error');
    if (await window.tc.save(`${app.project.name}-laser.nc`, laserGcode(built, { sMax, air: job.air, yScale }).join('\n') + '\n')) notify('Laser G-code saved');
  }
  const time = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
</script>

<div class="workspace" style="grid-template-columns: 1fr 300px">
  <div class="stage">
    <canvas bind:this={canvas} data-testid="laser-preview"></canvas>
    <div class="bar" data-testid="laser-summary">
      {#if stats}<b>{time(stats.seconds)}</b> estimated · {(box.max[0] - box.min[0]).toFixed(0)} × {(box.max[1] - box.min[1]).toFixed(0)} mm{:else}Nothing to burn yet{/if}
      {#if wraps}<span class="warn">Taller than the way round the object, so it would overlap itself</span>{/if}
      {#if tooBig}<span class="warn">Bigger than your machine ({bed.x} × {bed.y} mm)</span>{/if}
    </div>
  </div>
  <div class="side">
    <section>
      <h3>Layers</h3>
      <div class="row">
        <button onclick={() => add('line')}>Add line</button>
        <button onclick={() => add('fill')}>Add fill</button>
        <button onclick={() => add('photo')}>Add photo</button>
      </div>
      <select aria-label="Material preset" value="" style="margin-top: 7px" onchange={(e) => { pick(e.currentTarget.value); e.currentTarget.value = ''; }}>
        <option value="">Add from a material preset…</option>
        {#if shop.materials.length}<optgroup label="Your materials">{#each shop.materials as m}<option value={'own:' + m.name}>{m.name}</option>{/each}</optgroup>{/if}
        <optgroup label="Starting points">{#each Object.keys(LASER_PRESETS) as n}<option value={n}>{n}</option>{/each}</optgroup>
      </select>
      <label class="check" style="margin-top: 7px"><input type="checkbox" aria-label="Material test grid" bind:checked={test} /> Show material test grid instead</label>
      <p class="hint">Layers use the shapes selected on the Design tab, or all of them. Presets are starting points, so test first.</p>
    </section>

    {#if !test}
      {#each job.layers as layer, i (layer.id)}
        <section>
          <div class="row" style="flex-wrap: nowrap">
            <input type="checkbox" aria-label={`Enable layer ${i + 1}`} bind:checked={layer.enabled} />
            <span class="swatch" style:background={COLORS[i % COLORS.length]}></span>
            <b style="flex: 1">{layer.name}</b>
            <button class="icon ghost" aria-label={`Delete layer ${i + 1}`} onclick={() => job.layers.splice(i, 1)}><Trash2 size={14} /></button>
          </div>
          <label class="field">Speed (mm/min) <Num raw label="Laser speed" value={layer.speed} onchange={(v) => (layer.speed = Math.max(10, Math.round(v)))} /></label>
          <label class="field">Power (%) <Num raw label="Laser power" value={layer.power} onchange={(v) => (layer.power = Math.min(100, Math.max(0, v)))} /></label>
          <label class="field">Passes <Num raw label="Laser passes" value={layer.passes} onchange={(v) => (layer.passes = Math.max(1, Math.round(v)))} /></label>
          {#if layer.kind !== 'line'}<label class="field">Line spacing <Num label="Laser line spacing" value={layer.interval} onchange={(v) => (layer.interval = Math.max(0.05, v))} /></label>{/if}
          {#if layer.kind === 'fill'}<label class="field">Scan angle <Num raw label="Scan angle" value={layer.angle} onchange={(v) => (layer.angle = v)} /></label>{/if}
          {#if layer.kind === 'photo'}
            <select aria-label="Photo mode" bind:value={layer.dither}><option value="floyd">Dithered (Floyd-Steinberg)</option><option value="grayscale">Grayscale power</option><option value="threshold">Black and white</option></select>
            <label class="check"><input type="checkbox" aria-label="Invert photo" bind:checked={layer.invert} /> Invert (for slate or dark material)</label>
          {/if}
          {#if layer.kind === 'line'}
            <label class="field">Kerf (mm) <Num label="Laser kerf" value={layer.kerf ?? 0} onchange={(v) => (layer.kerf = Math.min(1, Math.max(0, v)))} /></label>
            <label class="check"><input type="checkbox" aria-label="Inner cuts first" checked={layer.inner !== false} onchange={(e) => (layer.inner = e.currentTarget.checked)} /> Inner cuts first</label>
          {/if}
          <div class="row" style="flex-wrap: nowrap; margin-top: 6px">
            <input type="text" aria-label={`Material name for layer ${i + 1}`} placeholder="Material name" bind:value={materialName} />
            <button onclick={() => saveMaterial(layer)}>Save</button>
            {#if shop.materials.some((m) => m.name === layer.name)}<button class="ghost" onclick={() => forget(layer.name)}>Forget</button>{/if}
          </div>
        </section>
      {/each}
    {/if}

    <section>
      <label class="check"><input type="checkbox" aria-label="Rotary" bind:checked={job.rotary.on} /> <b>Rotary (mugs and tumblers)</b></label>
      {#if job.rotary.on}
        <select aria-label="Rotary type" bind:value={job.rotary.type}><option value="chuck">Chuck: turns the object directly</option><option value="roller">Roller: object rests on wheels</option></select>
        {#if job.rotary.type === 'chuck'}
          <label class="field">Object diameter <Num label="Object diameter" value={job.rotary.diameter} onchange={(v) => (job.rotary.diameter = Math.max(5, v))} /></label>
          <label class="field">Y mm per full turn <Num raw label="Y per turn" value={job.rotary.perTurn} onchange={(v) => (job.rotary.perTurn = Math.max(1, v))} /></label>
          <p class="hint">Mark the object, jog Y until the mark comes round once, and enter how far Y moved.</p>
        {:else}
          <label class="field">Surface mm per 100 mm of Y <Num raw label="Surface travel" value={job.rotary.travel} onchange={(v) => (job.rotary.travel = Math.max(1, v))} /></label>
          <p class="hint">Jog Y by 100 mm and measure how far the object's surface went.</p>
        {/if}
      {/if}
    </section>

    <section>
      <label class="check"><input type="checkbox" aria-label="Laser after carving" bind:checked={job.combo.on} /> <b>Laser on top of a carving</b></label>
      {#if job.combo.on}
        <ol class="hint">
          <li>Zero with the bit and carve. Leave the material clamped.</li>
          <li>Fit the laser without bumping the gantry, and focus it.</li>
          <li>Press Frame, beam off, then Start laser.</li>
        </ol>
        <label class="field">Laser from bit, X <Num label="Laser offset X" value={job.combo.dx} onchange={(v) => (job.combo.dx = v)} /></label>
        <label class="field">Laser from bit, Y <Num label="Laser offset Y" value={job.combo.dy} onchange={(v) => (job.combo.dy = v)} /></label>
        <div class="grid2">
          <button onclick={burnDot} disabled={!machine.connected || running}>1. Burn a dot</button>
          <button onclick={onDot} disabled={!mark}>2. Bit is on the dot</button>
        </div>
        <p class="hint">Measure once on scrap: burn a dot, fit the bit, jog its tip onto the dot. Deep carvings change the focus distance.</p>
      {/if}
    </section>

    <section>
      <h3>Run</h3>
      <select aria-label="Start from" bind:value={job.start}><option value="zero">Start from work zero</option><option value="here">Start from current position (front left)</option></select>
      <label class="check"><input type="checkbox" aria-label="Air assist" bind:checked={job.air} /> Air assist (M8)</label>
      <label class="field">Framing power (%) <Num raw label="Framing power" value={job.framePower ?? 1} onchange={(v) => (job.framePower = Math.min(5, Math.max(0.2, v)))} /></label>
      <p class="hint">Raise it a little if you can't see the dot.</p>
      <p class="hint">Laser mode is {laserOn ? 'on' : 'off'}.</p>
      <div class="grid2">
        <button onclick={() => mode(!laserOn)} disabled={!machine.connected || running}>{laserOn ? 'Turn laser mode off' : 'Turn laser mode on'}</button>
        <button onclick={focusDot} disabled={!machine.connected || running}>{dot ? 'Focus dot off' : 'Focus dot'}</button>
        <button onclick={() => frame(job.framePower ?? 1)} disabled={running}>Frame</button>
        <button onclick={() => frame(0)} disabled={running}>Frame, beam off</button>
        <button onclick={save}>Save laser G-code</button>
        <button class="primary" onclick={start} disabled={running}>Start laser</button>
      </div>
    </section>
  </div>
</div>

<style>
  .stage { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 16px; gap: 10px; }
  canvas { flex: 1; min-height: 0; width: 100%; object-fit: contain; }
  .bar { padding: 8px 12px; background: var(--panel); border-radius: 8px; }
  .warn { color: #f5a524; margin-left: 12px; }
  .swatch { width: 10px; height: 10px; border-radius: 2px; }
</style>
