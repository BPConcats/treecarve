<script>
  // Add text using bundled, uploaded or Dafont fonts.
  import { onMount } from 'svelte';
  import { Trash2 } from '@lucide/svelte';
  import roboto from '@fontsource/roboto/files/roboto-latin-400-normal.woff?url';
  import robotoBold from '@fontsource/roboto/files/roboto-latin-700-normal.woff?url';
  import playfair from '@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff?url';
  import pacifico from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url';
  import { getEditor, notify } from './state.svelte.js';

  let { at, onclose } = $props();
  const BUILT_IN = [['Roboto', roboto], ['Roboto Bold', robotoBold], ['Playfair Display', playfair], ['Pacifico (script)', pacifico]]
    .map(([name, url]) => ({ id: name, name, url }));
  let mine = $state([]);
  let value = $state('Hello'), chosen = $state('Roboto'), size = $state(24), filter = $state(''), picker;
  const all = $derived([...BUILT_IN, ...mine]);
  const font = $derived(all.find((f) => f.id === chosen) ?? BUILT_IN[0]);
  const shown = $derived(all.filter((f) => f.name.toLowerCase().includes(filter.toLowerCase())));

  const load = async (f) => (f.url ? (await fetch(f.url)).arrayBuffer() : new Uint8Array(await window.tc.fonts.read(f.file)).slice().buffer);
  async function refresh(select) {
    mine = (await window.tc.fonts.list()).map((f) => ({ ...f, id: f.file }));
    if (select) chosen = select;
  }
  onMount(() => {
    refresh();
    return window.tc.fonts.onChange((data) => {
      if (data.error) return notify(data.error, 'error');
      refresh(data.added[0].file);
      notify(`Added ${data.added.map((f) => f.name).join(', ')}`);
    });
  });

  // Show each font in its own face.
  const faces = new Map();
  function face(node, f) {
    const family = `tc-${f.id.replace(/[^a-z0-9]/gi, '-')}`;
    if (!faces.has(family)) faces.set(family, load(f).then((b) => new FontFace(family, b).load()).then((x) => document.fonts.add(x)).catch(() => {}));
    faces.get(family).then(() => (node.style.fontFamily = `"${family}"`));
  }

  async function upload(files) {
    for (const file of files) {
      try {
        const added = await window.tc.fonts.add(file.name, new Uint8Array(await file.arrayBuffer()));
        await refresh(added[0].file);
      } catch (e) {
        notify(`${file.name}: ${e.message.replace(/^.*Error: /, '')}`, 'error');
      }
    }
  }
  async function remove(f) {
    await window.tc.fonts.remove(f.file);
    chosen = 'Roboto';
    await refresh();
  }
  async function add(e) {
    e.preventDefault();
    try {
      await getEditor().addText(value, await load(font), size, at);
      onclose();
    } catch (err) {
      notify(`Could not use that font: ${err.message}`, 'error');
    }
  }
</script>

<div class="modal-back">
  <form class="modal" onsubmit={add}>
    <h2>Add text</h2>
    <label class="field">Text <input type="text" aria-label="Text" bind:value /></label>
    <label class="field">Size (mm) <input type="number" aria-label="Text size" min="1" bind:value={size} /></label>
    <div class="sample" use:face={font} data-testid="font-sample">{#key font.id}<span use:face={font}>{value || 'Sample'}</span>{/key}</div>
    <input type="text" aria-label="Search fonts" placeholder="Search your fonts" bind:value={filter} />
    <div class="list" role="listbox" aria-label="Fonts">
      {#each shown as f (f.id)}
        <div class="font" class:on={f.id === chosen}>
          <button type="button" role="option" aria-selected={f.id === chosen} class="ghost pick" onclick={() => (chosen = f.id)}><span use:face={f}>{f.name}</span></button>
          {#if f.file}<button type="button" class="icon ghost" aria-label={'Delete font ' + f.name} onclick={() => remove(f)}><Trash2 size={13} /></button>{/if}
        </div>
      {/each}
    </div>
    {#if font.notes}<details><summary>Licence notes from this font's download</summary><pre>{font.notes}</pre></details>{/if}
    <div class="row" style="margin-top: 10px">
      <button type="button" onclick={() => picker.click()}>Upload font or ZIP</button>
      <button type="button" onclick={() => window.tc.fonts.dafont()}>Browse Dafont</button>
    </div>
    <p class="hint">Many Dafont fonts are free for personal use only. Check the licence on the font's page before selling anything carved with it.</p>
    <div class="row" style="justify-content: flex-end">
      <button type="button" onclick={onclose}>Cancel</button>
      <button type="submit" class="primary">Add text</button>
    </div>
    <input bind:this={picker} data-testid="upload-font" type="file" hidden multiple accept=".ttf,.otf,.woff,.zip" onchange={(e) => { const input = e.currentTarget; upload([...input.files]).then(() => (input.value = '')); }} />
  </form>
</div>

<style>
  .modal { width: min(520px, 92vw); }
  .sample { margin: 12px 0; padding: 8px 12px; min-height: 66px; background: var(--field); border-radius: 8px; font-size: 34px; overflow: hidden; white-space: nowrap; }
  .list { height: 190px; overflow-y: auto; margin-top: 6px; }
  .font { display: flex; border-radius: 6px; }
  .font.on { background: var(--raised); }
  .pick { flex: 1; justify-content: flex-start; font-size: 17px; height: 34px; }
  pre { max-height: 110px; overflow: auto; white-space: pre-wrap; font-size: 11px; color: var(--muted); }
  summary { cursor: pointer; margin-top: 8px; }
</style>
