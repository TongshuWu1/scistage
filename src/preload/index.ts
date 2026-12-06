import { contextBridge, ipcRenderer } from 'electron'

/** The only capabilities the page gets. No Node, no file paths. */
const api = {
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: (deckJson: string) => ipcRenderer.invoke('project:save', deckJson),
  saveProjectAs: (deckJson: string) => ipcRenderer.invoke('project:saveAs', deckJson),
  newProject: () => ipcRenderer.invoke('project:new'),
  setState: (state: { dirty: boolean; title: string }) => ipcRenderer.send('app:state', state),
  getVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.send('update:check'),
  downloadUpdate: () => ipcRenderer.send('update:download'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdateStatus: (cb: (status: unknown) => void) => {
    const fn = (_e: unknown, s: unknown): void => cb(s)
    ipcRenderer.on('update:status', fn)
    return () => ipcRenderer.removeListener('update:status', fn)
  },
  onMenuAction: (cb: (action: string) => void) => {
    const fn = (_e: unknown, a: string): void => cb(a)
    ipcRenderer.on('menu:action', fn)
    return () => ipcRenderer.removeListener('menu:action', fn)
  }
}

contextBridge.exposeInMainWorld('scistage', api)
