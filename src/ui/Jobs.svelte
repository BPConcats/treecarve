<script>
  import { ui } from './state.svelte.js';
  import { shop, keep } from './shop.svelte.js';
  import { jobCost, bitHours } from '../core/shop.js';
  import Num from './Num.svelte';

  const hours = $derived(bitHours(shop.jobs, shop.replaced));
  const total = $derived(shop.jobs.reduce((a, j) => a + jobCost(j, shop.rates), 0));
  const mins = (s) => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
  const csv = () => ['date,type,name,result,minutes,material,cost', ...shop.jobs.map((j) =>
    [new Date(j.start).toISOString(), j.type, `"${j.name.replace(/"/g, '""')}"`, j.result, (j.seconds / 60).toFixed(1), j.material ?? 0, jobCost(j, shop.rates).toFixed(2)].join(','))].join('\n') + '\n';
</script>

<div class="modal-back">
  <div class="modal" role="dialog" aria-label="Job log and bit wear">
    <h2>Job log and bit wear</h2>
    <div class="row">
      <label class="field">Router, $ per hour <Num raw label="Router rate" value={shop.rates.carve} onchange={(v) => { shop.rates.carve = Math.max(0, v); keep(); }} /></label>
      <label class="field">Laser, $ per hour <Num raw label="Laser rate" value={shop.rates.laser} onchange={(v) => { shop.rates.laser = Math.max(0, v); keep(); }} /></label>
    </div>
    <h3>Jobs{shop.jobs.length ? `, $${total.toFixed(2)} in all` : ''}</h3>
    {#if !shop.jobs.length}<p class="muted">Jobs you start from here are listed with their run time and cost.</p>{/if}
    {#each shop.jobs.slice(0, 40) as j (j.id)}
      <div class="line">
        <span><b>{j.name}</b><br /><span class="muted">{new Date(j.start).toLocaleDateString()} · {j.type} · {mins(j.seconds)} · {j.result}</span></span>
        <label class="row">Material $ <Num raw label={'Material cost for ' + j.name} value={j.material ?? 0} onchange={(v) => { j.material = Math.max(0, v); keep(); }} /></label>
        <b data-testid="job-cost">${jobCost(j, shop.rates).toFixed(2)}</b>
      </div>
    {/each}
    <h3>Bits</h3>
    <label class="field">Remind me after (hours) <Num raw label="Bit life" value={shop.bitLife} onchange={(v) => { shop.bitLife = Math.max(0.5, v); keep(); }} /></label>
    {#each Object.entries(hours) as [name, h]}
      <div class="line">
        <span>{name}</span>
        <span class:worn={h >= shop.bitLife}>{h.toFixed(1)} h{h >= shop.bitLife ? ', check it' : ''}</span>
        <button onclick={() => { shop.replaced[name] = Date.now(); keep(); }}>Replaced</button>
      </div>
    {/each}
    <div class="row" style="justify-content: flex-end; margin-top: 16px">
      <button disabled={!shop.jobs.length} onclick={() => window.tc.save('treecarve-jobs.csv', csv())}>Export CSV</button>
      <button class="primary" onclick={() => (ui.modal = null)}>Close</button>
    </div>
  </div>
</div>

<style>
  h3 { margin: 16px 0 6px; }
  .line { display: grid; grid-template-columns: 1fr auto auto; gap: 12px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .line :global(input) { width: 70px; }
  .worn { color: #f5a524; }
</style>
