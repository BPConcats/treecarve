<script>
  import { ui } from './state.svelte.js';
  const list = $derived(ui.checklist);
  let ticked = $state([]);
  $effect(() => { if (list) ticked = list.items.map(() => false); });
  function close(ok) { const { done } = ui.checklist; ui.checklist = null; done(ok); }
</script>

<div class="modal-back">
  <div class="modal" role="dialog" aria-label={list.title} style="width: min(440px, 92vw)">
    <h2>{list.title}</h2>
    {#each list.items as item, i}
      <label class="check"><input type="checkbox" bind:checked={ticked[i]} /> {item}</label>
    {/each}
    <div class="row" style="justify-content: flex-end; margin-top: 16px">
      <button onclick={() => close(false)}>Cancel</button>
      <button class="primary" disabled={ticked.some((t) => !t)} onclick={() => close(true)}>Start</button>
    </div>
  </div>
</div>

<style>
  .check { padding: 5px 0; }
</style>
