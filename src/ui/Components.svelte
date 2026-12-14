<script>
  // Images and 3D bodies that shape the relief surface.
  import * as THREE from 'three';
  import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
  import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
  import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
  import { Trash2 } from '@lucide/svelte';
  import { app, ui, notify } from './state.svelte.js';
  import { addImage, turnSideways, traceImage, newHeightmap, readFile, uid, openStudio } from './project.svelte.js';
  import Num from './Num.svelte';

  let imagePicker, modelPicker, mapPicker;
  let shape = $state('sphere');

  const soup = (geometry) => Float32Array.from((geometry.index ? geometry.toNonIndexed() : geometry).attributes.position.array);
  function addModel(name, tris, mode) {
    const { stock } = app.project;
    const w = +(Math.min(stock.w, stock.h) * 0.5).toFixed(1);
    app.project.components.push({ id: uid(), kind: 'model', name, mode, tris, x: stock.w / 2, y: stock.h / 2, w, depth: Math.min(6, stock.t / 2), z: 0, rx: 0, ry: 0, rz: 0 });
    ui.stale = true;
  }
  function addPrimitive() {
    const g = {
      sphere: () => new THREE.SphereGeometry(1, 64, 48),
      box: () => new THREE.BoxGeometry(2, 2, 1),
      cylinder: () => new THREE.CylinderGeometry(1, 1, 1, 64).rotateX(Math.PI / 2),
      cone: () => new THREE.ConeGeometry(1, 1.2, 64).rotateX(Math.PI / 2),
      pyramid: () => new THREE.ConeGeometry(1, 1, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4),
      torus: () => new THREE.TorusGeometry(1, 0.35, 32, 96),
    }[shape]();
    addModel(shape[0].toUpperCase() + shape.slice(1), soup(g), shape === 'torus' || shape === 'pyramid' || shape === 'cone' ? 'add' : 'cut');
  }
  async function importModel(file) {
    try {
      const ext = file.name.split('.').pop().toLowerCase();
      let tris;
      if (ext === 'stl') tris = soup(new STLLoader().parse(await readFile(file, 'readAsArrayBuffer')));
      else {
        const root = ext === 'obj' ? new OBJLoader().parse(await readFile(file)) : new ThreeMFLoader().parse(await readFile(file, 'readAsArrayBuffer'));
        root.updateMatrixWorld(true);
        const all = [];
        root.traverse((o) => { if (o.isMesh) for (const v of soup(o.geometry.clone().applyMatrix4(o.matrixWorld))) all.push(v); });
        tris = Float32Array.from(all);
      }
      if (tris.length < 9) throw new Error('no triangles found');
      addModel(file.name, tris, 'add');
    } catch (e) {
      notify(`Could not load ${file.name}: ${e.message}`, 'error');
    }
  }
  const set = (obj, key, v) => { obj[key] = v; ui.stale = true; };
  function centre(c) {
    const { stock } = app.project, image = c.kind === 'image';
    set(c, 'x', +(image ? (stock.w - c.w) / 2 : stock.w / 2).toFixed(1));
    set(c, 'y', +(image ? (stock.h - c.h) / 2 : stock.h / 2).toFixed(1));
  }
  const remove = (id) => { app.project.components = app.project.components.filter((c) => c.id !== id); ui.stale = true; };
</script>

