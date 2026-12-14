// End-to-end: drives the real Electron app by clicking it, against the simulated controller.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { zipSync, strToU8 } from 'fflate';
import { launch } from './launch.js';

// A local stand-in for Dafont, so the in-app browser and installer can be tested offline.
const font = (f) => fs.readFileSync(`node_modules/@fontsource/${f}`);
const zip = (name, file) => Buffer.from(zipSync({ [name]: new Uint8Array(font(file)), 'readme.txt': strToU8('Free for personal use only') }));
fs.writeFileSync('e2e/fixtures/upload.zip', zip('My Upload.woff', 'pacifico/files/pacifico-latin-400-normal.woff'));
const site = http.createServer((req, res) => {
  if (req.url === '/dl') {
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="test_font.zip"' });
    return res.end(zip('Test Download.woff', 'playfair-display/files/playfair-display-latin-700-normal.woff'));
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<a href="/dl">Download</a>');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const { app, page, errors } = await launch({ TC_DAFONT_URL: `http://127.0.0.1:${site.address().port}/` });
let passed = 0, failed = 0;
const btn = (name, exact = true) => page.getByRole('button', { name, exact });
const tab = (name) => btn(name).first().click();
// A screenshot is only a picture for us: software rendering can fail to produce one, which is not an app fault.
const shot = (name) => page.screenshot({ path: `shots/${name}.png`, timeout: 90000 }).catch((e) => console.log('no screenshot', name, e.message.split('\n')[0]));
async function step(name, fn) {
  try { await fn(); passed++; console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message.split('\n').slice(0, 8).join('\n   ')); await shot('fail-' + passed); }
}
const layerCount = async () => +(await page.getByRole('button', { name: /^Layer 1/ }).locator('span').textContent());
const canvas = page.getByTestId('canvas');
const drag = async (a, b) => {
  const r = await canvas.boundingBox();
  await page.mouse.move(r.x + r.width * a[0], r.y + r.height * a[1]);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * b[0], r.y + r.height * b[1], { steps: 6 });
  await page.mouse.up();
};
const click = async (u, v) => { const r = await canvas.boundingBox(); await page.mouse.click(r.x + r.width * u, r.y + r.height * v); };
const clearArt = async () => { await btn('Select (V)').click(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); };
const calculate = async () => {
  await page.getByRole('button', { name: /Calculate toolpaths|Recalculate/ }).click();
  await page.locator('.toast.busy').waitFor({ state: 'detached', timeout: 90000 });
  await page.getByTestId('summary').waitFor();
};

await step('draw, boolean subtract, undo and redo', async () => {
  await btn('Rectangle (M)').click();
  await drag([0.3, 0.3], [0.6, 0.6]);
  await btn('Ellipse (L)').click();
  await drag([0.45, 0.45], [0.7, 0.7]);
  assert.equal(await layerCount(), 2);
  await page.keyboard.press('Control+a');
  await btn('Subtract').click();
  assert.equal(await layerCount(), 1);
  await btn('Undo').click();
  assert.equal(await layerCount(), 2);
  await btn('Redo').click();
  assert.equal(await layerCount(), 1);
});

await step('pen, pencil, line, polygon, group and offset', async () => {
  await clearArt();
  await btn('Pen (P)').click();
  await click(0.3, 0.3); await click(0.5, 0.3); await drag([0.5, 0.5], [0.55, 0.55]); await click(0.3, 0.3);
  await btn('Line (\\)').click(); await drag([0.6, 0.2], [0.7, 0.4]);
  await btn('Pencil (N)').click(); await drag([0.2, 0.7], [0.4, 0.8]);
  await btn('Hexagon').click(); await drag([0.65, 0.65], [0.72, 0.65]);
  assert.equal(await layerCount(), 4);
  await page.getByRole('button', { name: 'Offset path' }).click();
  assert.equal(await layerCount(), 5);
  await page.keyboard.press('Control+a');
  await btn('Group').click();
  assert.equal(await layerCount(), 1);
  await btn('Ungroup').click();
  assert.equal(await layerCount(), 5);
});

await step('upload a zipped font and install one from the Dafont window', async () => {
  await clearArt();
  await btn('Text (T)').click();
  await click(0.3, 0.5);
  await page.getByTestId('upload-font').setInputFiles('e2e/fixtures/upload.zip');
  await page.getByRole('option', { name: 'My Upload' }).waitFor();
  const [dafont] = await Promise.all([app.waitForEvent('window'), btn('Browse Dafont').click()]);
  await dafont.getByRole('link', { name: 'Download' }).click();
  await page.getByRole('option', { name: 'Test Download' }).waitFor();
  await dafont.close();
  await page.getByText("Licence notes from this font's download").click();
  await page.waitForTimeout(600);
  await shot('14-fonts');
  await page.locator('form').getByRole('button', { name: 'Add text' }).click();
  await page.waitForTimeout(400);
  assert.equal(await layerCount(), 1);
});

await step('import SVG, EPS and DXF', async () => {
  await clearArt();
  for (const [i, f] of ['badge.svg', 'shape.eps', 'part.dxf'].entries()) {
    await page.getByTestId('import-art').setInputFiles(`e2e/fixtures/${f}`);
    await page.waitForTimeout(400);
    assert.equal(await layerCount(), i + 2, f); // the SVG holds two shapes
  }
});

await step('V-carved text plus cut-out uses two bits', async () => {
  await clearArt();
  await btn('Text (T)').click();
  await click(0.22, 0.55);
  await page.getByLabel('Text', { exact: true }).fill('MAPLE');
  await page.getByLabel('Text size').fill('32');
  await page.getByRole('button', { name: 'Add text', exact: true }).last().click();
  await page.waitForTimeout(500);
  await tab('Carve');
  await btn('Recommend bits and passes').click();
  await page.getByRole('button', { name: '1. V-carve', exact: true }).waitFor();
  await page.getByLabel('Operation to add').selectOption('profile');
  await page.getByRole('button', { name: '2. Cut out / profile', exact: true }).waitFor();
  await calculate();
  assert.match(await page.getByTestId('summary').innerText(), /1\s*bit change/);
  await shot('05-vcarve');
});

await step('sphere boolean carves a bowl', async () => {
  await tab('Design');
  await clearArt();
  await page.getByLabel('Primitive shape').selectOption('sphere');
  await btn('Add shape').click();
  await page.getByLabel('Model width').fill('90');
  await page.getByLabel('Model width').press('Tab');
  await page.getByLabel('Centre height').fill('28');
  await page.getByLabel('Centre height').press('Tab');
  await tab('Carve');
  await btn('Recommend bits and passes').click();
  await calculate();
  await page.getByLabel('Show toolpaths').check();
  await page.waitForTimeout(600);
  await shot('06-bowl');
});

await step('portrait relief and inverse option', async () => {
  await tab('Design');
  await page.getByRole('button', { name: /^Remove Sphere/ }).click();
  await page.getByTestId('add-image').setInputFiles('e2e/fixtures/sample-photo.png');
  const preview = () => page.getByTestId('relief-preview').evaluate((c) => c.toDataURL());
  await page.waitForTimeout(900);
  await shot('12-adjust-image');
  const before = await preview();
  await page.getByLabel('Fine detail', { exact: true }).fill('2');
  await page.waitForTimeout(400);
  assert.notEqual(await preview(), before, 'detail slider changes the preview');
  await page.getByLabel('Inverse').check();
  await page.waitForTimeout(400);
  assert.notEqual(await preview(), before);
  await btn('Portrait').click();
  assert.ok(!(await page.getByLabel('Inverse').isChecked()));
  const drag2 = async (x0, y0, x1, y1) => {
    const b = await page.getByRole('img', { name: 'Original' }).boundingBox();
    await page.mouse.move(b.x + b.width * x0, b.y + b.height * y0);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1, { steps: 6 });
    await page.mouse.up();
  };
  let was = await preview();
  await btn('Choose subject').click();
  await drag2(0.3, 0.2, 0.7, 0.8);
  await btn('Use this subject').click();
  await page.waitForTimeout(500);
  assert.notEqual(await preview(), was, 'choosing a subject changes the carving');
  was = await preview();
  await btn('Brush').click();
  await drag2(0.35, 0.5, 0.65, 0.5);
  await page.waitForTimeout(500);
  assert.notEqual(await preview(), was, 'erasing changes the carving');
  await shot('18-subject-brush');
  await btn('Finish').click();
  await btn('Reset selection').click();
  await btn('Done').click();
  await page.getByLabel('Image width').fill('60');
  await page.getByLabel('Image width').press('Tab');
  await tab('Carve');
  await btn('Recommend bits and passes').click();
  await page.getByLabel('Finish detail level').selectOption('draft');
  await calculate();
  await page.getByLabel('Colour by bit').uncheck();
  await page.waitForTimeout(800);
  await shot('13-new-carving');
});

