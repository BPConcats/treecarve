import { _electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

export async function launch(extra = {}) {
  fs.mkdirSync('shots', { recursive: true });
  fs.rmSync('e2e/out', { recursive: true, force: true });
  fs.mkdirSync('e2e/out', { recursive: true });
  const app = await _electron.launch({
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, ...extra, TC_USER_DATA: path.resolve('e2e/out/userdata'), TC_SAVE_DIR: path.resolve('e2e/out'), TC_SIM_SPEED: '3000' },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  await page.getByTestId('canvas').waitFor();
  await page.waitForTimeout(500);
  return { app, page, errors };
}
