<script>
  // Edit any preset to match the real machine, or measure travel by jogging end to end.
  import { machine, ui, call, setup, saveSetup, profileOf } from './state.svelte.js';
  import { MACHINES } from '../core/tools.js';
  import Num from './Num.svelte';

  const FIELDS = [
    ['x', 'Width, left to right (mm)'], ['y', 'Depth, front to back (mm)'], ['z', 'Height (mm)'],
    ['maxFeed', 'Fastest cutting speed (mm/min)'], ['maxPlunge', 'Fastest plunge (mm/min)'],
    ['maxRpm', 'Spindle top speed (RPM)'], ['rigidity', 'Frame stiffness (1 = 3018)'],
  ];
  const prof = $derived(profileOf());
  let step = $state(10), marks = $state({});
  const moving = $derived(machine.connected && !['running', 'paused', 'draining', 'toolchange'].includes(machine.job.state));

  function set(key, v) {
    if (!(v > 0)) return;
    setup.edits[setup.id] = { ...setup.edits[setup.id], [key]: v };
    saveSetup();
    ui.stale = true;
  }
  const jog = (axis, dir) => call('jog', { [axis]: dir * step, feed: axis === 'z' ? 200 : 600 });
  function mark(axis, i) {
    const here = machine.status.mpos[i];
    if (marks[axis] === undefined) marks[axis] = here;
    else {
      set(axis, +Math.abs(here - marks[axis]).toFixed(1));
      marks[axis] = undefined;
    }
  }
</script>

<div class="modal-back">
  <div class="modal" role="dialog" aria-label="Machine setup">
    <h2>Machine setup</h2>
    <label class="field">Start from
      <select aria-label="Machine preset" value={setup.id} onchange={(e) => { setup.id = e.currentTarget.value; saveSetup(); ui.stale = true; }}>
        {#each Object.entries(MACHINES) as [id, m]}<option value={id}>{m.name}</option>{/each}
      </select>
    </label>
    {#each FIELDS as [key, label]}
      <label class="field">{label} <Num {label} value={prof[key]} onchange={(v) => set(key, v)} /></label>
    {/each}
    <button class="ghost" onclick={() => { delete setup.edits[setup.id]; saveSetup(); ui.stale = true; }}>Reset this preset</button>

    <h3 style="margin-top: 14px">Measure real travel</h3>
    {#if !moving}<p class="hint">Connect on the Machine tab to measure by jogging.</p>
    {:else}
      <p class="hint">Jog to one end and press Mark start. Jog to the other end and press Mark end. Use small steps near the ends so nothing grinds.</p>
      <div class="row">{#each [1, 10, 50] as v}<button class:on={step === v} onclick={() => (step = v)}>{v} mm</button>{/each}</div>
      {#each [['x', 'X', 0], ['y', 'Y', 1], ['z', 'Z', 2]] as [axis, name, i]}
        <div class="row" style="margin-top: 6px">
          <button aria-label={'Measure ' + name + ' minus'} onclick={() => jog(axis, -1)}>{name} −</button>
          <button aria-label={'Measure ' + name + ' plus'} onclick={() => jog(axis, 1)}>{name} +</button>
          <button class="primary" onclick={() => mark(axis, i)}>{marks[axis] === undefined ? 'Mark start' : 'Mark end'} {name}</button>
          <span class="muted">{machine.status.mpos[i].toFixed(1)}</span>
        </div>
      {/each}
    {/if}
    <div class="row" style="justify-content: flex-end; margin-top: 14px">
      <button class="primary" onclick={() => (ui.modal = null)}>Done</button>
    </div>
  </div>
</div>

<style>
  .modal { max-height: 90vh; overflow-y: auto; }
</style>