await step('machine size and cutting speed are adjustable', async () => {
  const first = () => page.getByTestId('op-speed').first().innerText();
  const before = await first();
  await page.getByLabel('Cutting speed').fill('0.5');
  assert.notEqual(await first(), before);
  await tab('Design');
  await btn('Customize machine size and speeds').click();
  await page.getByLabel('Width, left to right (mm)').fill('195');
  await page.getByLabel('Width, left to right (mm)').press('Tab');
  await shot('15-machine-setup');
  await btn('Done').click();
  await btn('Customize machine size and speeds').click();
  assert.equal(await page.getByLabel('Width, left to right (mm)').inputValue(), '195');
  await btn('Done').click();
  await btn('Turn sideways').click();
  await btn('Stand upright').click();
  await tab('Carve');
  await calculate();
});

await step('heightmap height, crop and carving styles', async () => {
  await tab('Design');
  await page.getByTestId('add-heightmap').setInputFiles('e2e/fixtures/terrain.png');
  const preview = () => page.getByTestId('relief-preview').evaluate((c) => c.toDataURL());
  await page.waitForTimeout(900);
  const before = await preview();
  await page.getByLabel('Carve height').fill('8');
  await page.getByLabel('Steepness').fill('2');
  await page.waitForTimeout(400);
  assert.notEqual(await preview(), before);
  await btn('Crop').click();
  const b = await page.getByRole('img', { name: 'Original' }).boundingBox();
  await page.mouse.move(b.x + b.width * 0.25, b.y + b.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.75, b.y + b.height * 0.6, { steps: 5 });
  await page.mouse.up();
  await shot('17-crop');
  await btn('Apply crop').click();
  await btn('Undo crop').waitFor();
  await btn('Undo crop').click();
  await shot('16-heightmap-adjust');
  await btn('Done').click();
  await page.getByRole('button', { name: /^Remove terrain/ }).click();
  await page.getByLabel('Carving style').selectOption('carved');
  await page.getByLabel('Carving style').selectOption('recess');
  await page.getByLabel('Background shape').selectOption('circle');
  await btn('Centre on stock').click();
  await tab('Carve');
  await calculate();
});

