<script>
  import { Trash2, ChevronUp, ChevronDown, Wand2 } from '@lucide/svelte';
  import { app, ui, getEditor, profileOf } from './state.svelte.js';
  import { generate, addOperation, autoPlan, OP_NAMES } from './project.svelte.js';
  import { TOOLS, feedsFor, limitFeeds } from '../core/tools.js';
  import Preview3D from './Preview3D.svelte';
  import Num from './Num.svelte';

  let colorByTool = $state(true), showPaths = $state(false), adding = $state('');
  let open = $state(null);
  const p = $derived(app.project);
  const mins = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
  const auto = (op) => feedsFor(TOOLS.find((t) => t.id === op.tool), p.material, profileOf().rigidity);
  const actual = (op) => limitFeeds({ ...auto(op), ...$state.snapshot(op.params) }, profileOf(), p.speed ?? 1);
  const set = (op, key, v) => { op.params[key] = v; ui.stale = true; };
  function move(i, d) {
    const a = p.operations, j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    ui.stale = true;
  }
</script>

<div class="workspace">
  <div class="stage">
    <Preview3D result={ui.result} stock={p.stock} {colorByTool} {showPaths} />
    <div class="overlay top">
      <label><input type="checkbox" bind:checked={colorByTool} /> Colour by bit</label>
      <label><input type="checkbox" bind:checked={showPaths} /> Show toolpaths</label>
    </div>
    {#if ui.result}
      <div class="overlay bottom" data-testid="summary">
        <div><strong>{mins(ui.result.stats.seconds)}</strong><span class="muted">estimated</span></div>
        <div><strong>{ui.result.stats.changes}</strong><span class="muted">bit change{ui.result.stats.changes === 1 ? '' : 's'}</span></div>
        <div><strong>{(-ui.result.stats.min[2]).toFixed(1)} mm</strong><span class="muted">deepest</span></div>
        {#each ui.result.ops as o}<div class="row"><span class="swatch" style:background={o.color}></span>{o.name}</div>{/each}
      </div>
    {/if}
  </div>

  <div class="side">
    <section>
      <button class="big" style="width: 100%" onclick={autoPlan}><Wand2 size={15} /> Recommend bits and passes</button>
      {#each ui.notes ?? [] as n}<p class="hint">{n}</p>{/each}
      <div class="row" style="margin-top: 10px; flex-wrap: nowrap">
        <select aria-label="Operation to add" bind:value={adding} onchange={() => { if (adding) addOperation(adding); adding = ''; }}>
          <option value="">Add a pass manually…</option>
          {#each Object.entries(OP_NAMES) as [id, name]}<option value={id}>{name}</option>{/each}
        </select>
      </div>
      <p class="hint">Vector passes use the shapes selected on the Design tab, or everything if nothing is selected.</p>
    </section>

    <section>
      <h3>Cutting speed</h3>
      <div class="row" style="flex-wrap: nowrap">
        <input type="range" aria-label="Cutting speed" min="0.25" max="2" step="0.05" value={p.speed ?? 1} oninput={(e) => { p.speed = +e.currentTarget.value; ui.stale = true; }} />
        <strong style="width: 46px; text-align: right">{Math.round((p.speed ?? 1) * 100)}%</strong>
      </div>
      <p class="hint">100% is the safe starting point. It never goes past your machine's {profileOf().maxFeed} mm/min. You can also nudge speed while carving on the Machine tab.</p>
      <label class="field">Spindle RPM <Num raw label="Spindle RPM" placeholder="auto" value={p.rpm} onchange={(v) => { p.rpm = v > 0 ? Math.round(v) : undefined; ui.stale = true; }} /></label>
    </section>

    {#each p.operations as op, i (op.id)}
      {@const tool = TOOLS.find((t) => t.id === op.tool)}
      {@const f = auto(op)}
      <section class="op">
        <div class="row head">
          <input type="checkbox" aria-label={'Enable ' + op.name} checked={op.enabled} onchange={(e) => { op.enabled = e.currentTarget.checked; ui.stale = true; }} />
          <span class="swatch" style:background={tool.color}></span>
          <button class="ghost title" onclick={() => (open = open === op.id ? null : op.id)}>{i + 1}. {op.name}</button>
          <button class="icon ghost" aria-label="Move up" onclick={() => move(i, -1)}><ChevronUp size={14} /></button>
          <button class="icon ghost" aria-label="Move down" onclick={() => move(i, 1)}><ChevronDown size={14} /></button>
          <button class="icon ghost" aria-label={'Delete ' + op.name} onclick={() => { p.operations.splice(i, 1); ui.stale = true; }}><Trash2 size={13} /></button>
        </div>
        <select aria-label={'Bit for ' + op.name} value={op.tool} onchange={(e) => { op.tool = e.currentTarget.value; ui.stale = true; }}>
          {#each TOOLS.filter((t) => !["vcarve", "photoV"].includes(op.type) || t.type === "v" || t.id === op.tool) as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </select>
        <p class="hint">{tool.use}</p>
        <p class="hint" data-testid="op-speed">Cuts at {actual(op).feed} mm/min, plunges at {actual(op).plunge}</p>
        {#if op.type === 'finish'}
          <label class="field">Detail
            <select aria-label="Finish detail level" value={op.params.quality ?? 'fine'} onchange={(e) => {
              const q = e.currentTarget.value;
              op.params.quality = q;
              op.params.stepover = q === 'fine' ? undefined : +(f.stepover * (q === 'draft' ? 2.5 : 1.6)).toFixed(2);
              ui.stale = true;
            }}>
              <option value="draft">Draft (fastest, visible lines)</option>
              <option value="standard">Standard (light sanding)</option>
              <option value="fine">Fine (slowest)</option>
            </select>
          </label>
        {/if}
        {#if open === op.id}
          {#if !['rough', 'finish', 'laser', 'laserImage', 'chamfer'].includes(op.type)}
            <label class="field">Depth <Num label="Pass depth" value={op.params.depth} onchange={(v) => set(op, 'depth', v)} /></label>
          {/if}
          {#if op.type === 'chamfer'}<label class="field">Bevel width <Num label="Bevel width" value={op.params.width} onchange={(v) => set(op, 'width', Math.max(0.2, v))} /></label>{/if}
          {#if op.type === 'photoV'}<label class="field">Line spacing <Num label="Line spacing" value={op.params.spacing} onchange={(v) => set(op, 'spacing', Math.max(0.3, v))} /></label>{/if}
          {#if op.type === 'inlayPiece'}<label class="field">Fit gap <Num label="Fit gap" value={op.params.clearance ?? 0.08} onchange={(v) => set(op, 'clearance', v)} /></label>{/if}
          {#if op.type === 'isolation'}<label class="field">Passes <Num raw label="Isolation passes" value={op.params.passes} onchange={(v) => set(op, 'passes', Math.max(1, Math.round(v)))} /></label>{/if}
          {#if op.type === 'profile'}
            <label class="field">Cut side
              <select aria-label="Cut side" value={op.params.side} onchange={(e) => set(op, 'side', e.currentTarget.value)}><option value="outside">Outside</option><option value="inside">Inside</option><option value="on">On the line</option></select>
            </label>
            <label class="field">Holding tabs <Num raw label="Tabs" value={op.params.tabs} onchange={(v) => set(op, 'tabs', Math.max(0, Math.round(v)))} /></label>
          {/if}
          {#if op.type.startsWith('laser')}
            <label class="field">Power <input type="range" aria-label="Laser power" min="0.05" max="1" step="0.05" value={op.params.power} oninput={(e) => set(op, 'power', +e.currentTarget.value)} /></label>
          {/if}
          <label class="field">Feed (mm/min) <Num raw label="Feed" placeholder={String(f.feed)} value={op.params.feed} onchange={(v) => set(op, 'feed', v)} /></label>
          <label class="field">Plunge <Num raw label="Plunge" placeholder={String(f.plunge)} value={op.params.plunge} onchange={(v) => set(op, 'plunge', v)} /></label>
          <label class="field">Depth per pass <Num label="Depth per pass" placeholder={String(f.doc)} value={op.params.doc} onchange={(v) => set(op, 'doc', Math.max(0.05, v))} /></label>
          <label class="field">Stepover <Num label="Stepover" placeholder={String(f.stepover)} value={op.params.stepover} onchange={(v) => set(op, 'stepover', Math.max(0.05, v))} /></label>
          <p class="hint">Blank fields use safe values for this bit and material.</p>
        {:else}
          <button class="ghost more" onclick={() => (open = op.id)}>Depth, feeds and speeds</button>
        {/if}
      </section>
    {/each}

    <section>
      <button class="primary big" style="width: 100%" disabled={!p.operations.length || !!ui.busy} onclick={generate}>
        {ui.result && !ui.stale ? 'Recalculate' : 'Calculate toolpaths'}
      </button>
      {#if ui.stale && ui.result}<p class="hint" style="color: var(--warn)">The design changed. Recalculate before carving.</p>{/if}
      {#each ui.result?.warnings ?? [] as w}<p class="hint" style="color: var(--warn)">{w}</p>{/each}
      {#if ui.result}<button style="width: 100%; margin-top: 8px" onclick={() => (ui.tab = 'machine')}>Continue to machine</button>{/if}
    </section>
  </div>
</div>

<style>
  .overlay { position: absolute; display: flex; gap: 18px; padding: 9px 14px; background: rgb(37 38 40 / 0.94); border-radius: 9px; }
  .top { top: 12px; left: 12px; }
  .bottom { bottom: 12px; left: 12px; right: 12px; align-items: center; flex-wrap: wrap; }
  .bottom strong { margin-right: 6px; font-size: 15px; }
  label { display: flex; gap: 6px; align-items: center; }
  .head { flex-wrap: nowrap; margin-bottom: 8px; gap: 4px; }
  .title { flex: 1; justify-content: flex-start; font-weight: 650; min-width: 0; overflow: hidden; }
  .more { padding: 0; height: 22px; color: var(--muted); }
</style>
