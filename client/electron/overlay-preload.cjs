const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('overlayAPI', {
  sendSelection: (bounds) => ipcRenderer.send('overlay-selection', bounds),
  cancel: () => ipcRenderer.send('overlay-cancel'),
})
