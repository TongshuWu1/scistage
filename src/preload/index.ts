import { contextBridge, ipcRenderer, webUtils } from 'electron'

// The app's look (light or dark) is put on the page before anything is drawn, so a dark window never flashes light.
const firstTheme: unknown = ipcRenderer.sendSync('theme:get')
const applyTheme = (t: unknown): boolean => {
  if ((t !== 'light' && t !== 'dark') || !document.documentElement) return false
  document.documentElement.dataset['theme'] = t
  return true
}
if (!applyTheme(firstTheme)) {
  const wait = new MutationObserver(() => {
    if (applyTheme(firstTheme)) wait.disconnect()
  })
  wait.observe(document, { childList: true })
}
ipcRenderer.on('theme:changed', (_e, t: unknown) => void applyTheme(t))

/** The only capabilities the page gets. No Node, no file paths. */
const api = {
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: (deckJson: string) => ipcRenderer.invoke('project:save', deckJson),
  saveProjectAs: (deckJson: string) => ipcRenderer.invoke('project:saveAs', deckJson),
  newProject: () => ipcRenderer.invoke('project:new'),
  /** Export the presentation as one web page that works anywhere. The main process asks where to save it. */
  exportHtml: (deckJson: string) => ipcRenderer.invoke('export:html', deckJson),
  /** Export as PDF or as one PNG picture per slide. The main process asks where to save. */
  exportPdf: (deckJson: string) => ipcRenderer.invoke('export:pdf', deckJson),
  exportPng: (deckJson: string) => ipcRenderer.invoke('export:png', deckJson),
  // ---- used only by the unseen window that draws pages for PDF and PNG ----
  printInfo: () => ipcRenderer.invoke('print:info'),
  printReady: (index: number) => ipcRenderer.send('print:ready', index),
  onPrintShow: (cb: (index: number) => void) => {
    const fn = (_e: unknown, i: number): void => cb(i)
    ipcRenderer.on('print:show', fn)
    return () => ipcRenderer.removeListener('print:show', fn)
  },
  pickMedia: (kind: 'image' | 'video', multiple: boolean) => ipcRenderer.invoke('asset:pick', kind, multiple),
  /** Files dropped onto the window. Their paths are looked up here, so the page never handles paths. */
  importDropped: (files: File[]) =>
    ipcRenderer.invoke(
      'asset:importPaths',
      files.map((f) => webUtils.getPathForFile(f)).filter((p) => p !== '')
    ),
  pasteMedia: () => ipcRenderer.invoke('asset:paste'),
  /** Save a video frame, captured by the page as a PNG, into the project. */
  savePoster: (png: Uint8Array) => ipcRenderer.invoke('asset:savePoster', png),
  clearClipboard: () => ipcRenderer.send('clipboard:clear'),
  // ---- slide show: the main process owns the position and tells every window ----
  startPresenting: (deckJson: string, slide: number) => ipcRenderer.invoke('present:start', deckJson, slide),
  presentInfo: () => ipcRenderer.invoke('present:info'),
  presentIntent: (intent: unknown) => ipcRenderer.send('present:intent', intent),
  onPresentState: (cb: (s: unknown) => void) => {
    const fn = (_e: unknown, s: unknown): void => cb(s)
    ipcRenderer.on('present:state', fn)
    return () => ipcRenderer.removeListener('present:state', fn)
  },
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
