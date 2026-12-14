// DXF entities LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC -> SVG path strings (y up, drawing units).
export function parseDXF(text) {
  const rows = text.split(/\r?\n/).map((s) => s.trim());
  const pairs = [];
  for (let i = 0; i + 1 < rows.length; i += 2) pairs.push([+rows[i], rows[i + 1]]);
  const paths = [];
  let ent = null, poly = null, inside = false;
  const arcPath = (cx, cy, r, a0, a1) => {
    if (a1 <= a0) a1 += 360;
    const n = Math.ceil((a1 - a0) / 3);
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
      return `${i ? 'L' : 'M'}${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
    }).join('');
  };
  const polyPath = (v, closed) => {
    if (v.length < 2) return;
    let d = `M${v[0].x} ${v[0].y}`;
    const n = closed ? v.length : v.length - 1;
    for (let i = 0; i < n; i++) {
      const a = v[i], b = v[(i + 1) % v.length];
      if (!a.bulge) { d += `L${b.x} ${b.y}`; continue; }
      const th = 4 * Math.atan(a.bulge), chord = Math.hypot(b.x - a.x, b.y - a.y), r = chord / (2 * Math.sin(Math.abs(th) / 2));
      d += `A${r} ${r} 0 ${Math.abs(th) > Math.PI ? 1 : 0} ${a.bulge > 0 ? 1 : 0} ${b.x} ${b.y}`;
    }
    paths.push(closed ? d + 'Z' : d);
  };
  const flush = () => {
    if (!ent) return;
    const get = (c) => +(ent.data.find((p) => p[0] === c)?.[1] ?? 0);
    if (ent.type === 'LINE') paths.push(`M${get(10)} ${get(20)}L${get(11)} ${get(21)}`);
    else if (ent.type === 'CIRCLE') paths.push(arcPath(get(10), get(20), get(40), 0, 360) + 'Z');
    else if (ent.type === 'ARC') paths.push(arcPath(get(10), get(20), get(40), get(50), get(51)));
    else if (ent.type === 'LWPOLYLINE') {
      const v = [];
      for (const [c, val] of ent.data) {
        if (c === 10) v.push({ x: +val, y: 0, bulge: 0 });
        else if (c === 20) v.at(-1).y = +val;
        else if (c === 42) v.at(-1).bulge = +val;
      }
      polyPath(v, get(70) & 1);
    } else if (ent.type === 'POLYLINE') poly = { v: [], closed: get(70) & 1 };
    else if (ent.type === 'VERTEX' && poly) poly.v.push({ x: get(10), y: get(20), bulge: get(42) });
    else if (ent.type === 'SEQEND' && poly) { polyPath(poly.v, poly.closed); poly = null; }
    ent = null;
  };
  for (const [code, value] of pairs) {
    if (code === 2 && value === 'ENTITIES') inside = true;
    else if (code === 0) {
      flush();
      if (value === 'ENDSEC') inside = false;
      else if (inside) ent = { type: value, data: [] };
    } else ent?.data.push([code, value]);
  }
  return paths;
}
