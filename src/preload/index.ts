import { contextBridge, ipcRenderer, webUtils } from 'electron'

/** The only capabilities the page gets. No Node, no file paths. */
const api = {
  // ---- presentations on disk (the main process owns every path) ----
  homeList: () => ipcRenderer.invoke('home:list'),
  onHomeChanged: (cb: () => void) => {
    const fn = (): void => cb()
    ipcRenderer.on('home:changed', fn)
    return () => ipcRenderer.removeListener('home:changed', fn)
  },
  homeRemove: (path: string) => ipcRenderer.invoke('home:remove', path),
  homePin: (path: string, pinned: boolean) => ipcRenderer.invoke('home:pin', path, pinned),
  newPresentation: (kind: 'blank' | 'sample', folder: string | null) => ipcRenderer.invoke('pres:new', kind, folder),
  /** A .scistage file dropped onto the window. Its path is looked up here, so the page never handles paths of its own making. */
  openDropped: (files: File[]) =>
    ipcRenderer.invoke('pres:openDropped', files.map((f) => webUtils.getPathForFile(f)).find((p) => /\.scistage$/i.test(p)) ?? ''),
  /** Folders and presentations of the library: see HomeOps in core/library.ts. */
  homeOp: (op: string, ...args: unknown[]) => ipcRenderer.invoke('home:op', op, args),
  openPresentation: () => ipcRenderer.invoke('pres:open'),
  /** Open something the app itself listed: a recent presentation, or a copy it just made. */
  openListed: (path: string) => ipcRenderer.invoke('pres:openListed', path),
  currentPresentation: () => ipcRenderer.invoke('pres:current'),
  /** A presentation whose file is damaged (W9.4): open its newest readable version in its place, or show the file. */
  recoverPresentation: (path: string) => ipcRenderer.invoke('pres:recover', path),
  showDamaged: (path: string) => ipcRenderer.invoke('pres:showDamaged', path),
  /** Show what an export just wrote in its folder (W18.8). Only paths exported in this run are shown. */
  showExported: (path: string) => ipcRenderer.invoke('export:show', path),
  writePresentation: (deckJson: string) => ipcRenderer.invoke('pres:write', deckJson),
  resolveOutside: (choice: 'theirs' | 'mine', deckJson: string) => ipcRenderer.invoke('pres:resolveOutside', choice, deckJson),
  renamePresentation: (title: string) => ipcRenderer.invoke('pres:rename', title),
  closePresentation: () => ipcRenderer.invoke('pres:close'),
  saveCopy: (deckJson: string, where: 'ask' | 'library') => ipcRenderer.invoke('pres:saveCopy', deckJson, where),
  // ---- versions and milestones of the open presentation ----
  versions: () => ipcRenderer.invoke('ver:list'),
  saveVersion: (deckJson: string) => ipcRenderer.invoke('ver:save', deckJson),
  editVersion: (file: string, change: { description?: string; milestone?: { name: string } | null }) => ipcRenderer.invoke('ver:edit', file, change),
  readVersion: (file: string) => ipcRenderer.invoke('ver:read', file),
  restoreVersion: (file: string, deckJson: string) => ipcRenderer.invoke('ver:restore', file, deckJson),
  saveVersionAsNew: (file: string) => ipcRenderer.invoke('ver:saveAsNew', file),
  onVersionsChanged: (cb: () => void) => {
    const fn = (): void => cb()
    ipcRenderer.on('ver:changed', fn)
    return () => ipcRenderer.removeListener('ver:changed', fn)
  },
  onOpenRequest: (cb: (path: string) => void) => {
    const fn = (_e: unknown, p: string): void => cb(p)
    ipcRenderer.on('pres:openRequest', fn)
    return () => ipcRenderer.removeListener('pres:openRequest', fn)
  },
  /** The window is about to close: the page writes its last changes and answers with closeReady. */
  onCloseRequest: (cb: () => void) => {
    const fn = (): void => cb()
    ipcRenderer.on('app:closeRequest', fn)
    return () => ipcRenderer.removeListener('app:closeRequest', fn)
  },
  closeReady: (ok: boolean) => ipcRenderer.send('app:closeReady', ok),
  /** Spec M4: the window went to the tray, or came back from it. */
  onTray: (cb: (e: 'hidden' | 'shown') => void) => {
    const fn = (_e: unknown, what: 'hidden' | 'shown'): void => cb(what)
    ipcRenderer.on('tray:event', fn)
    return () => ipcRenderer.removeListener('tray:event', fn)
  },
  /** How many changes AI apps made since the window went to the tray, for the tray menu. */
  trayChanges: (n: number) => ipcRenderer.send('tray:changes', n),
  /** Something needs the person (a save problem): bring the window back from the tray. */
  needPerson: () => ipcRenderer.send('app:needPerson'),
  reload: () => ipcRenderer.send('app:reload'),
  /** Export the presentation as one web page that works anywhere. The main process asks where to save it. */
  exportHtml: (deckJson: string, slides?: { id: string; markup: string; hashes?: Record<string, string> }[]) => ipcRenderer.invoke('export:html', deckJson, slides),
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
  /** Files that came with a paste event (copied in Explorer). Files with no place on disk, such as a pasted screenshot, are left to pasteMedia. */
  importPasted: (files: File[]) => {
    const paths = files.map((f) => webUtils.getPathForFile(f)).filter((p) => p !== '')
    return paths.length === 0 ? Promise.resolve({ ok: false, canceled: true }) : ipcRenderer.invoke('asset:importPaths', paths)
  },
  /** Pick the file of a missing picture or video again. */
  relinkMedia: (src: string) => ipcRenderer.invoke('asset:relink', src),
  missingMedia: (srcs: string[]) => ipcRenderer.invoke('asset:missing', srcs),
  // ---- HTML import (spec I2): a job id stands for the file picked and what the import wrote ----
  importPick: () => ipcRenderer.invoke('import:pick'),
  importProbe: (id: string) => ipcRenderer.invoke('import:probe', id),
  importStart: (id: string, size: { width: number; height: number } | null) => ipcRenderer.invoke('import:start', id, size),
  importCancel: (id: string) => ipcRenderer.invoke('import:cancel', id),
  importOpenReport: (id: string) => ipcRenderer.invoke('import:openReport', id),
  importEdit: (id: string) => ipcRenderer.invoke('import:edit', id),
  importClose: (id: string) => ipcRenderer.invoke('import:close', id),
  onImportEvent: (cb: (id: string, ev: unknown) => void) => {
    const fn = (_e: unknown, id: string, ev: unknown): void => cb(id, ev)
    ipcRenderer.on('import:event', fn)
    return () => ipcRenderer.removeListener('import:event', fn)
  },
  // ---- Help ----
  aboutInfo: () => ipcRenderer.invoke('about:info'),
  aboutLicence: (which: string) => ipcRenderer.invoke('about:licence', which),
  openChromiumNotices: () => ipcRenderer.send('about:chromium'),
  openLogFolder: () => ipcRenderer.send('log:openFolder'),
  /** Save a video frame, captured by the page as a PNG, into the project. */
  savePoster: (png: Uint8Array) => ipcRenderer.invoke('asset:savePoster', png),
  clearClipboard: () => ipcRenderer.send('clipboard:clear'),
  /** A drag on the stage starts or ends (Alt+drag must not open the Windows menu bar). */
  stageDragging: (on: boolean) => ipcRenderer.send('stage:dragging', on),
  // ---- slide show: the main process owns the position and tells every window ----
  startPresenting: (deckJson: string, slide: number) => ipcRenderer.invoke('present:start', deckJson, slide),
  presentInfo: () => ipcRenderer.invoke('present:info'),
  presentIntent: (intent: unknown) => ipcRenderer.send('present:intent', intent),
  /** Where the deck's code runs in this show (spec I3): a player:// address, or null. */
  presentPlayer: (slides: { id: string; markup: string }[]) => ipcRenderer.invoke('present:player', slides),
  presentCodeError: (problem: unknown) => ipcRenderer.send('present:codeError', problem),
  presentMirror: (width: number) => ipcRenderer.send('present:mirror', width),
  onPresentMirror: (cb: (frame: string | null, paused: boolean) => void) => {
    const frame = (_e: unknown, f: string): void => cb(f, false)
    const paused = (_e: unknown, p: boolean): void => cb(null, p)
    ipcRenderer.on('present:mirrorFrame', frame)
    ipcRenderer.on('present:mirrorPaused', paused)
    return () => {
      ipcRenderer.removeListener('present:mirrorFrame', frame)
      ipcRenderer.removeListener('present:mirrorPaused', paused)
    }
  },
  onPresentState: (cb: (s: unknown) => void) => {
    const fn = (_e: unknown, s: unknown): void => cb(s)
    ipcRenderer.on('present:state', fn)
    return () => ipcRenderer.removeListener('present:state', fn)
  },
  // ---- the AI connection (spec M1): the main process owns the pipe, the page runs the edits ----
  mcpInfo: () => ipcRenderer.invoke('mcp:info'),
  mcpSetEnabled: (on: boolean) => ipcRenderer.invoke('mcp:setEnabled', on),
  mcpSetKeepInTray: (on: boolean) => ipcRenderer.invoke('mcp:setKeepInTray', on),
  mcpStop: () => ipcRenderer.invoke('mcp:stop'),
  mcpReconnect: () => ipcRenderer.invoke('mcp:reconnect'),
  mcpDesktop: () => ipcRenderer.invoke('mcp:desktop'),
  mcpDesktopConnect: (anyway: boolean) => ipcRenderer.invoke('mcp:desktopConnect', anyway),
  mcpDesktopRemove: () => ipcRenderer.invoke('mcp:desktopRemove'),
  mcpDesktopRunning: () => ipcRenderer.invoke('mcp:desktopRunning'),
  mcpShowBundle: () => ipcRenderer.invoke('mcp:showBundle'),
  mcpDragBundle: () => ipcRenderer.send('mcp:dragBundle'),
  mcpGetDesktop: () => ipcRenderer.invoke('mcp:getDesktop'),
  mcpCopyCommand: () => ipcRenderer.invoke('mcp:copyCommand'),
  mcpFolders: () => ipcRenderer.invoke('mcp:folders'),
  mcpRemoveFolder: (folder: string) => ipcRenderer.invoke('mcp:removeFolder', folder),
  onMcpState: (cb: (s: unknown) => void) => {
    const fn = (_e: unknown, s: unknown): void => cb(s)
    ipcRenderer.on('mcp:state', fn)
    return () => ipcRenderer.removeListener('mcp:state', fn)
  },
  /** A request from an AI app, through the main process. The page answers each one with mcpReply. */
  onMcpRequest: (cb: (rid: number, kind: string, args: unknown) => void) => {
    const fn = (_e: unknown, rid: number, kind: string, args: unknown): void => cb(rid, kind, args)
    ipcRenderer.on('mcp:request', fn)
    return () => ipcRenderer.removeListener('mcp:request', fn)
  },
  mcpReply: (rid: number, value: unknown) => ipcRenderer.send('mcp:reply', rid, value),
  setState: (state: { editing: boolean; title: string }) => ipcRenderer.send('app:state', state),
  getVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.send('update:check'),
  downloadUpdate: () => ipcRenderer.send('update:download'),
  getAutoUpdate: () => ipcRenderer.invoke('update:getAuto'),
  setAutoUpdate: (on: boolean) => ipcRenderer.invoke('update:setAuto', on),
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
