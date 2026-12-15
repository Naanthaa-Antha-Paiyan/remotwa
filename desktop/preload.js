const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('remotwaDesktop', {
  status: (state, text) => ipcRenderer.send('status', { state, text }),
  youtube: { get: () => ipcRenderer.invoke('youtube:get'), save: (v) => ipcRenderer.invoke('youtube:save', v), refresh: () => ipcRenderer.invoke('youtube:refresh') },
});
