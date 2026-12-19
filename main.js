'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const xlsx = require('./xlsx');

app.setName('Yavqo Spreadsheet');

let win = null;
let isDirty = false;
let autoUpdater = null;
let updateState = { status: 'idle' };

try {
  ({ autoUpdater } = require('electron-updater'));
} catch (error) {
  autoUpdater = null;
}

function recentStorePath() {
  return path.join(app.getPath('userData'), 'recent-files.json');
}

async function readRecent() {
  try {
    const text = await fs.readFile(recentStorePath(), 'utf8');
    const list = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    return list.filter((item) => item && typeof item.path === 'string' && item.path);
  } catch (error) {
    return [];
  }
}

async function writeRecent(list) {
  try {
    await fs.writeFile(recentStorePath(), JSON.stringify(list.slice(0, 12), null, 2), 'utf8');
  } catch (error) {
    // A read-only folder must not stop the app.
  }
}

async function addRecent(filePath) {
  const list = await readRecent();
  const next = [{ path: filePath, name: path.basename(filePath), openedAt: Date.now() }]
    .concat(list.filter((item) => item.path !== filePath));
  await writeRecent(next);
  return next;
}
let closeApproved = false;
let savingBeforeClose = false;
let quitting = false;

function sendMenu(action) {
  if (win && !win.isDestroyed()) win.webContents.send('menu', action);
}

// Returns true when the close may go on. It asks first when the file has unsaved changes.
function askToSave() {
  if (closeApproved || !isDirty) return true;

  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    title: 'Save changes?',
    message: 'Save the changes before you close?',
    detail: 'If you do not save, your changes are lost.',
    buttons: ['Save', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  });

  if (choice === 2) {
    quitting = false;
    return false;
  }
  if (choice === 1) {
    closeApproved = true;
    isDirty = false;
    return true;
  }

  savingBeforeClose = true;
  if (win && !win.isDestroyed()) win.webContents.send('menu', 'save');
  return false;
}

function sendUpdateState(state) {
  updateState = state;
  if (win && !win.isDestroyed()) win.webContents.send('update:state', state);
}

