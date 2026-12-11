'use strict';

const { contextBridge, ipcRenderer, clipboard } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openFile: () => ipcRenderer.invoke('file:open'),
  saveFile: (payload) => ipcRenderer.invoke('file:save', payload),
  setTitle: (title) => ipcRenderer.send('window:set-title', title),
  setDirty: (value) => ipcRenderer.send('window:dirty', !!value),
  saveResult: (ok) => ipcRenderer.send('window:save-result', !!ok),
  readClipboard: () => clipboard.readText(),
  writeClipboard: (text) => clipboard.writeText(String(text)),
  onMenu: (callback) => {
    ipcRenderer.on('menu', (_event, action) => callback(action));
  }
});
