'use strict';

const { contextBridge, ipcRenderer, clipboard } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openFile: () => ipcRenderer.invoke('file:open'),
  openPath: (filePath) => ipcRenderer.invoke('file:open-path', filePath),
  listRecent: () => ipcRenderer.invoke('recent:list'),
  addRecent: (filePath) => ipcRenderer.invoke('recent:add', filePath),
  removeRecent: (filePath) => ipcRenderer.invoke('recent:remove', filePath),
  saveFile: (payload) => ipcRenderer.invoke('file:save', payload),
  printDocument: (payload) => ipcRenderer.invoke('print:document', payload),
  setTitle: (title) => ipcRenderer.send('window:set-title', title),
  setDirty: (value) => ipcRenderer.send('window:dirty', !!value),
  saveResult: (ok) => ipcRenderer.send('window:save-result', !!ok),
  readClipboard: () => clipboard.readText(),
  writeClipboard: (text) => clipboard.writeText(String(text)),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  updateState: () => ipcRenderer.invoke('update:state'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateState: (callback) => {
    ipcRenderer.on('update:state', (_event, state) => callback(state));
  },
  onMenu: (callback) => {
    ipcRenderer.on('menu', (_event, action) => callback(action));
  }
});
