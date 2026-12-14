// Drives the real serial-port code through a virtual port (Linux and macOS).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { launch } from './launch.js';

const fake = spawn('python3', ['e2e/fake_port.py']);
let log = '';
const port = await new Promise((res) => fake.stdout.on('data', (d) => { log += d; const m = log.match(/PORT (\S+)/); if (m) res(m[1]); }));
const { app, page, errors } = await launch();
try {
  await page.evaluate(async (p) => {
    await window.tc.connect(p, 115200);
    await window.tc.grbl('send', 'G21 G90');
    await window.tc.grbl('realtime', 'feedUp');
    await window.tc.grbl('jog', { x: 1, feed: 500 });
  }, port);
  await page.waitForTimeout(500);
  assert.match(log, /LINE G21 G90/);
  assert.match(log, /LINE \$J=G91G21X1F500/);
  assert.match(log, /BYTE 91\b/, 'override must arrive as one byte');
  assert.deepEqual(errors, []);
  console.log('PASS serial port transport');
} finally {
  await app.close();
  fake.kill();
}
