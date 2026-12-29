'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const IN_CHANNELS = new Set([
  'win:visible', 'win:snapshot', 'win:prompt', 'lcu:status', 'lcu:phase', 'app:navigate', 'app:phase',
  'ongoing:update', 'ongoing:pending', 'ongoing:timeout', 'ongoing:clear',
  'champselect:update', 'postgame:done', 'postgame:failed', 'reminder:shown',
  'encounters:changed', 'watched:changed', 'report:progress', 'ddragon:updated',
  'popup:data', 'win:maximized',
]);

const SEND_CHANNELS = new Set([
  'win:sleep', 'win:tray', 'win:ready', 'win:minimize', 'win:toggleMax', 'win:close', 'win:exit',
  'popup:ready', 'popup:close', 'popup:minimize', 'mock:trigger',
]);

contextBridge.exposeInMainWorld('rift', {
  invoke(channel, payload) {
    return ipcRenderer.invoke(channel, payload);
  },
  on(channel, cb) {
    if (!IN_CHANNELS.has(channel)) return () => {};
    const listener = (_event, data) => { try { cb(data); } catch (e) { console.error(e); } };
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  send(channel, payload) {
    if (SEND_CHANNELS.has(channel)) ipcRenderer.send(channel, payload);
  },
  assetUrl(kind, key) {
    return `rift://asset/${encodeURIComponent(kind)}/${encodeURIComponent(key)}`;
  },
});
