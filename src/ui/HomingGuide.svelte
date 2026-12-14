<script>
  // Manual "homing" for machines without endstops, drawn step by step.
  import { machine, ui, call, app, notify } from './state.svelte.js';
  let page = $state(0), step = $state(1);
  const centre = $derived(app.project.origin === 'center');
  const PAGES = ['Know your axes', 'Clamp the stock', 'Set X0 Y0', 'Set Z0', 'Check before cutting'];
  const px = $derived(centre ? 210 : 130), py = $derived(centre ? 105 : 150);
  const jog = (x, y, z = 0) => machine.connected && call('jog', { x: x * step, y: y * step, z: z * step, feed: z ? 200 : 600 });
  async function zero(axes, values) {
    if (!machine.connected) return notify('Connect to the machine first (Machine tab).', 'error');
    if ((await call('zero', axes, values)) !== 'ok') return;
    if (axes === 'XY') machine.zeroXY = true; else machine.zeroZ = true;
  }
</script>

<div class="modal-back">
  <div class="modal" role="dialog" aria-label="Manual homing guide">
    <h2>{PAGES[page]}</h2>
    <svg viewBox="0 0 420 220" role="img" aria-label={PAGES[page] + ' diagram'}>
      <rect width="420" height="220" rx="8" fill="#1d1e20" />
      {#if page < 3}
        <text x="210" y="18" class="c muted">view from above, you stand at the bottom</text>
        <rect x="70" y="28" width="280" height="170" rx="4" fill="#333539" />
        {#each [1, 2, 3, 4, 5, 6] as i}<line x1={70 + i * 40} y1="28" x2={70 + i * 40} y2="198" stroke="#27282b" stroke-width="4" />{/each}
        <rect x="130" y="60" width="160" height="90" fill="#d9b67f" />
        {#if page === 0}
          <path d="M95 180H170" stroke="#e5484d" stroke-width="4" /><path d="M170 173l14 7-14 7z" fill="#e5484d" /><text x="190" y="185">X+ right</text>
          <path d="M95 180V95" stroke="#30a46c" stroke-width="4" /><path d="M88 95l7-14 7 14z" fill="#30a46c" /><text x="76" y="74">Y+ back</text>
          <circle cx="95" cy="180" r="7" fill="#4c9bf5" /><text x="300" y="185">Z+ up</text>
        {:else if page === 1}
          {#each [[118, 66], [272, 66], [118, 128], [272, 128]] as [x, y]}<rect {x} {y} width="30" height="14" rx="3" fill="#aeb4bd" /><circle cx={x + 15} cy={y + 7} r="3" fill="#44474d" />{/each}
          <text x="210" y="178" class="c">edges square with the slots, clamps outside the carving</text>
        {:else}
          <path d={`M${px - 22} ${py}H${px + 22}M${px} ${py - 22}V${py + 22}`} stroke="#00ae42" stroke-width="2" />
          <circle cx={px} cy={py} r="6" fill="none" stroke="#00ae42" stroke-width="3" />
          <text x={px + 12} y={py + 26}>X0 Y0 {centre ? 'centre of stock' : 'front-left corner'}</text>
        {/if}
      {:else if page === 3}
        <text x="210" y="18" class="c muted">view from the front</text>
        <rect x="60" y="160" width="300" height="26" fill="#6b5a45" /><text x="66" y="206" class="muted">spoilboard</text>
        <rect x="110" y="120" width="200" height="40" fill="#d9b67f" /><text x="316" y="145">stock</text>
        <rect x="165" y="30" width="52" height="42" rx="6" fill="#8a9099" /><rect x="180" y="72" width="22" height="12" fill="#b9bec6" />
        <path d="M186 84h10v24l-5 9-5-9z" fill="#dfe3e8" />
        <rect x="150" y="117" width="96" height="3" fill="#fff" /><text x="252" y="112">paper, 0.1 mm</text>
        <path d="M140 60v45" stroke="#00ae42" stroke-width="2" /><path d="M135 103l5 12 5-12z" fill="#00ae42" /><text x="52" y="66">lower slowly</text>
        <text x="210" y="178" class="c" style="fill: #fff">spindle OFF</text>
      {:else}
        <rect x="60" y="150" width="300" height="24" fill="#6b5a45" /><rect x="100" y="112" width="220" height="38" fill="#d9b67f" />
        <path d="M188 40h44v34h-44z" fill="#8a9099" /><path d="M205 74h10v14l-5 8-5-8z" fill="#dfe3e8" />
        <path d="M100 100H320" stroke="#00ae42" stroke-width="2" stroke-dasharray="6 5" /><path d="M318 93l14 7-14 7z" fill="#00ae42" />
        <text x="210" y="200" class="c">Trace outline: the bit flies over the job edges at safe height</text>
      {/if}
    </svg>

    {#if page === 0}<p>Without endstops the machine has no idea where it is when powered on. You tell it where the stock is by moving the bit there and pressing Zero. Do this every time you power up.</p>
    {:else if page === 1}<p>Put scrap board under the stock. Clamp it so it cannot shift at all. Keep the router bed travel clear: if an axis hits its end it will buzz and lose position, so press Stop.</p>
    {:else if page === 2}<p>Raise Z well clear, then jog until the bit tip is directly over the {centre ? 'centre' : 'front-left corner'} of the stock. Then press Set X0 Y0.</p>
    {:else if page === 3}<p>Slide a slip of printer paper under the bit. Lower in 1 mm steps, then 0.1 mm, until the paper just drags. You do touch the tip to the paper, never drive it into the wood. Then press Set Z0. Z0 is now the top of the material. Every job lifts {app.project.safeZ ?? 5} mm, moves into place, then eases down in shallow passes.</p>
    {:else}<p>Raise Z, close this guide and press Trace outline. If the path leaves the stock or would hit a clamp, redo the zero.</p>{/if}

    {#if page === 2 || page === 3}
      <div class="row">
        {#if page === 2}
          <button onclick={() => jog(-1, 0)}>Left</button><button onclick={() => jog(1, 0)}>Right</button><button onclick={() => jog(0, 1)}>Back</button><button onclick={() => jog(0, -1)}>Front</button>
        {/if}
        <button onclick={() => jog(0, 0, 1)}>Z up</button><button onclick={() => jog(0, 0, -1)}>Z down</button>
        <span class="sep"></span>
        {#each [0.1, 1, 10] as v}<button class:on={step === v} onclick={() => (step = v)}>{v} mm</button>{/each}
      </div>
      <div class="row" style="margin-top: 8px">
        {#if page === 2}<button class="primary" onclick={() => zero('XY')}>Set X0 Y0</button>{#if machine.zeroXY}<span class="muted">X0 Y0 set</span>{/if}
        {:else}<button class="primary" onclick={() => zero('Z', { Z: 0.1 })}>Set Z0</button>{#if machine.zeroZ}<span class="muted">Z0 set</span>{/if}{/if}
      </div>
    {/if}

    <div class="row" style="justify-content: flex-end; margin-top: 16px">
      <span class="muted" style="margin-right: auto">Step {page + 1} of {PAGES.length}</span>
      <button class="ghost" onclick={() => (ui.modal = null)}>Close</button>
      <button disabled={!page} onclick={() => page--}>Back</button>
      {#if page < PAGES.length - 1}<button class="primary" onclick={() => page++}>Next</button>
      {:else}<button class="primary" onclick={() => (ui.modal = null)}>Done</button>{/if}
    </div>
  </div>
</div>

<style>
  svg { width: 100%; margin: 8px 0; }
  text { fill: #e8e9eb; font-size: 11px; }
  .c { text-anchor: middle; }
  .muted { fill: #9a9da4; }
  p { line-height: 1.55; }
</style>
