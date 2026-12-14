<script>
  import { onMount } from 'svelte';
  import * as THREE from 'three';
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
  let { result, stock, colorByTool = true, showPaths = true, tool = null } = $props();

  let host, renderer, scene, camera, controls, group, marker, shown = '';
  const draw = () => renderer && renderer.render(scene, camera);

  onMount(() => {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      host.textContent = '3D preview needs WebGL, which is not available.';
      return;
    }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    host.appendChild(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault());
    renderer.domElement.addEventListener('webglcontextrestored', () => draw());
    scene = new THREE.Scene();
    scene.background = new THREE.Color('#17181a');
    camera = new THREE.PerspectiveCamera(32, 1, 1, 10000);
    camera.up.set(0, 0, 1);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.addEventListener('change', draw);
    scene.add(new THREE.HemisphereLight('#fff4e4', '#2a2520', 1.1));
    const sun = new THREE.DirectionalLight('#ffffff', 2.1);
    sun.position.set(-0.8, 0.8, 0.7); // top left on screen, so relief never looks inside out
    scene.add(sun);
    group = new THREE.Group();
    marker = new THREE.Mesh(new THREE.ConeGeometry(2.5, 12, 24).rotateX(-Math.PI / 2).translate(0, 0, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    marker.visible = false;
    scene.add(group, marker);
    const ro = new ResizeObserver(() => {
      renderer.setSize(host.clientWidth, host.clientHeight);
      camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      camera.updateProjectionMatrix();
      draw();
    });
    ro.observe(host);
    home();
    build();
    return () => {
      ro.disconnect();
      controls.dispose();
      group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      renderer.dispose();
      renderer.forceContextLoss(); // browsers cap live WebGL contexts
    };
  });

  export function home() {
    const d = Math.max(stock.w, stock.h);
    camera.position.set(stock.w / 2, stock.h / 2 - d * 1.45, d * 1.7);
    controls.target.set(stock.w / 2, stock.h / 2 - d * 0.09, 0);
    controls.update();
    draw();
  }

  function build() {
    if (!group) return;
    for (const c of [...group.children]) { group.remove(c); c.geometry.dispose(); c.material.dispose(); }
    const sim = result?.sim;
    const src = sim?.hm ?? { nx: 2, ny: 2, z: new Float32Array(4) };
    const step = Math.max(1, Math.ceil(Math.sqrt((src.nx * src.ny) / 1.5e6)));
    const nx = Math.floor((src.nx - 1) / step) + 1, ny = Math.floor((src.ny - 1) / step) + 1;
    const sx = sim ? src.res * step : stock.w, sy = sim ? src.res * step : stock.h;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3), index = [];
    const wood = new THREE.Color('#c98f52'), fresh = new THREE.Color('#dcae72'), c = new THREE.Color();
    const palette = result?.ops.map((o) => new THREE.Color(o.color)) ?? [];
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const q = (j * step) * src.nx + i * step, k = j * nx + i;
        pos.set([Math.min(stock.w, i * sx), Math.min(stock.h, j * sy), src.z[q]], k * 3);
        const owner = sim ? sim.owner[q] : -1;
        if (owner >= 0 && colorByTool) c.copy(palette[owner]);
        else c.copy(owner >= 0 ? fresh : wood).offsetHSL(0, 0, Math.sin(j * sy * 0.9 + Math.sin(i * sx * 0.07) * 3) * 0.018);
        col.set([c.r, c.g, c.b], k * 3);
        if (i && j) index.push(k - nx - 1, k - nx, k, k - nx - 1, k, k - 1);
      }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })));
    const box = new THREE.BoxGeometry(stock.w, stock.h, stock.t);
    box.translate(stock.w / 2, stock.h / 2, -stock.t / 2);
    group.add(new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: '#7a5a38' })));
    box.dispose();
    if (showPaths && result)
      result.ops.forEach((op) => {
        const v = [];
        for (const p of op.paths)
          for (let s = 1; s < p.pts.length; s++) v.push(p.pts[s - 1][0], p.pts[s - 1][1], p.pts[s - 1][2] + 0.15, p.pts[s][0], p.pts[s][1], p.pts[s][2] + 0.15);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
        group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: op.color, transparent: true, opacity: 0.85 })));
      });
    draw();
  }

  let framed = '';
  $effect(() => { const k = stock.w + 'x' + stock.h; if (camera && k !== framed) { framed = k; home(); } });
  $effect(() => { result; colorByTool; showPaths; stock.w; stock.h; stock.t; build(); });
  $effect(() => {
    if (!marker) return;
    // Status reports arrive five times a second: only redraw when the bit has moved.
    const key = tool ? tool.map((v) => v.toFixed(1)).join() : '';
    if (key === shown) return;
    shown = key;
    marker.visible = !!tool;
    if (tool) marker.position.set(tool[0], tool[1], tool[2]);
    draw();
  });
</script>

<div class="host" bind:this={host} data-testid="preview3d"></div>

<style>
  .host { position: absolute; inset: 0; overflow: hidden; }
</style>
