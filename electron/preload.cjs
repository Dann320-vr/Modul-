const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cabdeckDesktop', {
  isDesktop: true,
  getRemoteInfo: () => ipcRenderer.invoke('cabdeck:get-remote-info'),
  regeneratePin: () => ipcRenderer.invoke('cabdeck:regenerate-pin'),
});