await step('photo editor: tools, layers, adjustments and Photoshop keys', async () => {
  await tab('Design');
  await btn('Paint heightmap').click();
  const area = page.getByTestId('photo-area');
  await area.waitFor();
  await page.waitForTimeout(800);
  const pixels = () => page.getByTestId('photo-canvas').evaluate((c) => c.toDataURL());
  const changed = async (what, fn) => { const was = await pixels(); await fn(); await page.waitForTimeout(350); assert.notEqual(await pixels(), was, what); };
  const b = await page.getByTestId('photo-canvas').boundingBox();
  const at = (u, v) => [b.x + b.width * u, b.y + b.height * v];
  const pull = async (p, q) => { await page.mouse.move(...at(...p)); await page.mouse.down(); await page.mouse.move(...at(...q), { steps: 6 }); await page.mouse.up(); };
  await changed('gradient', async () => { await page.keyboard.press('g'); await pull([0, 0.5], [1, 0.5]); });
  await changed('brush', async () => { await page.keyboard.press('b'); for (let i = 0; i < 6; i++) await page.keyboard.press(']'); await pull([0.2, 0.3], [0.8, 0.3]); });
  await changed('burn', async () => { await page.keyboard.press('Shift+O'); await pull([0.3, 0.3], [0.7, 0.3]); });
  await page.keyboard.press('Shift+M'); await pull([0.3, 0.45], [0.7, 0.9]);
  await changed('fill selection', () => page.keyboard.press('Alt+Backspace'));
  await page.keyboard.press('Control+d');
  await changed('undo', () => page.keyboard.press('Control+z'));
  await changed('redo', () => page.keyboard.press('Control+Shift+Z'));
  await changed('text layer', async () => { await page.keyboard.press('t'); await page.getByLabel('Layer text').fill('HOME'); await page.getByLabel('Text pixels').fill('150'); await page.keyboard.press('Tab'); await page.mouse.click(...at(0.2, 0.22)); });
  await page.getByRole('button', { name: 'Show or hide HOME' }).waitFor();
  await changed('invert', () => page.keyboard.press('Control+i'));
  await changed('gaussian blur', async () => { await page.keyboard.press('Control+e'); await page.getByLabel('Adjustments').selectOption('blur'); await page.getByRole('button', { name: 'OK' }).click(); });
  await shot('19-photo-editor');
  await page.keyboard.press('Control+l');
  await shot('20-levels');
  await page.keyboard.press('Escape');
  await btn('Save to carving').click();
  await page.getByRole('button', { name: /^Remove My heightmap/ }).click();
});

