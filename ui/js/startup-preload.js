'use strict';
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('startup', {
  reveal: () => ipcRenderer.send('startup:reveal')
});
