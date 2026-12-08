import type { Deck } from '@core/schema'
import type { Intent, PresentState } from '@core/present'
import type { CodeProblem } from '@core/deckRuntime'
import type { PrintSteps } from '@core/print'
import type { SaveVersionResult, VersionEntry, VersionList } from '@core/versions'
import type { ImportEvent, ImportSummary } from '@core/htmlCapture'
import type { CopyResult, HomeData, HomeOps, OpenResult, OutsideResult, PresInfo, WriteResult } from '@core/library'
import type { DesktopInfo, McpInfo, McpState } from '../../mcp/protocol'

export type PresentRole = 'audience' | 'presenter'
/** Sent by the main process to every window of a running slide show. */
export interface PresentBroadcast {
  state: PresentState
  role: PresentRole
  /** True while the separate presenter window (Alt+P) is open. */
  presenterWindow: boolean
  /** What went wrong in the deck's code during this show (spec I3), for the presenter view's corner. */
  codeErrors?: CodeProblem[]
}

export interface ImportedAsset {
  src: string
  kind: 'image' | 'video'
}
type AssetResult = { ok: true; assets: ImportedAsset[] } | Fail

type Fail = { ok: false; error: string } | { ok: false; canceled: true }

/** Help > About. Filled by src/main/help.ts. */
export interface AboutInfo {
  version: string
  electron: string
  chrome: string
  node: string
  assets: { name: string; what: string; licence: string; file: string }[]
  libraries: { name: string; version: string; licence: string }[]
  chromiumNotices: boolean
}

/** The HTML import dialog (spec I2). */
export interface ImportPicked {
  id: string
  name: string
  folder: string
  bytes: number
}
export type ImportProbe =
  | { ok: true; title: string; slides: number; how: string; clicks: boolean; pressable: boolean; canvases: number; videos: number; responsive: boolean; size: { width: number; height: number }; previews: { width: number; height: number; png: string; overflow: number }[] }
  | { ok: false; error: string }
export type ImportStartResult = { ok: true; summary: ImportSummary } | { ok: false; canceled: boolean; error: string }

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }

export type MenuAction =
  | 'new' | 'open' | 'home' | 'saveCopy' | 'saveVersion' | 'versions' | 'toggleProperties' | 'miniToolbarOn' | 'miniToolbarOff' | 'exportHtml' | 'exportPdf' | 'exportPng'
  | 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'duplicate' | 'delete' | 'bringFront' | 'sendBack'
  | 'selectAll' | 'bringForward' | 'sendBackward' | 'group' | 'ungroup'
  | 'alignLeft' | 'alignCenter' | 'alignRight' | 'alignTop' | 'alignMiddle' | 'alignBottom' | 'distributeH' | 'distributeV'
  | 'addRect' | 'addRoundRect' | 'addEllipse' | 'addTriangle' | 'addDiamond' | 'addChevron' | 'addLine' | 'addArrow'
  | 'addText' | 'addEquation' | 'addImage' | 'addVideo'
  | 'addSlide' | 'duplicateSlide' | 'deleteSlide' | 'slideUp' | 'slideDown'
  | 'present' | 'presentCurrent'
  | 'shortcuts' | 'about' | 'importHtml'
  | 'aiConnect' | 'aiActivity'

