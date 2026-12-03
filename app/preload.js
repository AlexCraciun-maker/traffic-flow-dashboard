// Bridge between the dashboard page and the app. The page gets its data as window.TF
// (same shape as the Claude version) plus a small window.appApi for the "Data & updates" panel.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('TF', ipcRenderer.sendSync('get-data'));
contextBridge.exposeInMainWorld('appApi', {
  info: () => ipcRenderer.invoke('get-info'),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  rescan: () => ipcRenderer.invoke('rescan'),
  setDates: (file, from, to) => ipcRenderer.invoke('set-dates', file, from, to),
  removePeriod: id => ipcRenderer.invoke('remove-period', id),
  setGithub: (repo, branch) => ipcRenderer.invoke('set-github', repo, branch),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  openUrl: url => ipcRenderer.invoke('open-url', url),
  resetUi: () => ipcRenderer.invoke('reset-ui'),
  onDataChanged: fn => ipcRenderer.on('data-changed', () => fn()),
  onUpdate: fn => ipcRenderer.on('update-status', (e, r) => fn(r)),
});
