<script>
  // Shown when the streamer reaches a bit change: the job waits until the user resumes.
  import { machine, ui, call, app } from './state.svelte.js';
  let step = $state(0.1), zeroed = $state(false);
  const touch = $derived(ui.result?.touch);
  const origin = $derived(ui.result?.origin ?? [0, 0]);
  const t = $derived(app.project.stock.t);

  async function goTouch() {
    await call('send', `G90 G0 X${(touch.x - origin[0]).toFixed(2)} Y${(touch.y - origin[1]).toFixed(2)}`);
  }
  async function zeroZ(value) {
    if ((await call('zero', 'Z', { Z: value })) === 'ok') zeroed = true;
  }
  async function resume() {
    await call('send', 'G90 G0 Z25');
    await call('resume');
  }
</script>

<div class="modal-back">
  <div class="modal" role="dialog" aria-label="Change the bit">
    <h2>Change the bit</h2>
    <p>Next: <strong>{machine.toolchange.tool}</strong></p>
    <ol>
      <li>Wait for the spindle to stop fully, then switch it off at the spindle or unplug it.</li>
      <li>Swap the bit and tighten the collet. <b>Do not move X or Y by hand.</b></li>
      <li>Set Z again, because the new bit has a different length:
        {#if touch}
          <div class="row"><button onclick={goTouch}>Move over the uncut spot (X {(touch.x - origin[0]).toFixed(0)}, Y {(touch.y - origin[1]).toFixed(0)})</button></div>
        {:else}
          <div class="hint">No uncut patch is left on the stock. Jog beside the stock and touch the spoilboard instead.</div>
        {/if}
        <div class="row">
          <button onclick={() => call('jog', { z: step, feed: 200 })}>Z up</button>
          <button onclick={() => call('jog', { z: -step, feed: 200 })}>Z down</button>
          {#each [0.1, 1, 5] as v}<button class:on={step === v} onclick={() => (step = v)}>{v} mm</button>{/each}
          <span class="muted">Z {machine.status.wpos[2].toFixed(2)}</span>
        </div>
        <div class="row">
          <button onclick={() => zeroZ(0.1)}>Paper drags on stock: set Z</button>
          <button onclick={() => zeroZ(0.1 - t)}>Paper drags on spoilboard: set Z</button>
        </div>
      </li>
      <li>Switch the spindle back on.</li>
    </ol>
    <div class="row" style="justify-content: flex-end">
      {#if zeroed}<span class="muted">Z set</span>{/if}
      <button class="danger" onclick={() => call('stop')}>Stop job</button>
      <button class="primary big" disabled={!zeroed} onclick={resume}>Continue carving</button>
    </div>
  </div>
</div>

<style>
  li { margin: 9px 0; line-height: 1.5; }
  li .row { margin-top: 7px; }
</style>
