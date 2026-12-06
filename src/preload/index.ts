import { contextBridge, ipcRenderer } from 'electron'

/** The only capabilities the page gets. No Node, no file paths. */
const api = {
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: (deckJson: string) => ipcRenderer.invoke('project:save', deckJson),
  saveProjectAs: (deckJson: string) => ipcRenderer.invoke('project:saveAs', deckJson)
}

contextBridge.exposeInMainWorld('scistage', api)