declare global {
  interface Window {
    scistage: {
      homeList(): Promise<HomeData>
      onHomeChanged(cb: () => void): () => void
      homeRemove(path: string): Promise<void>
      homePin(path: string, pinned: boolean): Promise<void>
      newPresentation(kind: 'blank' | 'sample', folder: string | null): Promise<OpenResult>
      openDropped(files: File[]): Promise<OpenResult>
      homeOp<K extends keyof HomeOps>(op: K, ...args: Parameters<HomeOps[K]>): ReturnType<HomeOps[K]>
      openPresentation(): Promise<OpenResult>
      openListed(path: string): Promise<OpenResult>
      currentPresentation(): Promise<OpenResult | null>
      recoverPresentation(path: string): Promise<OpenResult>
      showDamaged(path: string): Promise<void>
      showExported(path: string): Promise<void>
      writePresentation(deckJson: string): Promise<WriteResult>
      resolveOutside(choice: 'theirs' | 'mine', deckJson: string): Promise<OutsideResult>
      renamePresentation(title: string): Promise<PresInfo | null>
      closePresentation(): Promise<void>
      saveCopy(deckJson: string, where: 'ask' | 'library'): Promise<CopyResult>
      versions(): Promise<VersionList | null>
      saveVersion(deckJson: string): Promise<SaveVersionResult>
      editVersion(file: string, change: { description?: string; milestone?: { name: string } | null }): Promise<boolean>
      readVersion(file: string): Promise<{ ok: true; deck: Deck; entry: VersionEntry } | { ok: false; error: string }>
      restoreVersion(file: string, deckJson: string): Promise<{ ok: true; deck: Deck; n: number } | { ok: false; error: string }>
      saveVersionAsNew(file: string): Promise<CopyResult>
      onVersionsChanged(cb: () => void): () => void
      onOpenRequest(cb: (path: string) => void): () => void
      onCloseRequest(cb: () => void): () => void
      closeReady(ok: boolean): void
      onTray(cb: (e: 'hidden' | 'shown') => void): () => void
      trayChanges(n: number): void
      needPerson(): void
      reload(): void
      exportHtml(deckJson: string, slides?: { id: string; markup: string; hashes?: Record<string, string> }[]): Promise<{ ok: true; path: string; kind: 'file' | 'folder'; bytes: number; missing: string[]; notes: boolean } | Fail>
      exportPdf(deckJson: string): Promise<{ ok: true; path: string; pages: number; bytes: number; missing: string[] } | Fail>
      exportPng(deckJson: string): Promise<{ ok: true; path: string; files: number; missing: string[] } | Fail>
      printInfo(): Promise<{ deckJson: string; steps: PrintSteps; single: boolean; quick?: boolean } | null>
      printReady(index: number): void
      onPrintShow(cb: (index: number) => void): () => void
      pickMedia(kind: 'image' | 'video', multiple: boolean): Promise<AssetResult>
      importDropped(files: File[]): Promise<AssetResult>
      pasteMedia(): Promise<AssetResult>
      importPasted(files: File[]): Promise<AssetResult>
      relinkMedia(src: string): Promise<AssetResult>
      missingMedia(srcs: string[]): Promise<string[]>
      importPick(): Promise<ImportPicked | null>
      importProbe(id: string): Promise<ImportProbe>
      importStart(id: string, size: { width: number; height: number } | null): Promise<ImportStartResult>
      importCancel(id: string): Promise<boolean>
      importOpenReport(id: string): Promise<void>
      importEdit(id: string): Promise<void>
      importClose(id: string): Promise<void>
      onImportEvent(cb: (id: string, ev: ImportEvent) => void): () => void
      aboutInfo(): Promise<AboutInfo>
      aboutLicence(which: string): Promise<string>
      openChromiumNotices(): void
      openLogFolder(): void
      savePoster(png: Uint8Array): Promise<AssetResult>
      clearClipboard(): void
      stageDragging(on: boolean): void
      startPresenting(deckJson: string, slide: number): Promise<{ ok: true } | { ok: false; error: string }>
      presentInfo(): Promise<{ deckJson: string; state: PresentState; role: PresentRole; codeErrors: CodeProblem[] } | null>
      presentIntent(intent: Intent): void
      /** The page that runs the deck's code (spec I 7.4), from the slides as drawn here. */
      presentPlayer(slides: { id: string; markup: string }[]): Promise<string | null>
      presentCodeError(problem: CodeProblem): void
      presentMirror(width: number): void
      onPresentMirror(cb: (frame: string | null, paused: boolean) => void): () => void
      onPresentState(cb: (s: PresentBroadcast | null) => void): () => void
      mcpInfo(): Promise<McpInfo>
      mcpSetEnabled(on: boolean): Promise<McpState>
      mcpSetKeepInTray(on: boolean): Promise<McpState>
      mcpStop(): Promise<McpState>
      mcpReconnect(): Promise<McpState>
      mcpDesktop(): Promise<DesktopInfo>
      mcpDesktopConnect(anyway: boolean): Promise<{ ok: true; missedLive?: boolean } | { ok: false; error: 'none' | 'invalid' | 'failed' | 'extension' }>
      mcpDesktopRemove(): Promise<DesktopInfo>
      mcpDesktopRunning(): Promise<number[]>
      mcpShowBundle(): Promise<boolean>
      mcpDragBundle(): void
      mcpGetDesktop(): Promise<void>
      mcpCopyCommand(): Promise<boolean>
      mcpFolders(): Promise<string[]>
      mcpRemoveFolder(folder: string): Promise<string[]>
      onMcpState(cb: (s: McpState) => void): () => void
      onMcpRequest(cb: (rid: number, kind: string, args: unknown) => void): () => void
      mcpReply(rid: number, value: unknown): void
      setState(state: { editing: boolean; title: string }): void
      getVersion(): Promise<string>
      checkForUpdates(): void
      downloadUpdate(): void
      /** "Download updates automatically": download in the background, install when SciStage quits. */
      getAutoUpdate(): Promise<boolean>
      setAutoUpdate(on: boolean): Promise<boolean>
      installUpdate(): void
      onUpdateStatus(cb: (status: UpdateStatus) => void): () => void
      onMenuAction(cb: (action: MenuAction) => void): () => void
    }
  }
}