await step('Illustrator keys and the shortcut list', async () => {
  await clearArt();
  await page.keyboard.press('m'); await drag([0.3, 0.3], [0.4, 0.4]);
  await page.keyboard.press('Control+c'); await page.keyboard.press('Control+f');
  assert.equal(await layerCount(), 2);
  await page.keyboard.press('Control+x');
  assert.equal(await layerCount(), 1);
  await page.keyboard.press('F1');
  await shot('21-shortcuts');
  await page.keyboard.press('Escape');
});

await step('example projects, repeat, and tiled export', async () => {
  await tab('Design');
  await page.getByLabel('Start from an example').selectOption('coaster');
  await tab('Carve');
  await calculate();
  await shot('22-coaster');
  await tab('Design');
  await page.getByLabel('Start from an example').selectOption('board');
  await page.getByLabel('Stock width').fill('300');
  await page.getByLabel('Stock width').press('Tab');
  await page.evaluate(() => document.activeElement?.blur());
  await btn('Select (V)').click();
  await page.keyboard.press('Control+a');
  await page.getByLabel('Selection w').fill('270');
  await page.getByLabel('Selection w').press('Tab');
  await tab('Carve');
  await calculate();
  await btn('Export G-code').click();
  await page.waitForTimeout(900);
  assert.ok(fs.existsSync('e2e/out/Cutting board juice groove-tile2-1.nc'));
  await tab('Design');
  await clearArt();
  await btn('Rectangle (M)').click(); await drag([0.2, 0.4], [0.25, 0.5]);
  await btn('Repeat').click();
  assert.equal(await layerCount(), 6);
  // back to a plain project for the steps that follow
  await btn('New project').click();
  await page.getByTestId('add-image').setInputFiles('e2e/fixtures/sample-photo.png');
  await btn('Done').click();
  await tab('Carve');
  await btn('Recommend bits and passes').click();
  await page.getByLabel('Finish detail level').selectOption('draft');
  await calculate();
  await tab('Design');
});

