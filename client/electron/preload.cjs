const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  startCapture: () => ipcRenderer.invoke('start-capture'),
  isElectron: true,
})
