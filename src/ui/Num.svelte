<script>
  // Millimetre field that displays in the project's chosen unit.
  import { app } from './state.svelte.js';
  let { value, onchange, label = '', raw = false, step = 1, min, placeholder = '' } = $props();
  const k = $derived(!raw && app.project.units === 'in' ? 25.4 : 1);
  const shown = $derived(value === undefined || value === null ? '' : +(value / k).toFixed(k === 1 ? 2 : 4));
</script>

<input type="number" aria-label={label || undefined} {placeholder} value={shown} step={k === 1 ? step : 0.01} {min}
  onchange={(e) => { const v = parseFloat(e.currentTarget.value); if (Number.isFinite(v)) onchange(v * k); }} />