await step('laser tab: layers, presets, test grid and saved G-code', async () => {
  await tab('Design');
  await clearArt();
  await btn('Rectangle (M)').click(); await drag([0.3, 0.3], [0.6, 0.6]);
  await tab('Laser');
  await btn('Add fill').click();
  await btn('Add line').click();
  await btn('Add photo').click();
  await page.getByLabel('Material preset').selectOption('Wood outline');
  await page.waitForTimeout(1500);
  await shot('23-laser');
  assert.match(await page.getByTestId('laser-summary').innerText(), /estimated/);
  await btn('Save laser G-code').click();
  await page.waitForTimeout(800);
  const file = fs.readdirSync('e2e/out').find((n) => n.endsWith('-laser.nc'));
  const code = fs.readFileSync('e2e/out/' + file, 'utf8');
  assert.match(code, /M4 S0/);
  assert.doesNotMatch(code, /Z/);
  await page.getByLabel('Material test grid').check();
  await page.waitForTimeout(800);
  await shot('24-laser-test-grid');
  await page.getByLabel('Material test grid').uncheck();
  await tab('Design');
});

await step('export G-code and save project', async () => {
  await tab('Carve');
  await calculate();
  await btn('Export G-code').click();
  await page.waitForTimeout(600);
  const g = fs.readFileSync('e2e/out/Untitled.nc', 'utf8');
  assert.match(g, /G21 G90/);
  assert.equal((g.match(/^M6 /gm) ?? []).length, 1);
  await btn('Save project').click();
  await page.waitForTimeout(600);
  assert.ok(JSON.parse(fs.readFileSync('e2e/out/Untitled.tcarve', 'utf8')).components.length === 1);
});

await step('reopen the saved project', async () => {
  await tab('Design');
  await page.getByRole('button', { name: /^Remove sample-photo/ }).click();
  await page.getByTestId('open-project').setInputFiles('e2e/out/Untitled.tcarve');
  await page.getByRole('button', { name: /^Remove sample-photo/ }).waitFor();
  await tab('Carve');
  await calculate();
});

await step('connect, jog and zero with the homing guide', async () => {
  await tab('Machine');
  await btn('Connect').click();
  await page.locator('.chip', { hasText: 'Idle' }).waitFor();
  await btn('10').click();
  await btn('Jog X+').click(); await btn('Jog Y+').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=dro-X]').textContent === '10.00');
  await btn('Homing guide').click();
  await shot('07-homing-axes');
  await btn('Next').click(); await btn('Next').click();
  await btn('Set X0 Y0').click();
  await page.getByText('X0 Y0 set').waitFor();
  await shot('08-homing-xy');
  await btn('Next').click();
  await btn('Set Z0').click();
  await page.getByText('Z0 set').waitFor();
  await shot('09-homing-z');
  await btn('Done').or(btn('Close')).first().click();
  await page.waitForFunction(() => document.querySelector('[data-testid=dro-X]').textContent === '0.00');
});

await step('carve: pause, resume, stop at bit change, continue', async () => {
  await btn('Start carving').click();
  const list = page.getByRole('dialog', { name: 'Before carving starts' });
  assert.ok(await list.getByRole('button', { name: 'Start' }).isDisabled(), 'every item must be ticked');
  for (const box of await list.getByRole('checkbox').all()) await box.check();
  await list.getByRole('button', { name: 'Start' }).click();
  await page.waitForTimeout(500);
  await btn('Pause').click();
  await page.getByTestId('job-state').filter({ hasText: 'paused' }).waitFor();
  await btn('Resume').first().click();
  await shot('10-running');
  await page.getByRole('dialog', { name: 'Change the bit' }).waitFor({ timeout: 240000 });
  await page.waitForTimeout(800);
  await shot('11-bit-change');
  assert.ok(await btn('Continue carving').isDisabled(), 'must zero Z first');
  await page.getByRole('button', { name: /Move over the uncut spot/ }).click();
  await btn('Paper drags on stock: set Z').click();
  await btn('Continue carving').click();
  await page.getByTestId('job-state').filter({ hasText: 'running' }).waitFor();
  await btn('Stop').click();
  await page.getByTestId('job-state').filter({ hasText: 'stopped' }).waitFor();
});

