import { contextBridge, ipcRenderer, webUtils } from 'electron'

/** The only capabilities the page gets. No Node, no file paths. */
const api = {
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: (deckJson: string) => ipcRenderer.invoke('project:save', deckJson),
  saveProjectAs: (deckJson: string) => ipcRenderer.invoke('project:saveAs', deckJson),
  newProject: () => ipcRenderer.invoke('project:new'),
  pickMedia: (kind: 'image' | 'video', multiple: boolean) => ipcRenderer.invoke('asset:pick', kind, multiple),
  /** Files dropped onto the window. Their paths are looked up here, so the page never handles paths. */
  importDropped: (files: File[]) =>
    ipcRenderer.invoke(
      'asset:importPaths',
      files.map((f) => webUtils.getPathForFile(f)).filter((p) => p !== '')
    ),
  pasteMedia: () => ipcRenderer.invoke('asset:paste'),
  clearClipboard: () => ipcRenderer.send('clipboard:clear'),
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
