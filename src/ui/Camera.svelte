<script>
  import { onDestroy } from 'svelte';
  import { app, ui, notify } from './state.svelte.js';
  import { shop, keep } from './shop.svelte.js';
  import { homography, project } from '../core/shop.js';

  const NAMES = ['front left', 'front right', 'back right', 'back left'];
  let canvas = $state(), video = $state(), live = $state(false), shot = $state.raw(null), points = $state([]), stream;

  function stopCam() { stream?.getTracks().forEach((t) => t.stop()); stream = null; live = false; }
  onDestroy(stopCam);
  async function webcam() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1920, height: 1080 } });
      live = true;
      video.srcObject = stream;
      await video.play();
    } catch (e) {
      stopCam();
      notify(`No camera: ${e.message}. You can load a photo instead.`, 'error');
    }
  }
  function take(source, w, h) {
    const k = Math.min(1, 1600 / Math.max(w, h)), c = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
    c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
    shot = c;
    points = [];
  }
  const capture = () => { take(video, video.videoWidth, video.videoHeight); stopCam(); };
  async function load(file) {
    const img = await createImageBitmap(file);
    stopCam();
    take(img, img.width, img.height);
  }
  $effect(() => {
    if (!canvas || !shot) return;
    canvas.width = shot.width; canvas.height = shot.height;
    const g = canvas.getContext('2d');
    g.drawImage(shot, 0, 0);
    g.font = `${Math.max(14, shot.width / 60)}px sans-serif`;
    points.forEach(([x, y], i) => {
      const px = x * shot.width, py = y * shot.height, r = Math.max(5, shot.width / 150);
      g.fillStyle = '#00ae42'; g.beginPath(); g.arc(px, py, r, 0, 7); g.fill();
      g.fillText(String(i + 1), px + r, py - r);
    });
  });
  function click(e) {
    if (points.length >= 4) return;
    const b = canvas.getBoundingClientRect();
    points.push([(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]);
  }
  // Square the photo up to the stock: every output pixel looks up where it was in the picture.
  function apply() {
    const { w, h } = app.project.stock, k = Math.min(8, 1400 / Math.max(w, h));
    const out = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
    const W = out.width, H = out.height, sw = shot.width, sh = shot.height;
    const H_ = homography([[0, H], [W, H], [W, 0], [0, 0]], points.map(([x, y]) => [x * sw, y * sh]));
    if (!H_) return notify('Those corners are in a line. Click the four corners again.', 'error');
    const src = shot.getContext('2d').getImageData(0, 0, sw, sh).data, g = out.getContext('2d'), img = g.createImageData(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const [u, v] = project(H_, [x + 0.5, y + 0.5]);
        if (u < 0 || v < 0 || u >= sw || v >= sh) continue;
        const from = (Math.floor(v) * sw + Math.floor(u)) * 4, to = (y * W + x) * 4;
        img.data.set(src.subarray(from, from + 4), to);
      }
    g.putImageData(img, 0, 0);
    ui.backdrop = out.toDataURL('image/jpeg', 0.85);
    shop.corners = $state.snapshot(points);
    keep();
    ui.modal = null;
  }
</script>

<div class="modal-back">
  <div class="modal" role="dialog" aria-label="Camera alignment" style="width: min(860px, 94vw)">
    <h2>Line up with a camera</h2>
    <p class="muted">Put the material on the bed, take a picture, then click its corners. The picture is drawn under your design so you can place art by eye. Check the outline on the machine before you cut.</p>
    <div class="row">
      {#if live}<button class="primary" onclick={capture}>Take picture</button>{:else}<button onclick={webcam}>Use webcam</button>{/if}
      <label class="pick">Load a photo <input type="file" data-testid="camera-photo" accept="image/*" onchange={(e) => e.currentTarget.files[0] && load(e.currentTarget.files[0])} /></label>
    </div>
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} class:hidden={!live} playsinline muted></video>
    {#if shot && !live}
      <p><b>{points.length < 4 ? `Click the ${NAMES[points.length]} corner of the material` : 'All four corners set'}</b></p>
      <canvas bind:this={canvas} data-testid="camera-shot" onclick={click}></canvas>
    {/if}
    <div class="row" style="justify-content: flex-end; margin-top: 12px">
      {#if ui.backdrop}<button onclick={() => { ui.backdrop = null; ui.modal = null; }}>Remove picture</button>{/if}
      {#if shot && shop.corners}<button onclick={() => (points = [...shop.corners])}>Use last corners (camera not moved)</button>{/if}
      {#if points.length}<button onclick={() => (points = [])}>Redo corners</button>{/if}
      <button onclick={() => (ui.modal = null)}>Cancel</button>
      <button class="primary" disabled={points.length < 4} onclick={apply}>Use picture</button>
    </div>
  </div>
</div>

<style>
  video, canvas { display: block; width: 100%; max-height: 52vh; object-fit: contain; margin-top: 10px; }
  canvas { width: auto; max-width: 100%; cursor: crosshair; }
  .hidden { display: none; }
</style>
