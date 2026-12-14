<script>
  import { ArrowUp, ArrowDown, ArrowLeft, ArrowRight, ArrowUpLeft, ArrowUpRight, ArrowDownLeft, ArrowDownRight, Play, Pause, RefreshCw } from '@lucide/svelte';
  import { app, ui, machine, call, connect, disconnect, refreshPorts, notify, profileOf, setup, saveSetup } from './state.svelte.js';
  import { frameJob, resumeFrom, applyLeveling, analyze } from '../core/gcode.js';
  import { ask, beginJob, dropJob } from './shop.svelte.js';
  import { toolSeconds } from '../core/shop.js';
  import { readFile, generate } from './project.svelte.js';
  import Preview3D from './Preview3D.svelte';

  let step = $state(1), feed = $state(800), command = $state(''), startLine = $state(1), filePicker;
  let plate = $state(15), probeGrid = $state(3), external = $state(null), keys = $state(false);
  const s = $derived(machine.status);
  const running = $derived(['running', 'paused', 'draining', 'toolchange'].includes(machine.job.state));
  const idle = $derived(machine.connected && !running);
  const canJog = $derived(machine.connected && (!running || machine.job.state === 'toolchange'));
  const program = $derived(external?.lines ?? (ui.stale ? null : ui.result?.gcode) ?? null);
  const bounds = $derived(program ? analyze(program) : null);
  const toolPos = $derived(machine.connected && ui.result ? [s.wpos[0] + ui.result.origin[0], s.wpos[1] + ui.result.origin[1], s.wpos[2]] : null);

  const jog = (x, y, z = 0) => canJog && call('jog', { x: x * step, y: y * step, z: z * step, feed: z ? Math.min(feed, 300) : feed });
  const PAD = [[-1, 1, ArrowUpLeft, 'Jog back left'], [0, 1, ArrowUp, 'Jog Y+'], [1, 1, ArrowUpRight, 'Jog back right'], [-1, 0, ArrowLeft, 'Jog X-'], null, [1, 0, ArrowRight, 'Jog X+'], [-1, -1, ArrowDownLeft, 'Jog front left'], [0, -1, ArrowDown, 'Jog Y-'], [1, -1, ArrowDownRight, 'Jog front right']];

  async function zero(axes) {
    if ((await call('zero', axes)) === 'ok') {
      if (axes.includes('X')) machine.zeroXY = true;
      if (axes.includes('Z')) machine.zeroZ = true;
    }
  }
  async function probeZ() {
    if (!confirm('Place the touch plate under the bit and clip the lead to the bit. Start probing?')) return;
    if (!(await call('probe', 'G38.2 G91 Z-20 F50'))) return notify('The probe never touched. Check the wiring.', 'error');
    await call('zero', 'Z', { Z: plate });
    await call('send', 'G91 G0 Z5');
    await call('send', 'G90');
    machine.zeroZ = true;
  }
  // Probe a grid over the job so a warped board still carves at an even depth.
  async function autoLevel() {
    if (!bounds || !confirm('Clip the probe lead to the bit and make sure the stock surface is conductive (PCB or metal). Start?')) return;
    const n = probeGrid, x0 = bounds.min[0], y0 = bounds.min[1];
    const dx = (bounds.max[0] - x0) / (n - 1), dy = (bounds.max[1] - y0) / (n - 1), z = [];
    await call('send', 'G90 G0 Z5');
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        await call('send', `G90 G0 X${(x0 + i * dx).toFixed(3)} Y${(y0 + j * dy).toFixed(3)}`);
        const hit = await call('probe', 'G38.2 Z-5 F40');
        if (!hit) return notify('Probe did not touch. Levelling cancelled.', 'error');
        z.push(hit.pos[2] - s.wco[2]);
        await call('send', 'G0 Z5');
      }
    machine.level = { x0, y0, dx, dy, nx: n, ny: n, z: z.map((v) => v - z[0]) };
    notify('Surface levelling will be applied to the next run.');
  }

  async function start(lines) {
    if (!lines) return;
    if (lines.some((l) => /^M4\b/.test(l)) && machine.settings['32'] !== 1)
      return notify('This job uses the laser, but laser mode is off. Set $32=1 under Controller settings first, and wear laser glasses.', 'error');
    const first = lines.find((l) => /^\(TOOL /.test(l))?.slice(6, -1);
    if ((!machine.zeroXY || !machine.zeroZ) && !confirm('X/Y or Z has not been zeroed since connecting. Without endstops the machine does not know where the stock is. Start anyway?')) return;
    const laser = lines.some((l) => /^M4\b/.test(l));
    if (!(await ask(laser ? 'Before the laser starts' : 'Before carving starts', laser ? LASER_CHECKS : [
      first ? `Bit loaded and tight: ${first}` : 'The right bit is loaded and tight', 'Z zeroed with this bit', 'Material clamped, clamps clear of the path', 'Eye protection on, hands clear, spindle switch on',
    ]))) return;
    beginJob({ name: external?.name ?? app.project.name, type: laser ? 'laser' : 'carve', tools: toolSeconds(lines) });
    try { await window.tc.grbl('start', $state.snapshot(machine.level ? applyLeveling(lines, machine.level) : lines)); }
    catch (e) { dropJob(); notify(e.message, 'error'); }
  }
  async function frame() {
    if (bounds) await call('start', frameJob(bounds, app.project.safeZ, 800));
  }
  async function openGcode(file) {
    external = { name: file.name, lines: (await readFile(file)).split(/\r?\n/).filter(Boolean) };
  }
  function home() {
    if (!setup.endstops) { ui.modal = 'homing'; return; }
    call('send', '$H');
  }
  function key(e) {
    if (!keys || ui.tab !== 'machine' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1], PageUp: [0, 0, 1], PageDown: [0, 0, -1] }[e.key];
    if (m) { e.preventDefault(); if (!e.repeat) jog(...m); }
    if (e.key === 'Escape') call('realtime', 'jogCancel');
  }
  const LASER_CHECKS = ['Laser glasses on', 'Venting or a window open', 'Material flat and the laser focused', 'Material is safe to laser (never PVC or vinyl)', 'I will stay with it until it finishes'];
  const SETTINGS = { 30: 'Max spindle speed (S)', 20: 'Soft limits (0/1)', 21: 'Hard limits (0/1)', 22: 'Homing cycle (0/1)', 32: 'Laser mode (0/1)', 100: 'X steps/mm', 101: 'Y steps/mm', 102: 'Z steps/mm', 110: 'X max rate', 111: 'Y max rate', 112: 'Z max rate', 120: 'X acceleration', 121: 'Y acceleration', 122: 'Z acceleration', 130: 'X travel', 131: 'Y travel', 132: 'Z travel' };
  async function setting(k, v) {
    if (!confirm(`Write $${k}=${v} to the controller's permanent memory?`)) return;
    await call('send', `$${k}=${v}`);
    await call('send', '$$');
  }
