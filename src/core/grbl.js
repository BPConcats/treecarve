// GRBL 1.1 driver: character-counting streamer, status polling, tool-change pause.
// transport: {write(string), onData(fn), close()}
import { stripComment } from './gcode.js';

const RX = 127;
export const RT = {
  status: '?', hold: '!', resume: '~', reset: '\x18', jogCancel: '\x85',
  feedReset: '\x90', feedUp: '\x91', feedDown: '\x92',
  spindleReset: '\x99', spindleUp: '\x9a', spindleDown: '\x9b',
};
export const ERRORS = {
  1: 'Bad G-code letter', 2: 'Bad number', 3: 'Unknown $ command', 8: 'Command needs the machine to be idle', 9: 'Locked: unlock ($X) first',
  15: 'Jog would exceed machine travel', 20: 'Unsupported command', 22: 'Feed rate not set',
};
export const ALARMS = { 1: 'Hard limit hit', 2: 'Soft limit', 3: 'Reset while moving: position lost, re-zero', 4: 'Probe fail', 5: 'Probe did not touch', 8: 'Homing failed', 9: 'Homing failed: no switch found' };

export class Grbl {
  constructor(transport, emit = () => {}, { pollMs = 200 } = {}) {
    this.t = transport;
    this.emit = emit;
    this.queue = [];   // manual commands
    this.sent = [];    // in flight: {len, resolve, job}
    this.job = null;
    this.buf = '';
    this.status = { state: 'Unknown', mpos: [0, 0, 0], wpos: [0, 0, 0], wco: [0, 0, 0], ov: [100, 100, 100], feed: 0, spindle: 0 };
    this.settings = {};
    transport.onData((d) => this._data(d));
    if (pollMs) this.timer = setInterval(() => this.t.write(RT.status), pollMs);
  }

  dispose() {
    clearInterval(this.timer);
    this.t.close();
  }

  send(line) {
    return new Promise((resolve) => {
      this.queue.push({ line: line.trim(), resolve });
      this._pump();
    });
  }

  realtime(name) {
    this.t.write(RT[name]);
  }

  _write(item) {
    const data = item.line + '\n';
    this.sent.push({ len: data.length, resolve: item.resolve, job: item.job, line: item.line, index: item.index });
    this.t.write(data);
    this.emit('log', { dir: 'out', text: item.line, job: !!item.job });
  }

  _used() {
    return this.sent.reduce((n, s) => n + s.len, 0);
  }

  _pump() {
    // EEPROM writes block the serial port, so $ settings go one at a time.
    while (this.queue.length && this._used() + this.queue[0].line.length + 1 <= RX) this._write(this.queue.shift());
    const j = this.job;
    if (!j || j.state !== 'running') return;
    while (j.next < j.lines.length) {
      const raw = j.lines[j.next];
      let line = stripComment(raw);
      if (/\bM0?6\b/.test(line)) {
        j.state = 'draining';
        j.change = (raw.match(/\(TOOL ([^]*)\)/) || [])[1] || 'next bit';
        j.next++;
        this._drain(j);
        return;
      }
      line = line.replace(/\s+/g, '');
      if (!line) { j.next++; continue; }
      if (this._used() + line.length + 1 > RX) return;
      this._write({ line, job: j, index: j.next, resolve: () => {} });
      j.next++;
    }
    if (!this.sent.some((s) => s.job === j)) this._drain(j, true);
  }

  // Wait until buffered motion has physically finished before pausing or finishing.
  async _drain(j, finishing = false) {
    if (j.draining) return;
    j.draining = true;
    const r = await this.send('G4P0.05');
    j.draining = false;
    if (this.job !== j || r !== 'ok') return;
    if (finishing) {
      this.job = null;
      this.emit('job', { state: 'done', done: j.lines.length, total: j.lines.length });
    } else {
      await this.send('M5');
      j.state = 'toolchange';
      this._progress(j);
      this.emit('toolchange', { tool: j.change });
    }
  }

  _progress(j) {
    this.emit('job', { state: j.state, done: j.acked, total: j.lines.length, tool: j.change });
  }

  start(lines) {
    if (this.job) throw new Error('A job is already running');
    this.job = { lines, next: 0, acked: 0, state: 'running' };
    this._progress(this.job);
    this._pump();
  }

