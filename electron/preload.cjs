const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tc', {
  ports: () => ipcRenderer.invoke('ports'),
  connect: (path, baud) => ipcRenderer.invoke('connect', path, baud),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  grbl: (method, ...args) => ipcRenderer.invoke('grbl', method, args),
  onGrbl: (fn) => ipcRenderer.on('grbl', (_e, type, data) => fn(type, data)),
  save: (name, text) => ipcRenderer.invoke('save', name, text),
  menu: (groups, x, y) => ipcRenderer.invoke('menu:popup', groups, x, y),
  craft: {
    send: (id) => ipcRenderer.invoke('craft:send', id),
    menu: (id, label) => ipcRenderer.invoke('craft:menu', id, label),
    open: (id, file) => ipcRenderer.invoke('craft:open', id, file),
    show: (id, bounds) => ipcRenderer.invoke('craft:show', id, bounds),
    onFile: (fn) => ipcRenderer.on('craft:file', (_e, data) => fn(data)),
  },
  ai: {
    ready: () => ipcRenderer.invoke('ai:ready'),
    download: () => ipcRenderer.invoke('ai:download'),
    analyze: (image) => ipcRenderer.invoke('ai:analyze', image),
    onStep: (fn) => ipcRenderer.on('ai-step', (_e, text) => fn(text)),
  },
  fonts: {
    list: () => ipcRenderer.invoke('fonts:list'),
    read: (file) => ipcRenderer.invoke('fonts:read', file),
    add: (name, bytes) => ipcRenderer.invoke('fonts:add', name, bytes),
    remove: (file) => ipcRenderer.invoke('fonts:remove', file),
    dafont: () => ipcRenderer.invoke('fonts:dafont'),
    onChange: (fn) => {
      const listener = (_e, data) => fn(data);
      ipcRenderer.on('fonts', listener);
      return () => ipcRenderer.removeListener('fonts', listener);
    },
  },
});
