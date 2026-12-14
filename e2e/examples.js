// Screenshots of every example project plus lithophane and photo V-carve.
import { launch } from './launch.js';
import { TEMPLATES } from '../src/core/templates.js';
const { app, page, errors } = await launch();
const btn = (name) => page.getByRole('button', { name, exact: true });
async function carve(name) {
  await btn('Carve').click();
  await page.getByRole('button', { name: /Calculate toolpaths|Recalculate/ }).click();
  await page.getByRole('button', { name: 'Recalculate', exact: true }).and(page.locator('.primary')).waitFor({ timeout: 180000 });
  await page.locator('.toast.busy').waitFor({ state: 'detached', timeout: 180000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/ex-${name}.png` });
  console.log(name, (await page.getByTestId('summary').innerText()).replace(/\n/g, ' '));
  await btn('Design').click();
}
for (const id of Object.keys(TEMPLATES)) {
  await page.getByLabel('Start from an example').selectOption(id);
  await carve(id);
}
await app.close();
console.log('errors', errors);
