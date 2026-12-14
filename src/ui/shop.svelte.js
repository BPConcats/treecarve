// Workshop memory for this computer: saved materials, job log, rates, bit wear, camera corners.
import { ui, notify, watchJobs } from './state.svelte.js';
import { bitHours } from '../core/shop.js';

const KEY = 'tc-shop';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* first run */ }
export const shop = $state({
  materials: saved.materials ?? [], jobs: saved.jobs ?? [], replaced: saved.replaced ?? {},
  rates: saved.rates ?? { carve: 10, laser: 8 }, bitLife: saved.bitLife ?? 10, corners: saved.corners ?? null,
});
export function keep() {
  try { localStorage.setItem(KEY, JSON.stringify($state.snapshot(shop))); } catch { notify('This computer would not save that.', 'error'); }
}

// Resolves true once every box is ticked and Start is pressed.
export const ask = (title, items) => new Promise((done) => { ui.checklist = { title, items, done }; });

let running = null;
export function beginJob(job) {
  running = { ...job, id: crypto.randomUUID(), start: Date.now(), idle: 0, since: null, material: 0 };
}
export const dropJob = () => (running = null);
watchJobs(jobState);
function jobState(state) {
  if (!running) return;
  const now = Date.now(), waiting = state === 'paused' || state === 'toolchange';
  if (waiting) running.since ??= now;
  else if (running.since) { running.idle += now - running.since; running.since = null; }
  if (!['done', 'stopped', 'error'].includes(state)) return;
  const { since, idle, ...job } = running;
  running = null;
  shop.jobs.unshift({ ...job, result: state, seconds: Math.max(0, (now - job.start - idle) / 1000) });
  shop.jobs.length = Math.min(shop.jobs.length, 500);
  keep();
  const worn = Object.entries(bitHours(shop.jobs, shop.replaced)).filter(([name, h]) => job.tools?.[name] && h >= shop.bitLife);
  if (worn.length) notify(`Check or replace: ${worn.map((w) => w[0]).join(', ')} (over ${shop.bitLife} hours of cutting)`);
}