  pause() {
    if (this.job?.state !== 'running' && this.job?.state !== 'draining') return;
    this.job.before = this.job.state;
    this.job.state = 'paused';
    this.realtime('hold');
    this._progress(this.job);
  }

  resume() {
    const j = this.job;
    if (!j) return this.realtime('resume');
    if (j.state === 'paused') {
      j.state = j.before;
      this.realtime('resume');
    } else if (j.state === 'toolchange') j.state = 'running';
    else return;
    this._progress(j);
    this._pump();
  }

  // Hold first so motion decelerates and position is kept, then reset.
  async stop(delay = 400) {
    const j = this.job;
    this.job = null;
    this.realtime('hold');
    await new Promise((r) => setTimeout(r, delay));
    const rebooted = new Promise((r) => { this.onBanner = r; setTimeout(r, 1500); });
    this.realtime('reset');
    this._flush('aborted');
    await rebooted; // anything sent before the banner would be lost
    if (j) this.emit('job', { state: 'stopped', done: j.acked, total: j.lines.length });
  }

  _flush(reason) {
    for (const s of [...this.sent, ...this.queue]) s.resolve(reason);
    this.sent = [];
    this.queue = [];
  }

  jog({ x, y, z, feed = 600 }) {
    const axes = [['X', x], ['Y', y], ['Z', z]].filter(([, v]) => v).map(([a, v]) => a + v).join('');
    return axes ? this.send(`$J=G91G21${axes}F${feed}`) : Promise.resolve('ok');
  }

  zero(axes, values = {}) {
    return this.send('G10L20P1' + [...axes].map((a) => a + (values[a] ?? 0)).join(''));
  }

  async probe(line) {
    this.lastProbe = null;
    const r = await this.send(line);
    return r === 'ok' && this.lastProbe?.ok ? this.lastProbe : null;
  }

  _data(chunk) {
    this.buf += chunk.toString();
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line) this._line(line);
    }
  }

  _line(line) {
    if (line[0] === '<') return this._status(line);
    this.emit('log', { dir: 'in', text: line });
    if (line === 'ok' || line.startsWith('error:')) {
      const item = this.sent.shift();
      if (!item) return;
      item.resolve(line);
      const j = item.job;
      if (j && j === this.job) {
        if (line !== 'ok') {
          this.pause();
          const n = +line.split(':')[1];
          this.emit('problem', { text: `Line ${item.index + 1} "${item.line}" failed: ${ERRORS[n] ?? line}. Press Stop.` });
        } else j.acked = item.index + 1;
        this._progress(j);
      }
      this._pump();
    } else if (line.startsWith('ALARM:')) {
      const n = +line.split(':')[1];
      this.job = null;
      this._flush(line);
      this.emit('job', { state: 'stopped' });
      this.emit('problem', { text: `Alarm ${n}: ${ALARMS[n] ?? 'see GRBL docs'}` });
    } else if (line.startsWith('Grbl ')) {
      if (this.job) { this.job = null; this.emit('job', { state: 'stopped' }); }
      this._flush('reset');
      this.onBanner?.();
      this.onBanner = null;
    } else if (line.startsWith('[PRB:')) {
      const [pos, ok] = line.slice(5, -1).split(':');
      this.lastProbe = { pos: pos.split(',').map(Number), ok: ok === '1' };
    } else {
      const m = line.match(/^\$(\d+)=([-\d.]+)/);
      if (m) {
        this.settings[m[1]] = +m[2];
        this.emit('settings', this.settings);
      }
    }
  }

  _status(line) {
    const [state, ...fields] = line.slice(1, -1).split('|');
    const s = this.status;
    s.state = state;
    let w = null;
    for (const fld of fields) {
      const [k, v] = fld.split(':');
      const n = v.split(',').map(Number);
      if (k === 'MPos') s.mpos = n;
      else if (k === 'WPos') w = n;
      else if (k === 'WCO') s.wco = n;
      else if (k === 'Ov') s.ov = n;
      else if (k === 'FS') [s.feed, s.spindle] = n;
    }
    if (w) s.mpos = w.map((v, i) => v + s.wco[i]);
    s.wpos = s.mpos.map((v, i) => +(v - s.wco[i]).toFixed(3));
    this.emit('status', s);
  }
}
