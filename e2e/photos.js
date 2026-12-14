// Run your own photos through the app:  node e2e/photos.js a.jpg b.jpg
import path from 'node:path';
import { launch } from './launch.js';
const { app, page, errors } = await launch();
for (const file of process.argv.slice(2)) {
  const name = path.basename(file, path.extname(file));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  for (const b of await page.getByRole('button', { name: /^Remove / }).all()) await b.click();
  await page.getByTestId('add-image').setInputFiles(file);
  await page.getByTestId('relief-preview').waitFor();
  if (process.env.TC_MODELS_DIR) await page.getByText('AI depth and cut-out are on.').waitFor({ timeout: 120000 });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `shots/${name}-adjust.png` });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Turn sideways' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `shots/${name}-design.png` });
  await page.getByRole('button', { name: 'Carve', exact: true }).click();
  await page.getByRole('button', { name: 'Recommend bits and passes' }).click();
  await page.getByLabel('Finish detail level').selectOption('standard');
  await page.getByRole('button', { name: /Calculate toolpaths|Recalculate/ }).click();
  await page.locator('.toast.busy').waitFor({ state: 'detached', timeout: 180000 });
  await page.getByLabel('Colour by bit').uncheck();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/${name}-carve.png` });
  console.log(name, await page.getByTestId('summary').innerText());
}
console.log(errors);
await app.close();
