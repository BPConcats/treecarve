// A small GRBL 1.1 stand-in so the app can be tried (and tested) with no machine attached.
import { walk } from './gcode.js';

export function createSimulator({ speed = 20, tick = 20 } = {}) {
  let out = () => {};
  let buf = '', hold = false, mpos = [0, 0, 0], wco = [0, 0, 0], queue = [], modal = { abs: true, f: 500, motion: 0 };
  let timer = null, rxBytes = 0, maxRx = 0;
  const reply = (s) => setTimeout(() => out(s + '\r\n'), 0);
  const settings = { 20: 0, 21: 0, 22: 0, 30: 1000, 32: 0, 110: 1500, 111: 1500, 112: 500, 130: 300, 131: 180, 132: 40 };

  function step() {
    if (hold || !queue.length) return;
    let budget = (tick / 1000) * speed;
    while (queue.length && budget > 0) {
      const c = queue[0];
      if (c.target) {
        const d = Math.hypot(...c.target.map((v, i) => v - mpos[i]));
        const t = (d / Math.max(1, c.feed)) * 60;
        if (t <= budget) { mpos = c.target.slice(); budget -= t; }
        else { mpos = mpos.map((v, i) => v + (c.target[i] - v) * (budget / t)); return; }
      } else if (c.dwell > budget) { c.dwell -= budget; return; }
      else budget -= c.dwell ?? 0;
      queue.shift();
      rxBytes -= c.len;
      reply('ok');
    }
  }

  function exec(line) {
    const len = line.length + 1;
    rxBytes += len;
    maxRx = Math.max(maxRx, rxBytes);
    const u = line.toUpperCase();
    const done = (...msgs) => { rxBytes -= len; msgs.forEach(reply); };
    if (u === '$$') return done(...Object.entries(settings).map(([k, v]) => `$${k}=${v}`), 'ok');
    let m = u.match(/^\$(\d+)=([-\d.]+)$/);
    if (m) { settings[m[1]] = +m[2]; return done('ok'); }
    if (u === '$X') return done('ok');
    if (u === '$H') return settings[22] ? (mpos = [0, 0, 0], done('ok')) : done('error:5');
    if (u.startsWith('$J=')) {
      const w = Object.fromEntries([...u.slice(3).matchAll(/([XYZF])(-?[\d.]+)/g)].map((q) => [q[1], +q[2]]));
      const abs = !u.includes('G91');
      const target = mpos.map((v, i) => { const a = 'XYZ'[i]; return w[a] === undefined ? v : abs ? w[a] + wco[i] : v + w[a]; });
      queue.push({ target, feed: w.F, len: 0, jog: true });
      return done('ok');
    }
    if (u.startsWith('G10L20') || u.startsWith('G10 L20')) {
      for (const [, a, v] of u.matchAll(/([XYZ])(-?[\d.]+)/g)) wco['XYZ'.indexOf(a)] = mpos['XYZ'.indexOf(a)] - +v;
      return done('ok');
    }
    if (u.includes('M6')) return done('error:20');
    if (u.startsWith('G38')) {
      const z = +(u.match(/Z(-?[\d.]+)/)?.[1] ?? -10);
      mpos = [mpos[0], mpos[1], mpos[2] + z / 4];
      return done(`[PRB:${mpos.map((v) => v.toFixed(3)).join(',')}:1]`, 'ok');
    }
    let cmd = { dwell: 0, len };
    walk([u], ({ state, moved, dwell }) => {
      if (/G9[01]/.test(u)) modal.abs = !u.includes('G91');
      if (/(^|[^0-9])G0?[0-3](?![0-9])/.test(u)) modal.motion = state.motion;
      if (/F/.test(u)) modal.f = state.f;
      if (dwell) cmd = { dwell, len };
      else if (moved) {
        const target = mpos.map((v, i) => {
          const q = u.match(new RegExp('XYZ'[i] + '(-?[\\d.]+)'));
          if (!q) return queue.findLast((c) => c.target)?.target[i] ?? v;
          return modal.abs ? +q[1] + wco[i] : (queue.findLast((c) => c.target)?.target[i] ?? v) + +q[1];
        });
        cmd = { target, feed: modal.motion === 0 ? 1500 : modal.f, len };
      }
    });
    queue.push(cmd);
  }

  return {
    onData(fn) {
      out = fn;
      timer = setInterval(step, tick);
      reply("Grbl 1.1h ['$' for help]");
    },
    write(data) {
      if (data === '?') {
        const st = hold ? 'Hold:0' : queue.length ? (queue[0].jog ? 'Jog' : 'Run') : 'Idle';
        return reply(`<${st}|MPos:${mpos.map((v) => v.toFixed(3)).join(',')}|FS:0,0|WCO:${wco.map((v) => v.toFixed(3)).join(',')}>`);
      }
      if (data === '!') { hold = true; return; }
      if (data === '~') { hold = false; return; }
      if (data === '\x18') { hold = false; queue = []; buf = ''; rxBytes = 0; return reply("Grbl 1.1h ['$' for help]"); }
      if (data === '\x85') { queue = queue.filter((c) => !c.jog); return; }
      if (data.charCodeAt(0) >= 0x90) return;
      buf += data;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { exec(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
    },
    close() { clearInterval(timer); },
    get maxRx() { return maxRx; },
    get position() { return mpos.map((v, i) => v - wco[i]); },
  };
}
