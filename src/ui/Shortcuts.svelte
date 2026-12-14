<script>
  let { onclose } = $props();
  const GROUPS = [
    ['Design (as in Illustrator)', [['V / A', 'Select / direct select'], ['P / N', 'Pen / pencil'], ['M / L / \\', 'Rectangle / ellipse / line'], ['T', 'Type'], ['O', 'Reflect'], ['H, Space / Z', 'Hand / zoom'], ['Alt-drag', 'Copy while moving'], ['Ctrl+G, Ctrl+Shift+G', 'Group, ungroup'], ['Ctrl+] [ (with Shift)', 'Forward, back (all the way)'], ['Ctrl+F, Ctrl+Shift+V', 'Paste in place'], ['Ctrl+2 / Ctrl+3', 'Lock / hide (add Alt to undo)'], ['Ctrl+8', 'Compound path'], ['Arrows, with Shift', 'Nudge 1 mm, 10 mm']]],
    ['Photo editor (as in Photoshop)', [['V M L W C', 'Move, marquee, lasso, wand, crop'], ['B E S J', 'Brush, eraser, clone, heal'], ['G / Shift+G', 'Gradient / bucket'], ['O / Shift+O / R', 'Dodge / burn / blur'], ['[ ] (with Shift)', 'Brush size (hardness)'], ['1 to 0', 'Brush opacity'], ['X / D', 'Swap / default colours'], ['Ctrl+D, Ctrl+Shift+I', 'Deselect, invert selection'], ['Ctrl+L M U I', 'Levels, curves, hue, invert'], ['Ctrl+J / Ctrl+E', 'Duplicate / merge layer'], ['Alt / Ctrl+Backspace', 'Fill foreground / background']]],
    ['Everywhere', [['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'], ['Ctrl+N O S', 'New, open, save'], ['Ctrl+Shift+E', 'Export G-code'], ['Ctrl+0, Ctrl+ + -', 'Fit, zoom'], ['F1', 'This list']]],
  ];
</script>

<div class="modal-back">
  <div class="keys" role="dialog" aria-label="Shortcuts">
    {#each GROUPS as [title, list]}
      <div><h3>{title}</h3>{#each list as [k, what]}<p><kbd>{k}</kbd><span>{what}</span></p>{/each}</div>
    {/each}
    <button class="primary" onclick={onclose}>Close</button>
  </div>
</div>

<style>
  .keys { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; width: min(1100px, 94vw); max-height: 90vh; overflow: auto; padding: 22px; background: var(--panel); border-radius: 12px; }
  p { display: flex; justify-content: space-between; gap: 10px; margin: 7px 0; }
  kbd { font: 12px ui-monospace, monospace; color: var(--text); }
  span { color: var(--muted); text-align: right; }
  button { grid-column: 3; justify-self: end; }
</style>
