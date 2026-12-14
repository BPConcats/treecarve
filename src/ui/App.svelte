<script>
  import { onMount } from 'svelte';
  import { FilePlus2, FolderOpen, Save, Download, Octagon, X, Trees, Keyboard, Menu, PenTool, Image, Square } from '@lucide/svelte';
  import { app, ui, machine, initMachine, refreshPorts, call, getEditor } from './state.svelte.js';
  import { saveProject, openProject, newProject, exportGcode, receiveFromStudio, openStudio, pull } from './project.svelte.js';
  import DesignView from './DesignView.svelte';
  import CarveView from './CarveView.svelte';
  import LaserView from './LaserView.svelte';
  import MachineView from './MachineView.svelte';
  import ToolChange from './ToolChange.svelte';
  import HomingGuide from './HomingGuide.svelte';
  import MachineSetup from './MachineSetup.svelte';
  import Shortcuts from './Shortcuts.svelte';
  import Checklist from './Checklist.svelte';
  import Jobs from './Jobs.svelte';
  import Camera from './Camera.svelte';
  import PhotoEditor from './PhotoEditor.svelte';
  import ImageStudio from './ImageStudio.svelte';

  let opener, help = $state(false);
  function keys(e) {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ui.modal?.edit) return; // the photo editor has its own keys
    if (mod && k === 's') { e.preventDefault(); saveProject(); }
    else if (mod && k === 'o') { e.preventDefault(); opener.click(); }
    else if (mod && k === 'n' && !e.shiftKey) { e.preventDefault(); newProject(); }
    else if (mod && e.shiftKey && k === 'e') { e.preventDefault(); exportGcode(); }
    else if (e.key === 'F1' || (mod && k === '/')) { e.preventDefault(); help = !help; }
    else if (e.key === 'Escape') help = false;
  }
  // Menu button: the open studio's menus, or TreeCarve's own.
  const STUDIO_MENUS = {
    photocraft: ['File', 'Edit', 'Image', 'Layer', 'Type', 'Select', 'Filter', 'View', 'Window', 'Help'],
    vectorcraft: ['File', 'Edit', 'Object', 'Type', 'Select', 'Effect', 'View', 'Window', 'Help'],
  };
  const actions = {
    new: newProject, open: () => opener.click(), save: saveProject, export: exportGcode, keys: () => (help = true), jobs: () => (ui.modal = 'jobs'), camera: () => (ui.modal = 'camera'),
    undo: () => getEditor().undo(), redo: () => getEditor().redo(), all: () => getEditor().selectAll(), dup: () => getEditor().duplicate(),
  };
  const item = (id, label) => ({ id, label });
  function showMenu(e) {
    const files = [item('new', 'New project'), item('open', 'Open project…'), item('save', 'Save project'), { type: 'separator' }, item('export', 'Export G-code')];
    const help_ = [item('keys', 'Keyboard shortcuts')];
    const shopItems = [item('jobs', 'Job log and bit wear'), item('camera', 'Line up with a camera')];
    const own = STUDIO_MENUS[ui.tab];
    const groups = own
      ? [...own.map((label) => item('studio:' + label, label)), { type: 'separator' }, { label: 'TreeCarve', submenu: [...files, ...shopItems, ...help_] }]
      : [
          { label: 'File', submenu: files },
          ...(ui.tab === 'design' ? [{ label: 'Edit', submenu: [item('undo', 'Undo'), item('redo', 'Redo'), item('all', 'Select all'), item('dup', 'Duplicate')] }] : []),
          { label: 'Workshop', submenu: shopItems },
          { label: 'Help', submenu: help_ },
        ];
    const box = e.currentTarget.getBoundingClientRect();
    window.tc.menu(groups, box.left, box.bottom + 4);
  }
  onMount(() => { window.tcMenu = (id) => (id.startsWith('studio:') ? window.tc.craft.menu(ui.tab, id.slice(7)) : actions[id]());
    initMachine(); refreshPorts(); window.tc?.craft.onFile(receiveFromStudio); });
  const STUDIOS = ['photocraft', 'vectorcraft'];
  const inDesign = $derived(ui.tab === 'design' || STUDIOS.includes(ui.tab));
  // Studios that have been opened, so Carve and Laser only offer to pull from those.
  const opened = $state({});
  const images = $derived(app.project.components.filter((c) => c.src && !c.heightmap));
  // Images already handed to Photo, so switching modes doesn't open them twice.
  const sent = new Set();
  function open(id, c = null) {
    if (c) sent.add(c.src);
    opened[id] = true;
    openStudio(id, c);
  }
  function editDrawing() {
    const svg = getEditor().exportSVG();
    getEditor().claim('vector');
    open('vectorcraft', { id: 'drawing', name: `${app.project.name} drawing`, src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) });
  }
  function mode(id) {
    if (id === 'design') ui.tab = id;
    else if (id === 'vectorcraft') opened.vectorcraft ? open(id) : editDrawing(); // the first visit gets a page the size of the stock
    else open(id, images.length === 1 && !sent.has(images[0].src) ? images[0] : null);
  }
  let studioArea = $state(), size = $state(0);
  // The studios sit on top of the page, so they step aside for dialogs, progress and messages.
  $effect(() => {
    size;
    const id = STUDIOS.includes(ui.tab) && !ui.modal && !ui.checklist && !machine.toolchange && !ui.busy && !help ? ui.tab : null;
    const box = studioArea?.getBoundingClientRect();
    window.tc?.craft.show(id, id && box ? { x: box.x, y: box.y, width: box.width, height: box.height - (ui.message ? 70 : 0) } : null);
  });
  const busyMachine = $derived(['running', 'paused', 'draining', 'toolchange'].includes(machine.job.state));