<section>
  <h3>Relief: images and 3D models</h3>
  <div class="grid2">
    <button onclick={() => imagePicker.click()}>Add image</button>
    <button onclick={() => mapPicker.click()}>Add heightmap</button>
    <button onclick={newHeightmap}>Paint heightmap</button>
    <button onclick={() => modelPicker.click()}>Add 3D file</button>
    <select aria-label="Primitive shape" bind:value={shape}>
      {#each ['sphere', 'box', 'cylinder', 'cone', 'pyramid', 'torus'] as s}<option value={s}>{s[0].toUpperCase() + s.slice(1)}</option>{/each}
    </select>
    <button onclick={addPrimitive}>Add shape</button>
  </div>
  <input bind:this={imagePicker} data-testid="add-image" type="file" hidden accept="image/*" onchange={(e) => { if (e.currentTarget.files[0]) addImage(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
  <input bind:this={mapPicker} data-testid="add-heightmap" type="file" hidden accept="image/*" onchange={(e) => { if (e.currentTarget.files[0]) addImage(e.currentTarget.files[0], { heightmap: true }); e.currentTarget.value = ''; }} />
  <input bind:this={modelPicker} data-testid="add-model" type="file" hidden accept=".stl,.obj,.3mf" onchange={(e) => { if (e.currentTarget.files[0]) importModel(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />

  {#each app.project.components as c (c.id)}
    <div class="item">
      <div class="row" style="flex-wrap: nowrap">
        {#if c.kind === 'image'}<img src={c.src} alt="" />{/if}
        <strong>{c.name}</strong>
        <button class="icon ghost" aria-label={'Remove ' + c.name} onclick={() => remove(c.id)}><Trash2 size={13} /></button>
      </div>
      {#if c.kind === 'image' || c.mode === 'add'}
        {#if !c.heightmap}
          <label class="field">Carving style
            <select aria-label="Carving style" value={c.style ?? 'recess'} onchange={(e) => set(c, 'style', e.currentTarget.value)}>
              <option value="recess">Raised, background cleared</option><option value="carved">Carve only the picture</option>
            </select>
          </label>
        {/if}
        {#if c.style !== 'carved'}
          <label class="field">Background
            <select aria-label="Background shape" value={c.frame ?? (c.kind === 'model' ? 'rect' : 'photo')} onchange={(e) => set(c, 'frame', e.currentTarget.value)}>
              <option value="square">Square</option><option value="rect">Rectangle</option><option value="circle">Circle</option>{#if c.kind === 'image'}<option value="photo">Picture size</option>{/if}
            </select>
          </label>
          {#if (c.frame ?? (c.kind === 'model' ? 'rect' : 'photo')) !== 'photo'}
            <label class="field">Border <Num label="Border" value={c.border ?? 4} onchange={(v) => set(c, 'border', Math.max(0, v))} /></label>
          {/if}
        {/if}
        <button style="width: 100%; margin-top: 7px" onclick={() => centre(c)}>Centre on stock</button>
      {/if}
      {#if c.kind === 'image'}
        <label class="field">Carve depth <Num label="Carve depth" value={c.depth} onchange={(v) => set(c, 'depth', Math.max(0.2, v))} /></label>
        <label class="field">Width <Num label="Image width" value={c.w} onchange={(v) => { const r = c.h / c.w; set(c, 'w', v); set(c, 'h', +(v * r).toFixed(2)); }} /></label>
        <label class="field">Left / front <span class="grid2"><Num label="Image X" value={c.x} onchange={(v) => set(c, 'x', v)} /><Num label="Image Y" value={c.y} onchange={(v) => set(c, 'y', v)} /></span></label>
        <div class="row" style="margin-top: 9px">
          <button class="primary" onclick={() => (ui.modal = { image: c.id })}>Adjust image</button>
          <button onclick={() => turnSideways(c)}>{c.turn ? 'Stand upright' : 'Turn sideways'}</button>
          <button onclick={() => (ui.modal = { edit: c.id })}>{c.heightmap ? 'Sculpt' : 'Edit photo'}</button>
          {#if !c.heightmap}<button onclick={() => openStudio('photocraft', c)}>Edit in Photo mode</button>{/if}
          <button onclick={() => traceImage(c)}>Trace to vectors</button>
        </div>
      {:else}
        <label class="field">Use as
          <select aria-label="Model mode" value={c.mode} onchange={(e) => set(c, 'mode', e.currentTarget.value)}>
            <option value="add">Raised carving</option><option value="cut">Boolean cut-out</option>
          </select>
        </label>
        <label class="field">Width <Num label="Model width" value={c.w} onchange={(v) => set(c, 'w', Math.max(1, v))} /></label>
        {#if c.mode === 'add'}
          <label class="field">Relief height <Num label="Relief height" value={c.depth} onchange={(v) => set(c, 'depth', Math.max(0.2, v))} /></label>
        {:else}
          <label class="field">Centre height <Num label="Centre height" value={c.z} onchange={(v) => set(c, 'z', v)} /></label>
          <p class="hint">0 sits the middle of the shape on the surface, so a sphere cuts a half-round bowl. Negative goes deeper.</p>
        {/if}
        <label class="field">Position X / Y <span class="grid2"><Num label="Model X" value={c.x} onchange={(v) => set(c, 'x', v)} /><Num label="Model Y" value={c.y} onchange={(v) => set(c, 'y', v)} /></span></label>
        <label class="field">Rotate X Y Z <span class="grid3">{#each ['rx', 'ry', 'rz'] as k}<Num raw step={15} label={'Rotate ' + k[1]} value={c[k]} onchange={(v) => set(c, k, v)} />{/each}</span></label>
      {/if}
    </div>
  {/each}
</section>

<style>
  .item { margin-top: 12px; padding: 10px; border-radius: 8px; background: #2b2d30; }
  img { width: 30px; height: 30px; object-fit: cover; border-radius: 4px; }
  strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
</style>
