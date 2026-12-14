// Screenshots of a 3D model, a boolean bowl, a heightmap and (optionally) your own photo.
//   TC_MODELS_DIR=... node e2e/demo.js [photo.jpg]
import { launch } from './launch.js';
const { app, page, errors } = await launch();
const btn = (name) => page.getByRole('button', { name, exact: true });
const clear = async () => { for (const b of await page.getByRole('button', { name: /^Remove / }).all()) await b.click(); };
const idle = () => page.locator('.toast.busy').waitFor({ state: 'detached', timeout: 180000 });
async function carve(name) {
  await btn('Carve').click();
  await btn('Recommend bits and passes').click();
  await page.getByRole('button', { name: /Calculate toolpaths|Recalculate/ }).click();
  // The button only reads "Recalculate" once the new result is in.
  await page.getByRole('button', { name: 'Recalculate', exact: true }).and(page.locator('.primary')).waitFor({ timeout: 180000 });
  await idle();
  await page.getByLabel('Colour by bit').uncheck();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/${name}.png` });
  console.log(name, (await page.getByTestId('summary').innerText()).replace(/\n/g, ' '));
  await btn('Design').click();
}
const field = async (label, v) => { await page.getByLabel(label).fill(v); await page.getByLabel(label).press('Tab'); };

await page.getByTestId('add-model').setInputFiles('e2e/fixtures/flower.stl');
await field('Model width', '70');
await field('Relief height', '6');
await page.getByLabel('Background shape').selectOption('square');
await btn('Centre on stock').click();
await page.screenshot({ path: 'shots/model-design.png' });
await carve('model-raised');
await page.getByLabel('Carving style').selectOption('carved');
await carve('model-carved');
await clear();

await page.getByLabel('Primitive shape').selectOption('sphere');
await btn('Add shape').click();
await field('Model width', '70');
await field('Centre height', '22');
await carve('model-bowl');
await clear();

await page.getByTestId('add-heightmap').setInputFiles('e2e/fixtures/terrain.png');
await page.getByLabel('Carve height').fill('7');
await page.waitForTimeout(800);
await page.screenshot({ path: 'shots/heightmap-adjust.png' });
await btn('Done').click();
await carve('heightmap-carve');

if (process.argv[2]) {
  await clear();
  await page.getByTestId('add-image').setInputFiles(process.argv[2]);
  await page.getByText('AI depth and cut-out are on.').waitFor({ timeout: 120000 });
  await btn('Crop').click();
  const b = await page.getByRole('img', { name: 'Original' }).boundingBox();
  // Head and shoulders.
  await page.mouse.move(b.x + b.width * 0.08, b.y + b.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.92, b.y + b.height * 0.9, { steps: 5 });
  await page.mouse.up();
  await page.screenshot({ path: 'shots/photo-crop.png' });
  await btn('Apply crop').click();
  await page.waitForTimeout(500);
  await page.getByText('AI depth and cut-out are on.').waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
  await btn('Choose subject').click();
  const s = await page.getByRole('img', { name: 'Original' }).boundingBox();
  await page.mouse.move(s.x + s.width * 0.01, s.y + s.height * 0.02);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width * 0.99, s.y + s.height * 0.99, { steps: 5 });
  await page.mouse.up();
  await page.screenshot({ path: 'shots/photo-subject.png' });
  await btn('Use this subject').click();
  await page.waitForTimeout(500);
  await idle();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/photo-adjust.png' });
  await btn('Done').click();
  await carve('photo-square');
  await page.getByLabel('Carving style').selectOption('carved');
  await carve('photo-carved');
}
// A layered edit, so the editor screenshot shows what it does.
await clear();
await page.getByTestId('add-heightmap').setInputFiles('e2e/fixtures/terrain.png');
await btn('Done').click();
await btn('Sculpt').click();
await page.getByTestId('photo-area').waitFor();
await page.waitForTimeout(800);
const c = await page.getByTestId('photo-canvas').boundingBox();
await page.keyboard.press('t');
await page.getByLabel('Layer text').fill('HOME');
await page.getByLabel('Text pixels').fill('90');
await page.keyboard.press('Tab');
await page.mouse.click(c.x + c.width * 0.18, c.y + c.height * 0.55);
await page.keyboard.press('Shift+M');
await page.mouse.move(c.x + c.width * 0.6, c.y + c.height * 0.1);
await page.mouse.down();
await page.mouse.move(c.x + c.width * 0.9, c.y + c.height * 0.4, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(500);
await page.screenshot({ path: 'shots/photo-editor.png' });
await btn('Cancel').click();
await btn('Customize machine size and speeds').click();
await page.screenshot({ path: 'shots/machine-setup.png' });
console.log(errors);
await app.close();