</script>

<svelte:window onkeydown={keys} onresize={() => size++} />
{#if help}<Shortcuts onclose={() => (help = false)} />{/if}

<div class="shell">
  <header>
    <div class="brand"><button class="icon ghost" title="Menu" aria-label="Menu" onclick={showMenu}><Menu size={17} /></button><Trees size={17} color="#00ae42" /> TreeCarve</div>
    <div class="row tight">
      <button class="icon ghost" title="New project" aria-label="New project" onclick={newProject}><FilePlus2 size={16} /></button>
      <button class="icon ghost" title="Open project" aria-label="Open project" onclick={() => opener.click()}><FolderOpen size={16} /></button>
      <button class="icon ghost" title="Save project" aria-label="Save project" onclick={saveProject}><Save size={16} /></button>
      <input class="name" type="text" aria-label="Project name" bind:value={app.project.name} />
      <input bind:this={opener} data-testid="open-project" type="file" accept=".tcarve,.json" hidden onchange={(e) => { if (e.currentTarget.files[0]) openProject(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
    </div>
    <nav>
      {#each [['design', 'Design'], ['carve', 'Carve'], ['laser', 'Laser'], ['machine', 'Machine']] as [id, label]}
        <button class:active={ui.tab === id || (id === 'design' && inDesign)} onclick={() => (ui.tab = id)}>{label}</button>
      {/each}
    </nav>
    <div class="row right">
      <span class="chip"><span class="dot" class:live={machine.connected}></span>{machine.connected ? machine.status.state : 'Not connected'}</span>
      <button class="icon ghost" title="Keyboard shortcuts (F1)" aria-label="Keyboard shortcuts" onclick={() => (help = true)}><Keyboard size={16} /></button>
      <button onclick={exportGcode}><Download size={14} /> Export G-code</button>
      <button class="danger" disabled={!machine.connected} onclick={() => call('stop')}><Octagon size={14} /> Stop</button>
    </div>
  </header>

  {#if inDesign}
    <div class="modes">
      <div class="personas" role="group" aria-label="Editing mode">
        {#each [['design', 'Material', Square], ['vectorcraft', 'Vector', PenTool], ['photocraft', 'Photo', Image]] as [id, label, Icon]}
          <button class:active={ui.tab === id} aria-pressed={ui.tab === id} onclick={() => mode(id)}><Icon size={14} /> {label}</button>
        {/each}
      </div>
      {#if ui.tab === 'vectorcraft'}
        <button onclick={editDrawing}>Reload material drawing</button>
      {:else if ui.tab === 'photocraft'}
        {#each images as c (c.id)}<button class="pick" onclick={() => open('photocraft', c)}>{c.name}</button>{/each}
      {/if}
      {#if ui.tab !== 'design'}
        {@const source = ui.tab === 'vectorcraft' ? 'vector' : 'photo'}
        <span class="muted send">Send to</span>
        {#each [['design', 'Material'], ['carve', 'Carve'], ['laser', 'Laser']] as [to, label]}
          <button class="primary" aria-label={'Send to ' + label} onclick={() => pull(source, to)}>{label}</button>
        {/each}
      {/if}
    </div>
  {:else if (ui.tab === 'carve' || ui.tab === 'laser') && (opened.vectorcraft || opened.photocraft)}
    <div class="modes">
      <span class="muted">Pull in from</span>
      {#if opened.vectorcraft}<button onclick={() => pull('vector', ui.tab)}>Vector</button>{/if}
      {#if opened.photocraft}<button onclick={() => pull('photo', ui.tab)}>Photo</button>{/if}
    </div>
  {/if}

  <main bind:this={studioArea}>
    <div class="view" class:hidden={ui.tab !== 'design'}><DesignView /></div>
    {#if ui.tab === 'carve'}<div class="view"><CarveView /></div>{/if}
    {#if ui.tab === 'laser'}<div class="view"><LaserView /></div>{/if}
    {#if ui.tab === 'machine'}<div class="view"><MachineView /></div>{/if}
  </main>

  {#if ui.busy}<div class="toast busy"><span class="spin"></span>{ui.busy}</div>{/if}
  {#if ui.message}
    <div class="toast" class:error={ui.message.kind === 'error'} role="status">
      {ui.message.text}
      <button class="icon ghost" aria-label="Dismiss" onclick={() => (ui.message = null)}><X size={14} /></button>
    </div>
  {/if}
  {#if machine.toolchange && ui.modal !== 'homing'}<ToolChange />{/if}
  {#if ui.checklist}<Checklist />{/if}
  {#if ui.modal === 'jobs'}<Jobs />{/if}
  {#if ui.modal === 'camera'}<Camera />{/if}
  {#if ui.modal === 'homing'}<HomingGuide />{/if}
  {#if ui.modal === 'setup'}<MachineSetup />{/if}
  {#if ui.modal?.edit}
    {@const edited = app.project.components.find((c) => c.id === ui.modal.edit)}
    {#if edited}<PhotoEditor component={edited} />{/if}
  {/if}
  {#if ui.modal?.image}
    {@const picked = app.project.components.find((c) => c.id === ui.modal.image)}
    {#if picked}<ImageStudio component={picked} />{/if}
  {/if}
  {#if busyMachine && ui.tab !== 'machine'}
    <button class="running primary" onclick={() => (ui.tab = 'machine')}>Job {machine.job.state}, open Machine</button>
  {/if}
</div>

<style>
  .shell { display: flex; flex-direction: column; height: 100%; }
  header { display: grid; grid-template-columns: auto 1fr auto 1fr; align-items: center; gap: 14px; height: 48px; padding: 0 12px; background: var(--panel); border-bottom: 1px solid var(--line); }
  .brand { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 14px; }
  .name { width: 170px; margin-left: 8px; background: transparent !important; border-color: transparent !important; }
  .name:hover, .name:focus { border-color: var(--line) !important; }
  nav { display: flex; padding: 3px; gap: 2px; background: var(--field); border-radius: 9px; }
  nav button { background: transparent; min-width: 72px; color: var(--muted); font-weight: 600; }
  nav button.active { background: var(--accent); color: #fff; }
  .right { justify-content: flex-end; flex-wrap: nowrap; }
  .chip { white-space: nowrap; display: inline-flex; align-items: center; gap: 7px; color: var(--muted); margin-right: 6px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #5b5e64; }
  .dot.live { background: var(--accent); }
  .modes { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; overflow: hidden; }
  .personas { display: flex; gap: 2px; padding: 2px; margin-right: 8px; background: var(--field); border-radius: 8px; }
  .personas button { display: inline-flex; align-items: center; gap: 6px; background: transparent; color: var(--muted); font-weight: 600; padding-block: 3px; }
  .personas button.active { background: var(--raised); color: inherit; }
  .send { margin-left: auto; }
  main { flex: 1; min-height: 0; position: relative; }
  .view { position: absolute; inset: 0; }
  .hidden { visibility: hidden; }
  .toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; max-width: 640px; padding: 8px 10px 8px 16px; background: var(--raised); border-radius: 9px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.4); z-index: 30; }
  .toast.error { background: #5c2327; }
  .toast.busy { bottom: 66px; padding-right: 16px; }
  .spin { width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--line); border-top-color: var(--accent); animation: r 0.7s linear infinite; }
  @keyframes r { to { transform: rotate(360deg); } }
  .running { position: fixed; right: 320px; bottom: 16px; z-index: 10; }
</style>
