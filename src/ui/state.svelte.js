import { MACHINES, TOOLS, machineProfile } from '../core/tools.js';

// Machine choice and measurements belong to this computer, not to one project.
const KEY = 'tc-machine';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* first run */ }
export const setup = $state({ id: MACHINES[saved.id] ? saved.id : 'tt1810', edits: saved.edits ?? {}, endstops: !!saved.endstops });
export function saveSetup() {
  try { localStorage.setItem(KEY, JSON.stringify($state.snapshot(setup))); } catch { /* not persisted */ }
}

export const blankProject = () => ({
  version: 1, name: 'Untitled', speed: 1, material: 'softwood', units: 'mm',
  stock: { w: 150, h: 95, t: 18 }, origin: 'front-left', safeZ: 5,
  components: [], operations: [], artwork: null,
});

class UI {
  tab = $state('design');
  tool = $state('select');
  busy = $state('');
  message = $state(null);
  stale = $state(false);
  modal = $state(null);
  checklist = $state.raw(null);
  backdrop = $state.raw(null); // camera picture of the material, for this session
  notes = $state([]);
  // Raw: toolpaths are large and only ever replaced, and they must be cloneable.
  result = $state.raw(null);
  sel = $state({ ids: [], count: 0, x: 0, y: 0, w: 0, h: 0, layers: [], shapes: 0, canUndo: false, canRedo: false, zoom: 1 });
}
export const ui = new UI();
export const app = $state({ project: blankProject() });

export const machine = $state({
  connected: false, port: 'simulator', baud: 115200, ports: [],
  status: { state: 'Offline', mpos: [0, 0, 0], wpos: [0, 0, 0], ov: [100, 100, 100], feed: 0, spindle: 0 },
  job: { state: 'idle', done: 0, total: 0 }, toolchange: null, log: [], settings: {},
  laser: false, zeroXY: false, zeroZ: false, level: null,
});

let onJob = () => {};
export const watchJobs = (fn) => (onJob = fn);

let editor = null;
export const getEditor = () => editor;
export const setEditor = (e) => (editor = e);

export const profileOf = () => machineProfile(setup.id, setup.edits[setup.id]);
export const toolName = (id) => TOOLS.find((t) => t.id === id)?.name ?? id;
export const notify = (text, kind = 'info') => {
  ui.message = { text, kind };
  clearTimeout(notify.t);
  if (kind !== 'error') notify.t = setTimeout(() => (ui.message = null), 5000);
};

export async function call(method, ...args) {
  try {
    const r = await window.tc.grbl(method, ...args.map((a) => $state.snapshot(a)));
    if (typeof r === 'string' && r.startsWith('error')) notify(`The controller rejected that command (${r}).`, 'error');
    return r;
  } catch (e) {
    notify(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
  }
}

export function initMachine() {
  window.tc?.ai.onStep((text) => (ui.busy = text));
  window.tc?.onGrbl((type, data) => {
    if (type === 'status') machine.status = { ...data };
    else if (type === 'log') {
      if (data.job) return;
      machine.log.push(data);
      if (machine.log.length > 200) machine.log.shift();
    } else if (type === 'job') {
      machine.job = { ...machine.job, ...data };
      onJob(data.state);
      if (data.state !== 'toolchange') machine.toolchange = null;
    } else if (type === 'toolchange') machine.toolchange = data;
    else if (type === 'problem') notify(data.text, 'error');
    else if (type === 'settings') machine.settings = { ...data };
    else if (type === 'disconnected') machine.connected = false;
  });
}

export async function refreshPorts() {
  machine.ports = (await window.tc?.ports()) ?? [];
}

export async function connect() {
  try {
    await window.tc.connect(machine.port, machine.baud);
    machine.connected = true;
    machine.zeroXY = machine.zeroZ = false;
    machine.job = { state: 'idle', done: 0, total: 0 };
    setTimeout(() => call('send', '$$'), 500);
  } catch (e) {
    notify(`Could not connect: ${e.message}`, 'error');
  }
}
export async function disconnect() {
  await window.tc.disconnect();
  machine.connected = false;
  machine.status = { ...machine.status, state: 'Offline' };
}
