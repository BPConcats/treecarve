<script>
  import { Eye, EyeOff, Lock, Unlock, Plus, Trash2 } from '@lucide/svelte';
  import { app, ui, getEditor, notify, profileOf, setup, saveSetup } from './state.svelte.js';
  import { MACHINES, MATERIALS } from '../core/tools.js';
  import Num from './Num.svelte';
  import { useTemplate } from './project.svelte.js';
  import { TEMPLATES } from '../core/templates.js';
  import Components from './Components.svelte';

  const p = $derived(app.project);
  let offset = $state(2), cols = $state(3), rows = $state(2), gap = $state(3);
  const touch = () => (ui.stale = true);
</script>

{#if ui.sel.count}
  <section>
    <h3>Selection{ui.sel.count > 1 ? ` (${ui.sel.count})` : ''}</h3>
    <div class="grid4">
      {#each ['x', 'y', 'w', 'h'] as k}
        <span class="muted">{k.toUpperCase()}</span><Num label={'Selection ' + k} value={ui.sel[k]} onchange={(v) => getEditor().setBounds(k, v)} />
      {/each}
    </div>
    <div class="row" style="margin-top: 8px">
      <button onclick={() => getEditor().rotate(90)}>Rotate 90°</button>
      <button onclick={() => getEditor().flip('x')}>Flip H</button>
      <button onclick={() => getEditor().flip('y')}>Flip V</button>
      <button onclick={() => getEditor().group()}>Group</button>
      <button onclick={() => getEditor().ungroup()}>Ungroup</button>
      <button onclick={() => getEditor().order(true)}>To front</button>
      <button onclick={() => getEditor().order(false)}>To back</button>
      <button onclick={() => getEditor().duplicate()}>Duplicate</button>
      <button onclick={() => getEditor().distribute('x')}>Space H</button>
      <button onclick={() => getEditor().distribute('y')}>Space V</button>
      <button onclick={() => getEditor().simplify()}>Simplify</button>
      {#if ui.tool === 'node'}<button onclick={() => getEditor().toggleSmooth()}>Smooth / corner</button>{/if}
    </div>
    <div class="row" style="margin-top: 8px; flex-wrap: nowrap">
      <Num label="Offset distance" value={offset} onchange={(v) => (offset = v)} />
      <button onclick={() => { const m = getEditor().offset(offset); if (m) notify(m, 'error'); }}>Offset path</button>
    </div>
    <div class="row" style="margin-top: 8px; flex-wrap: nowrap">
      <Num label="Repeat across" value={cols} onchange={(v) => (cols = Math.max(1, Math.round(v)))} />
      <Num label="Repeat up" value={rows} onchange={(v) => (rows = Math.max(1, Math.round(v)))} />
      <Num label="Repeat gap" value={gap} onchange={(v) => (gap = v)} />
      <button onclick={() => { const m = getEditor().array(cols, rows, gap); if (m) notify(m, 'error'); }}>Repeat</button>
    </div>
  </section>
{/if}

<section>
  <select aria-label="Start from an example" value="" onchange={(e) => { if (e.currentTarget.value) useTemplate(e.currentTarget.value); e.currentTarget.value = ''; }}>
    <option value="">Start from an example project…</option>
    {#each Object.entries(TEMPLATES) as [id, t]}<option value={id}>{t.name}</option>{/each}
  </select>
</section>

<section>
  <h3>Stock and machine</h3>
  <label class="field">Machine
    <select aria-label="Machine" value={setup.id} onchange={(e) => { setup.id = e.currentTarget.value; saveSetup(); touch(); }}>
      {#each Object.entries(MACHINES) as [id, m]}<option value={id}>{m.name}</option>{/each}
    </select>
  </label>
  <button style="width: 100%; margin-top: 7px" onclick={() => (ui.modal = 'setup')}>Customize machine size and speeds</button>
  <label class="field">Material
    <select aria-label="Material" value={p.material} onchange={(e) => { p.material = e.currentTarget.value; touch(); }}>
      {#each Object.entries(MATERIALS) as [id, m]}<option value={id}>{m.name}</option>{/each}
    </select>
  </label>
  <label class="field">Width <Num label="Stock width" value={p.stock.w} onchange={(v) => { p.stock.w = Math.max(10, v); touch(); }} /></label>
  <label class="field">Height <Num label="Stock height" value={p.stock.h} onchange={(v) => { p.stock.h = Math.max(10, v); touch(); }} /></label>
  <label class="field">Thickness <Num label="Stock thickness" value={p.stock.t} onchange={(v) => { p.stock.t = Math.max(1, v); touch(); }} /></label>
  <label class="field">X0 Y0 is at
    <select aria-label="Zero position" value={p.origin} onchange={(e) => { p.origin = e.currentTarget.value; touch(); }}>
      <option value="front-left">Front-left corner</option><option value="center">Centre of stock</option>
    </select>
  </label>
  <label class="field">Lift height <Num label="Lift height" value={p.safeZ} onchange={(v) => { p.safeZ = Math.max(1, v); touch(); }} /></label>
  <label class="field">Units
    <select aria-label="Units" bind:value={p.units}><option value="mm">Millimetres</option><option value="in">Inches</option></select>
  </label>
  {#if p.stock.w > profileOf().x || p.stock.h > profileOf().y}
    <p class="hint" style="color: var(--warn)">Stock is larger than this machine's {profileOf().x} × {profileOf().y} mm travel.</p>
  {/if}
</section>

<Components />

<section>
  <div class="row" style="justify-content: space-between"><h3 style="margin: 0">Layers</h3>
    <button class="icon ghost" title="New layer" aria-label="New layer" onclick={() => getEditor().layer.add()}><Plus size={14} /></button></div>
  {#each ui.sel.layers as l (l.name)}
    <div class="layer" class:active={l.active}>
      <button class="icon ghost" aria-label={'Show or hide ' + l.name} onclick={() => getEditor().layer.toggle(l.name, 'visible')}>{#if l.visible}<Eye size={14} />{:else}<EyeOff size={14} />{/if}</button>
      <button class="icon ghost" aria-label={'Lock ' + l.name} onclick={() => getEditor().layer.toggle(l.name, 'locked')}>{#if l.locked}<Lock size={14} />{:else}<Unlock size={14} />{/if}</button>
      <button class="ghost name" onclick={() => getEditor().layer.activate(l.name)}>{l.name}<span class="muted">{l.count}</span></button>
      <button class="icon ghost" aria-label={'Delete ' + l.name} disabled={ui.sel.layers.length < 2} onclick={() => getEditor().layer.remove(l.name)}><Trash2 size={13} /></button>
    </div>
  {/each}
</section>

<style>
  .grid4 { display: grid; grid-template-columns: 14px 1fr 14px 1fr; gap: 6px; align-items: center; }
  .layer { display: flex; align-items: center; margin-top: 4px; border-radius: 6px; }
  .layer.active { background: var(--raised); }
  .name { flex: 1; justify-content: space-between; }
</style>