function setupUpdater() {
  if (!autoUpdater || !app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => sendUpdateState({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    sendUpdateState({ status: 'available', version: info && info.version });
  });
  autoUpdater.on('update-not-available', () => {
    sendUpdateState({ status: 'none' });
  });
  autoUpdater.on('download-progress', (progress) => {
    sendUpdateState({ status: 'downloading', percent: Math.round(Number(progress && progress.percent) || 0) });
  });
  autoUpdater.on('update-downloaded', (info) => {
    sendUpdateState({ status: 'ready', version: info && info.version });
    // Restart by itself only when no work can be lost.
    if (!isDirty && !savingBeforeClose) {
      closeApproved = true;
      setTimeout(() => {
        if (!win || win.isDestroyed()) return;
        autoUpdater.quitAndInstall();
      }, 2500);
    }
  });
  autoUpdater.on('error', (error) => {
    sendUpdateState({ status: 'error', message: String((error && error.message) || error) });
  });
}

function createWindow() {
  isDirty = false;
  closeApproved = false;
  savingBeforeClose = false;

  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 820,
    minHeight: 520,
    title: 'Yavqo Spreadsheet',
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.on('close', (event) => {
    if (!askToSave()) {
      event.preventDefault();
      return;
    }
    if (quitting) setImmediate(() => app.quit());
  });
}

function buildMenu() {
  const template = [];
  if (process.platform === 'darwin') template.push({ role: 'appMenu' });

  template.push({
    label: 'File',
    submenu: [
      { label: 'New Spreadsheet', accelerator: 'CmdOrCtrl+N', click: () => sendMenu('new') },
      { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => sendMenu('open') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendMenu('save') },
      { label: 'Save As…', accelerator: 'Shift+CmdOrCtrl+S', click: () => sendMenu('saveAs') },
      { type: 'separator' },
      { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => sendMenu('print') },
      { label: 'Export as PDF…', click: () => sendMenu('print-pdf') },
      { type: 'separator' },
      { label: 'Check for Updates…', click: () => sendMenu('check-updates') },
      { type: 'separator' },
      { role: process.platform === 'darwin' ? 'close' : 'quit' }
    ]
  });

  template.push({ role: 'windowMenu' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('file:open', async () => {
  try {
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [
        { name: 'Spreadsheet files', extensions: ['xlsx', 'csv', 'json', 'txt'] },
        { name: 'Excel Workbook', extensions: ['xlsx'] },
        { name: 'All files', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const target = result.filePaths[0];
    if (/\.xlsx$/i.test(target)) {
      const model = await xlsx.readWorkbook(target);
      return { filePath: target, content: JSON.stringify(model), format: 'xlsx' };
    }
    const content = await fs.readFile(target, 'utf8');
    return { filePath: target, content };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  }
});

ipcMain.handle('file:save', async (_event, payload) => {
  try {
    const data = payload || {};
    let target = typeof data.filePath === 'string' && data.filePath ? data.filePath : null;

    if (!target) {
      const result = await dialog.showSaveDialog(win, {
        defaultPath: data.suggestedName || 'Untitled.xlsx',
        filters: [
          { name: 'Excel Workbook', extensions: ['xlsx'] },
          { name: 'CSV (comma delimited)', extensions: ['csv'] },
          { name: 'Yavqo Spreadsheet (keeps formulas and charts)', extensions: ['json'] }
        ]
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      target = result.filePath;
    }

    if (!path.extname(target)) target += '.xlsx';
    const extension = path.extname(target).toLowerCase();

    if (extension === '.xlsx') {
      if (!xlsx.available()) return { error: 'The Excel library is not installed' };
      await xlsx.writeWorkbook(target, data.model || {});
      return { filePath: target };
    }

    const content = extension === '.json' ? String(data.json || '') : String(data.csv || '');
    await fs.writeFile(target, content, 'utf8');
    return { filePath: target };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  }
});

ipcMain.handle('print:document', async (_event, payload) => {
  const data = payload || {};
  const html = String(data.html || '');
  if (!html) return { error: 'There is nothing to print' };
  const mode = data.mode === 'printer' ? 'printer' : 'pdf';

  let folder = null;
  let printWin = null;
  let target = null;

  try {
    if (mode === 'pdf') {
      const result = await dialog.showSaveDialog(win, {
        defaultPath: data.suggestedName || 'Spreadsheet.pdf',
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      target = result.filePath;
      if (!path.extname(target)) target += '.pdf';
    }

    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yavqo-print-'));
    const file = path.join(folder, 'print.html');
    await fs.writeFile(file, html, 'utf8');

    printWin = new BrowserWindow({
      show: mode === 'printer',
      width: 1000,
      height: 700,
      title: 'Print',
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    if (mode === 'printer') printWin.center();
    await printWin.loadFile(file);

    if (mode === 'pdf') {
      const pdf = await printWin.webContents.printToPDF({
        printBackground: true,
        landscape: data.orientation !== 'portrait',
        pageSize: 'A4',
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 }
      });
      await fs.writeFile(target, pdf);
      return { filePath: target };
    }

    return await new Promise((resolve) => {
      printWin.webContents.print({
        silent: false,
        printBackground: true,
        landscape: data.orientation !== 'portrait'
      }, (success, reason) => {
        resolve({ printed: !!success, canceled: !success, reason: reason || null });
      });
    });
  } catch (error) {
    return { error: String((error && error.message) || error) };
  } finally {
    if (printWin && !printWin.isDestroyed()) printWin.destroy();
    if (folder) fs.rm(folder, { recursive: true, force: true }).catch(() => {});
  }
});

ipcMain.handle('recent:list', async () => {
  const list = await readRecent();
  const stored = [];
  const result = [];
  for (const item of list) {
    try {
      const stat = await fs.stat(item.path);
      stored.push(item);
      result.push({
        path: item.path,
        name: item.name || path.basename(item.path),
        folder: path.basename(path.dirname(item.path)),
        modified: stat.mtimeMs
      });
    } catch (error) {
      // Drop files that were moved or deleted.
    }
  }
  if (stored.length !== list.length) await writeRecent(stored);
  return result;
});

ipcMain.handle('recent:add', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath) return readRecent();
  return addRecent(filePath);
});

ipcMain.handle('recent:remove', async (_event, filePath) => {
  const list = await readRecent();
  const next = list.filter((item) => item.path !== filePath);
  await writeRecent(next);
  return next;
});

ipcMain.handle('file:open-path', async (_event, filePath) => {
  try {
    if (typeof filePath !== 'string' || !filePath) return { canceled: true };
    if (/\.xlsx$/i.test(filePath)) {
      const model = await xlsx.readWorkbook(filePath);
      return { filePath, content: JSON.stringify(model), format: 'xlsx' };
    }
    const content = await fs.readFile(filePath, 'utf8');
    return { filePath, content };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  }
});

ipcMain.handle('update:check', async () => {
  if (!autoUpdater || !app.isPackaged) return { status: 'dev' };
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    return { status: 'error', message: String((error && error.message) || error) };
  }
  return updateState;
});

ipcMain.handle('update:state', () => (autoUpdater && app.isPackaged ? updateState : { status: 'dev' }));

ipcMain.handle('update:install', () => {
  if (!autoUpdater || !app.isPackaged) return false;
  closeApproved = true;
  isDirty = false;
  setImmediate(() => autoUpdater.quitAndInstall());
  return true;
});

ipcMain.on('window:set-title', (_event, title) => {
  if (win && !win.isDestroyed() && typeof title === 'string') win.setTitle(title.slice(0, 200));
});

ipcMain.on('window:dirty', (_event, value) => {
  isDirty = !!value;
});

ipcMain.on('window:save-result', (_event, ok) => {
  if (!savingBeforeClose) return;
  savingBeforeClose = false;
  if (!ok) return;
  closeApproved = true;
  isDirty = false;
  if (win && !win.isDestroyed()) win.close();
  if (quitting) app.quit();
});

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  setupUpdater();
  if (autoUpdater && app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 5000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
