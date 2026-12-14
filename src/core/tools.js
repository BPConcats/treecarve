// Tool library, materials and beginner-safe feeds. All units mm, mm/min.
export const TOOLS = [
  { id: 'flat-3175', name: '1/8" flat end mill (3.175 mm)', type: 'flat', dia: 3.175, angle: 0, color: '#4c9bf5', use: 'Roughing, pockets, cutting shapes out' },
  { id: 'flat-2', name: '2 mm flat end mill', type: 'flat', dia: 2, angle: 0, color: '#7c6cf0', use: 'Smaller pockets and cut-outs' },
  { id: 'flat-1', name: '1 mm flat end mill', type: 'flat', dia: 1, angle: 0, color: '#b866e0', use: 'Fine slots and tiny pockets (fragile)' },
  { id: 'ball-3175', name: '1/8" ball nose (3.175 mm)', type: 'ball', dia: 3.175, angle: 0, color: '#f2a33c', use: 'Smooth 3D surfaces, bowls' },
  { id: 'ball-2', name: '2 mm ball nose', type: 'ball', dia: 2, angle: 0, color: '#ef6a5b', use: '3D carving with more detail' },
  { id: 'ball-1', name: '1 mm ball nose', type: 'ball', dia: 1, angle: 0, color: '#e8559a', use: 'Fine 3D detail such as faces and hair (slow)' },
  { id: 'taper-05', name: '0.5 mm tip tapered ball (10°)', type: 'taper', dia: 3.175, tip: 0.5, angle: 10, color: '#36c5c0', use: 'Best choice for portrait reliefs' },
  { id: 'v-60', name: '60° V-bit', type: 'v', dia: 3.175, tip: 0.1, angle: 60, color: '#d9c13a', use: 'V-carved lettering' },
  { id: 'v-90', name: '90° V-bit', type: 'v', dia: 6, tip: 0.1, angle: 90, color: '#9fc63b', use: 'Large lettering, chamfers' },
  { id: 'v-30', name: '30° engraving bit (0.1 mm tip)', type: 'v', dia: 3.175, tip: 0.1, angle: 30, color: '#5fc46a', use: 'Fine line engraving' },
  { id: 'keyhole', name: 'Keyhole bit (9.5 mm head)', type: 'keyhole', dia: 9.5, angle: 0, color: '#8d6e63', use: 'Hanging slots on the back of signs' },
  { id: 'drill-3', name: '3 mm drill', type: 'drill', dia: 3, angle: 0, color: '#aab2bd', use: 'Holes' },
  { id: 'laser', name: 'Laser module', type: 'laser', dia: 0.15, angle: 0, color: '#ff3b3b', use: 'Laser engraving (needs laser head)' },
];

// Values for a 1/8" two-flute bit on a light 3018-class machine.
export const MATERIALS = {
  softwood: { name: 'Softwood (pine, basswood)', feed: 700, plunge: 200, doc: 1.0, rpm: 10000 },
  hardwood: { name: 'Hardwood (oak, maple, cherry)', feed: 450, plunge: 150, doc: 0.6, rpm: 10000 },
  mdf: { name: 'MDF / plywood', feed: 700, plunge: 200, doc: 1.0, rpm: 10000 },
  acrylic: { name: 'Acrylic', feed: 500, plunge: 150, doc: 0.5, rpm: 8000 },
  hdpe: { name: 'HDPE', feed: 700, plunge: 200, doc: 1.0, rpm: 8000 },
  foam: { name: 'Foam / wax', feed: 1200, plunge: 400, doc: 3.0, rpm: 10000 },
  pcb: { name: 'PCB (FR4)', feed: 200, plunge: 60, doc: 0.1, rpm: 10000 },
  aluminium: { name: 'Aluminium (light passes only)', feed: 150, plunge: 40, doc: 0.1, rpm: 10000 },
};

export const MACHINES = {
  tt1810: { name: 'Two Trees 180 × 100 (small desktop)', x: 180, y: 100, z: 40, maxRpm: 10000, rigidity: 0.7, maxFeed: 1000, maxPlunge: 300 },
  ttc3018: { name: 'Two Trees TTC3018 / 3018 Pro', x: 300, y: 180, z: 40, maxRpm: 10000, rigidity: 1, maxFeed: 1500, maxPlunge: 500 },
  ttc450: { name: 'Two Trees TTC450 / 450 Pro', x: 460, y: 460, z: 80, maxRpm: 10000, rigidity: 1.5, maxFeed: 3000, maxPlunge: 800 },
  ttc6050: { name: 'Two Trees TTC6050', x: 600, y: 500, z: 100, maxRpm: 24000, rigidity: 1.8, maxFeed: 4000, maxPlunge: 1000 },
  custom: { name: 'My own build', x: 300, y: 300, z: 60, maxRpm: 10000, rigidity: 1, maxFeed: 2000, maxPlunge: 600 },
};

// A preset with the user's own measurements laid over it.
export const machineProfile = (id, edits = {}) => ({ ...(MACHINES[id] ?? MACHINES.tt1810), ...edits });

// Apply the cutting speed multiplier, then never exceed what the machine can do.
export function limitFeeds(p, machine, speed = 1) {
  const feed = Math.max(20, Math.round(Math.min(p.feed * speed, machine.maxFeed ?? Infinity)));
  const plunge = Math.max(10, Math.round(Math.min(p.plunge * speed, machine.maxPlunge ?? Infinity, feed)));
  return { ...p, feed, plunge };
}

export const getTool = (id, custom = []) => [...custom, ...TOOLS].find((t) => t.id === id);

export function feedsFor(tool, materialId, rigidity = 1) {
  const m = MATERIALS[materialId] ?? MATERIALS.softwood;
  // Small bits break easily: scale feed and depth with diameter.
  const d = tool.type === 'v' ? 2 : tool.type === 'taper' ? 1.5 : tool.dia;
  const k = Math.min(1, Math.max(0.35, d / 3.175));
  const feed = Math.round(m.feed * k * rigidity);
  return {
    feed,
    plunge: Math.round(Math.min(m.plunge * k * rigidity, feed)),
    doc: +Math.max(0.05, m.doc * k).toFixed(2),
    rpm: m.rpm,
    stepover: tool.type === 'flat' ? +(tool.dia * 0.4).toFixed(2)
      : tool.type === 'taper' ? +(tool.tip * 0.4).toFixed(2)
      : tool.type === 'ball' ? +(tool.dia * 0.1).toFixed(2) : 0.2,
  };
}

// Radial profile: height of the cutting surface above the tip at radius r.
export function toolProfile(tool, r) {
  const R = tool.dia / 2;
  if (r > R + 1e-9) return Infinity;
  if (tool.type === 'ball') return R - Math.sqrt(Math.max(0, R * R - r * r));
  if (tool.type === 'v') {
    const t = (tool.tip ?? 0) / 2;
    return r <= t ? 0 : (r - t) / Math.tan((tool.angle * Math.PI) / 360);
  }
  if (tool.type === 'taper') {
    // Ball tip blending tangentially into a cone of half angle a.
    const rt = tool.tip / 2, a = (tool.angle * Math.PI) / 360;
    const rx = rt * Math.cos(a);
    if (r <= rx) return rt - Math.sqrt(rt * rt - r * r);
    return rt - Math.sqrt(rt * rt - rx * rx) + (r - rx) / Math.tan(a);
  }
  return 0;
}