</script>

<svelte:window onkeydown={key} />

<div class="workspace">
  <div class="side left">
    <section>
      <h3>Connection</h3>
      <div class="row" style="flex-wrap: nowrap">
        <select aria-label="Port" bind:value={machine.port} disabled={machine.connected}>
          <option value="simulator">Simulator (no machine)</option>
          {#each machine.ports as p}<option value={p.path}>{p.label}</option>{/each}
        </select>
        <button class="icon" aria-label="Refresh ports" onclick={refreshPorts}><RefreshCw size={14} /></button>
      </div>
      <div class="row" style="margin-top: 7px; flex-wrap: nowrap">
        <select aria-label="Baud rate" bind:value={machine.baud}>{#each [115200, 9600, 19200, 38400, 57600, 230400, 250000, 921600] as b}<option value={b}>{b} baud</option>{/each}</select>
        {#if machine.connected}<button onclick={disconnect} disabled={running}>Disconnect</button>{:else}<button class="primary" onclick={connect}>Connect</button>{/if}
      </div>
      <p class="hint">On Windows, install the CH340 USB driver if no port appears.</p>
    </section>

    <section>
      <h3>Position</h3>
      {#each ['X', 'Y', 'Z'] as a, i}
        <div class="dro"><span class="axis">{a}</span><output data-testid={'dro-' + a}>{s.wpos[i].toFixed(2)}</output>
          <button onclick={() => zero(a)} disabled={!canJog}>Zero {a}</button></div>
      {/each}
      <div class="grid2" style="margin-top: 8px">
        <button onclick={() => zero('XY')} disabled={!canJog}>Zero X and Y</button>
        <button onclick={async () => { await call('send', 'G90 G0 Z5'); await call('send', 'G0 X0 Y0'); }} disabled={!idle || !machine.zeroXY || !machine.zeroZ}>Go to X0 Y0</button>
        <button onclick={home} disabled={setup.endstops && !idle}>{setup.endstops ? 'Home ($H)' : 'Homing guide'}</button>
        <button onclick={() => call('send', '$X')} disabled={!machine.connected}>Unlock ($X)</button>
      </div>
    </section>

    <section>
      <h3>Jog</h3>
      <div class="jog">
        <div class="pad">
          {#each PAD as b}
            {#if b}
              {@const Icon = b[2]}
              <button aria-label={b[3]} disabled={!canJog} onclick={() => jog(b[0], b[1])}><Icon size={15} /></button>
            {:else}<span class="muted mid">XY</span>{/if}
          {/each}
        </div>
        <div class="z">
          <button aria-label="Jog Z+" disabled={!canJog} onclick={() => jog(0, 0, 1)}><ArrowUp size={15} /></button>
          <span class="muted mid">Z</span>
          <button aria-label="Jog Z-" disabled={!canJog} onclick={() => jog(0, 0, -1)}><ArrowDown size={15} /></button>
        </div>
      </div>
      <div class="row tight" style="margin-top: 8px">
        {#each [0.1, 1, 10, 50] as v}<button class:on={step === v} onclick={() => (step = v)}>{v}</button>{/each}
        <span class="muted" style="margin-left: 6px">mm per click</span>
      </div>
      <label class="field">Jog speed <input type="number" aria-label="Jog speed" bind:value={feed} min="50" max={profileOf().maxFeed} step="50" /></label>
      <label class="field">Keyboard jog <span class="row"><input type="checkbox" aria-label="Keyboard jog" bind:checked={keys} /><span class="muted">arrows, PgUp, PgDn</span></span></label>
    </section>
  </div>

  <div class="stage">
    <Preview3D result={external ? null : ui.result} stock={app.project.stock} colorByTool={false} showPaths tool={toolPos} />
    <div class="jobbar">
      <div class="row">
        <button class="primary big" disabled={!idle || !program} onclick={() => start(program)}><Play size={15} /> Start carving</button>
        {#if machine.job.state === 'paused'}
          <button class="big" onclick={() => call('resume')}><Play size={15} /> Resume</button>
        {:else}
          <button class="big" disabled={!['running', 'draining'].includes(machine.job.state)} onclick={() => call('pause')}><Pause size={15} /> Pause</button>
        {/if}
        <button class="big" disabled={!idle || !program} onclick={frame}>Trace outline</button>
        {#if !program}<button class="big" onclick={generate} disabled={!app.project.operations.length}>Calculate toolpaths</button>{/if}
        <span style="flex: 1"></span>
        <button class="ghost" onclick={() => filePicker.click()}>Open G-code file</button>
        {#if external}<button class="ghost" onclick={() => (external = null)}>Close {external.name}</button>{/if}
        <input bind:this={filePicker} data-testid="open-gcode" type="file" hidden accept=".nc,.gcode,.tap,.ngc,.txt" onchange={(e) => { if (e.currentTarget.files[0]) openGcode(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
      </div>
      <progress max={machine.job.total || 1} value={machine.job.done}></progress>
      <div class="row muted">
        <span data-testid="job-state">{machine.job.state === 'idle' ? (program ? `${program.length} lines ready` : 'No toolpaths yet') : `${machine.job.state}: line ${machine.job.done ?? 0} of ${machine.job.total ?? 0}`}</span>
        <span style="flex: 1"></span>
        <label class="row">Start from line <input class="small" type="number" aria-label="Start from line" min="1" bind:value={startLine} /></label>
        <button disabled={!idle || !program || startLine < 2} onclick={() => start(resumeFrom(program, startLine - 1, app.project.safeZ))}>Resume job</button>
      </div>
    </div>
  </div>

  <div class="side">
    <section>
      <h3>Live adjust</h3>
      {#each [['Feed', 0, 'feed'], ['Spindle', 2, 'spindle']] as [label, i, k]}
        <div class="row" style="margin-top: 6px">
          <span class="muted" style="width: 56px">{label}</span><strong style="width: 46px">{s.ov?.[i] ?? 100}%</strong>
          <button aria-label={label + ' down 10%'} disabled={!machine.connected} onclick={() => call('realtime', k + 'Down')}>−10</button>
          <button aria-label={label + ' up 10%'} disabled={!machine.connected} onclick={() => call('realtime', k + 'Up')}>+10</button>
          <button class="ghost" disabled={!machine.connected} onclick={() => call('realtime', k + 'Reset')}>Reset</button>
        </div>
      {/each}
      <div class="grid2" style="margin-top: 10px">
        <button disabled={!idle} onclick={() => confirm('Turn the spindle on?') && call('send', 'M3 S' + (machine.settings['30'] ?? 1000))}>Spindle on</button>
        <button disabled={!idle} onclick={() => call('send', 'M5')}>Spindle off</button>
      </div>
    </section>
    <section>
      <h3>Probe and level (optional hardware)</h3>
      <label class="field">Plate thickness <input type="number" aria-label="Plate thickness" step="0.1" bind:value={plate} /></label>
      <button style="width: 100%; margin-top: 8px" disabled={!canJog} onclick={probeZ}>Probe Z with touch plate</button>
      <label class="field">Level grid <select aria-label="Level grid" bind:value={probeGrid}>{#each [2, 3, 4, 5] as n}<option value={n}>{n} × {n}</option>{/each}</select></label>
      <button style="width: 100%; margin-top: 8px" disabled={!idle || !bounds} onclick={autoLevel}>Probe surface for levelling</button>
      {#if machine.level}<button class="ghost" onclick={() => (machine.level = null)}>Discard levelling data</button>{/if}
    </section>
    <section>
      <h3>Upgrades and firmware</h3>
      <button style="width: 100%; margin-bottom: 7px" onclick={() => (ui.modal = 'jobs')}>Job log and bit wear</button>
      <button style="width: 100%" onclick={() => (ui.modal = 'setup')}>Machine size and speeds</button>
      <label class="field">Endstops <span class="row"><input type="checkbox" aria-label="Endstops fitted" bind:checked={setup.endstops} onchange={saveSetup} /><span class="muted">fitted and wired</span></span></label>
      {#if setup.endstops}<p class="hint">Set $22=1 below to allow homing, then $20=1 for soft limits.</p>{/if}
      <details>
        <summary>Controller settings</summary>
        {#each Object.entries(SETTINGS) as [k, label]}
          {#if machine.settings[k] !== undefined}
            <label class="field wide">${k} {label}<input type="number" aria-label={label} value={machine.settings[k]} disabled={!idle} onchange={(e) => setting(k, e.currentTarget.value)} /></label>
          {/if}
        {/each}
      </details>
    </section>
    <section>
      <h3>Console</h3>
      <div class="console" data-testid="console">{#each machine.log.slice(-60).reverse() as l}<div class:out={l.dir === 'out'}>{l.text}</div>{/each}</div>
      <form class="row" style="flex-wrap: nowrap; margin-top: 6px" onsubmit={(e) => { e.preventDefault(); if (command.trim()) call('send', command); command = ''; }}>
        <input type="text" aria-label="Command" placeholder="G-code or $ command" bind:value={command} disabled={!canJog} />
        <button disabled={!canJog}>Send</button>
      </form>
    </section>
  </div>
</div>

<style>
  .side.left { width: 274px; border-left: 0; border-right: 1px solid var(--line); }
  .dro { display: flex; align-items: center; gap: 8px; margin-top: 5px; }
  .axis { width: 12px; font-weight: 700; }
  output { flex: 1; text-align: right; font-size: 24px; font-weight: 500; font-variant-numeric: tabular-nums; background: var(--field); border-radius: 6px; padding: 1px 9px; }
  .jog { display: flex; gap: 14px; }
  .pad { display: grid; grid-template-columns: repeat(3, 42px); grid-auto-rows: 36px; gap: 4px; }
  .z { display: grid; grid-template-columns: 42px; grid-auto-rows: 36px; gap: 4px; }
  .pad button, .z button { height: 36px; }
  .mid { display: grid; place-items: center; }
  .jobbar { position: absolute; left: 12px; right: 12px; bottom: 12px; padding: 12px; background: rgb(37 38 40 / 0.96); border-radius: 10px; }
  progress { width: 100%; height: 6px; margin: 10px 0 8px; accent-color: var(--accent); }
  .small { width: 76px !important; }
  .console { height: 150px; overflow: auto; padding: 7px 9px; background: var(--field); border-radius: 6px; font: 11px/1.6 ui-monospace, monospace; color: var(--muted); }
  .console .out { color: var(--text); }
  summary { cursor: pointer; margin-top: 10px; }
  .wide { grid-template-columns: 1fr 76px; }
</style>