await step('console command and outline trace', async () => {
  await page.getByLabel('Command').fill('$$');
  await btn('Send').click();
  await page.getByTestId('console').getByText('$130=300').first().waitFor();
  await btn('Trace outline').click();
  await page.getByTestId('job-state').filter({ hasText: 'done' }).waitFor({ timeout: 30000 });
});

await step('tab order, and the menu button runs an item', async () => {
  assert.deepEqual(await page.locator('header nav button').allTextContents(), ['Design', 'Carve', 'Laser', 'Machine']);
  await app.evaluate(({ ipcMain }) => ipcMain.once('menu:built', (menu) => setTimeout(() => {
    menu.items.find((i) => i.label === 'Help').submenu.items[0].click();
    menu.closePopup();
  }, 500)));
  await btn('Menu').click();
  await page.getByRole('dialog', { name: /shortcuts/i }).waitFor();
  await page.keyboard.press('Escape');
});

await step('job log records the carve, costs it and tracks the bit', async () => {
  await page.getByRole('button', { name: 'Job log and bit wear' }).click();
  const box = page.getByRole('dialog', { name: 'Job log and bit wear' });
  await box.getByText(/carve · /).first().waitFor();
  const material = box.getByLabel(/^Material cost for/).first();
  await material.fill('4'); await material.press('Enter'); await material.blur();
  assert.ok(Number((await box.getByTestId('job-cost').first().innerText()).slice(1)) >= 4);
  await shot('25-job-log');
  await box.getByRole('button', { name: 'Close' }).click();
});

await step('laser: save a material, kerf, rotary and carve offset', async () => {
  await tab('Laser');
  await btn('Add line').click();
  const last = page.getByLabel(/^Material name for layer/).last();
  await last.fill('Test birch');
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await page.getByLabel('Material preset').selectOption('own:Test birch');
  const code = async () => {
    await btn('Save laser G-code').click();
    await page.waitForTimeout(800);
    const file = fs.readdirSync('e2e/out').find((n) => n.endsWith('-laser.nc'));
    return fs.readFileSync('e2e/out/' + file, 'utf8');
  };
  const flat = await code();
  await page.getByLabel('Rotary', { exact: true }).check();
  assert.notEqual(await code(), flat, 'the rotary stretches Y');
  await page.getByLabel('Rotary', { exact: true }).uncheck();
  await page.getByLabel('Laser after carving').check();
  await shot('26-laser-extras');
  await page.getByLabel('Laser after carving').uncheck();
});

await step('camera: a photo and four corners go under the design', async () => {
  await tab('Design');
  await btn('Line up with a camera').click();
  await page.getByTestId('camera-photo').setInputFiles('e2e/fixtures/sample-photo.png');
  const shotBox = await page.getByTestId('camera-shot').boundingBox();
  for (const [u, v] of [[0.1, 0.9], [0.9, 0.9], [0.8, 0.1], [0.2, 0.1]]) await page.mouse.click(shotBox.x + shotBox.width * u, shotBox.y + shotBox.height * v);
  await shot('27-camera');
  await btn('Use picture').click();
  await page.getByRole('dialog', { name: 'Camera alignment' }).waitFor({ state: 'detached' });
  await page.waitForTimeout(800);
  await shot('28-camera-under-design');
});

await step('no errors in the app', async () => assert.deepEqual(errors, []));
console.log(`\n${passed} passed, ${failed} failed`);
await app.close();
site.close();
process.exit(failed ? 1 : 0);
