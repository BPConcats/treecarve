// Small PostScript path interpreter: enough for EPS written by Illustrator, Inkscape, cairo and most CAD tools.
// Returns SVG path strings in PostScript points (y up).
export function parseEPS(text) {
  const start = text.indexOf('%!');
  let src = text.slice(Math.max(0, start)).replace(/%%BeginBinary[^]*?%%EndBinary/g, '').replace(/%[^\n\r]*/g, '');
  const tokens = src.match(/\((?:\\.|[^\\()])*\)|<<|>>|<[^<>]*>|[{}\[\]]|\/?[^\s{}\[\]()<>\/]+|\//g) ?? [];
  let pos = 0;
  const parse = () => {
    const t = tokens[pos++];
    if (t === '{') { const p = []; while (pos < tokens.length && tokens[pos] !== '}') p.push(parse()); pos++; return { proc: p }; }
    if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return +t;
    if (t[0] === '/') return { lit: t.slice(1) };
    if (t[0] === '(' || (t[0] === '<' && t !== '<<')) return { str: t };
    return { name: t };
  };
  const stack = [], user = {}, paths = [];
  let ctm = [1, 0, 0, 1, 0, 0], saved = [], d = '', cur = [0, 0], first = [0, 0], steps = 0;
  const tx = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  const fmt = (p) => `${+p[0].toFixed(4)} ${+p[1].toFixed(4)}`;
  const pop = (n = 1) => stack.splice(stack.length - n, n);
  const nums = (n) => pop(n).map(Number);
  const move = (p) => { d += `M${fmt(p)}`; cur = first = p; };
  const line = (p) => { d += `L${fmt(p)}`; cur = p; };
  const curve = (a, b, c) => { d += `C${fmt(a)} ${fmt(b)} ${fmt(c)}`; cur = c; };
  const close = () => { if (d) d += 'Z'; cur = first; };
  const paint = () => { if (/[LC]/.test(d)) paths.push(d); d = ''; };
  const concat = ([a, b, c, dd, e, f]) => {
    const [A, B, C, D, E, F] = ctm;
    ctm = [a * A + b * C, a * B + b * D, c * A + dd * C, c * B + dd * D, e * A + f * C + E, e * B + f * D + F];
  };
  const arc = (dir) => {
    const [x, y, r, a1, a2] = nums(5);
    let span = a2 - a1;
    if (dir > 0) while (span < 0) span += 360; else while (span > 0) span -= 360;
    const n = Math.max(1, Math.ceil(Math.abs(span) / 90)), step = (span / n) * (Math.PI / 180), k = (4 / 3) * Math.tan(step / 4);
    let a = (a1 * Math.PI) / 180;
    const p0 = tx(x + r * Math.cos(a), y + r * Math.sin(a));
    d ? line(p0) : move(p0);
    for (let i = 0; i < n; i++, a += step) {
      const b = a + step;
      curve(tx(x + r * (Math.cos(a) - k * Math.sin(a)), y + r * (Math.sin(a) + k * Math.cos(a))),
        tx(x + r * (Math.cos(b) + k * Math.sin(b)), y + r * (Math.sin(b) - k * Math.cos(b))),
        tx(x + r * Math.cos(b), y + r * Math.sin(b)));
    }
  };
  const abs = (x, y) => tx(x, y);
  const rel = (x, y) => [cur[0] + ctm[0] * x + ctm[2] * y, cur[1] + ctm[1] * x + ctm[3] * y];
  const ops = {
    moveto: () => move(abs(...nums(2))), rmoveto: () => move(rel(...nums(2))),
    lineto: () => line(abs(...nums(2))), rlineto: () => line(rel(...nums(2))),
    curveto: () => { const n = nums(6); curve(abs(n[0], n[1]), abs(n[2], n[3]), abs(n[4], n[5])); },
    rcurveto: () => { const n = nums(6); curve(rel(n[0], n[1]), rel(n[2], n[3]), rel(n[4], n[5])); },
    closepath: close, newpath: () => { d = ''; },
    stroke: paint, fill: paint, eofill: paint, clip: () => {}, eoclip: () => {}, show: () => pop(),
    arc: () => arc(1), arcn: () => arc(-1),
    rectfill: () => rect(), rectstroke: () => rect(), rectclip: () => pop(4),
    re: () => { const [x, y, w, h] = nums(4); move(tx(x, y)); line(tx(x + w, y)); line(tx(x + w, y + h)); line(tx(x, y + h)); close(); },
    translate: () => concat([1, 0, 0, 1, ...nums(2)]),
    scale: () => { const [x, y] = nums(2); concat([x, 0, 0, y, 0, 0]); },
    rotate: () => { const a = (nums(1)[0] * Math.PI) / 180; concat([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
    concat: () => { const m = pop()[0]; if (Array.isArray(m)) concat(m); },
    gsave: () => saved.push([ctm, d, cur, first]), grestore: () => { if (saved.length) [ctm, d, cur, first] = saved.pop(); },
    def: () => { const [k, v] = pop(2); if (k?.lit !== undefined) user[k.lit] = v; },
    bind: () => {}, load: () => { const [k] = pop(); stack.push(user[k?.lit] ?? { proc: [{ name: k?.lit }] }); },
    exch: () => { const [a, b] = pop(2); stack.push(b, a); }, dup: () => stack.push(stack.at(-1)), pop: () => pop(),
    index: () => { const [n] = nums(1); stack.push(stack[stack.length - 1 - n]); },
    roll: () => { const [n, j] = nums(2); const s = pop(n); const k = ((j % n) + n) % n; stack.push(...s.slice(n - k), ...s.slice(0, n - k)); },
    add: () => { const [a, b] = nums(2); stack.push(a + b); }, sub: () => { const [a, b] = nums(2); stack.push(a - b); },
    mul: () => { const [a, b] = nums(2); stack.push(a * b); }, div: () => { const [a, b] = nums(2); stack.push(a / b); },
    neg: () => stack.push(-nums(1)[0]),
    if: () => { const [c, p] = pop(2); if (c === true) run(p); }, ifelse: () => { const [c, a, b] = pop(3); run(c === true ? a : b); },
    exec: () => run(pop()[0]), showpage: () => {}, save: () => { stack.push({ save: 1 }); ops.gsave(); }, restore: () => { pop(); ops.grestore(); },
    dict: () => { pop(); stack.push({ dict: 1 }); }, begin: () => pop(), end: () => {},
    true: () => stack.push(true), false: () => stack.push(false),
    setlinewidth: () => pop(), setlinecap: () => pop(), setlinejoin: () => pop(), setmiterlimit: () => pop(), setdash: () => pop(2),
    setrgbcolor: () => pop(3), setgray: () => pop(), setcmykcolor: () => pop(4), selectfont: () => pop(2), setfont: () => pop(), findfont: () => {}, scalefont: () => pop(),
  };
  // Illustrator short operators, used when the prolog does not define them.
  const ai = {
    m: 'moveto', l: 'lineto', L: 'lineto', c: 'curveto', C: 'curveto', h: 'closepath', H: 'closepath', S: 'stroke', f: 'fill', F: 'fill', B: 'fill', b: 'fill', s: 'stroke', n: 'newpath', N: 'newpath',
  };
  function rect() { if (stack.length >= 4) ops.re(); }
  function exec(tok, depth) {
    if (++steps > 4e6) throw new Error('EPS file is too complex');
    if (typeof tok === 'number' || tok.lit !== undefined || tok.proc || tok.str !== undefined) return stack.push(tok);
    const n = tok.name;
    if (n === '[') return stack.push({ mark: 1 });
    if (n === ']') { let i = stack.length - 1; while (i >= 0 && !stack[i]?.mark) i--; const a = stack.splice(i); return stack.push(a.slice(1)); }
    if (n in user) { const v = user[n]; return v?.proc ? run(v, depth + 1) : stack.push(v); }
    if (ops[n]) return ops[n]();
    if (n === 'v') { const q = nums(4); return curve(cur, abs(q[0], q[1]), abs(q[2], q[3])); }
    if (n === 'y') { const q = nums(4); const e = abs(q[2], q[3]); return curve(abs(q[0], q[1]), e, e); }
    if (ai[n]) { if (/[bsfhH]/.test(n) && /^[bs]$/.test(n)) close(); return ops[ai[n]](); }
    if (n === 'cm') { const m = stack.at(-1); return Array.isArray(m) ? ops.concat() : concat(nums(6)); }
    if (n === 'q') return ops.gsave();
    if (n === 'Q') return ops.grestore();
  }
  function run(p, depth = 0) {
    if (depth > 60 || !p?.proc) return;
    for (const t of p.proc) exec(t, depth);
  }
  while (pos < tokens.length) exec(parse(), 0);
  paint();
  return paths;
}
