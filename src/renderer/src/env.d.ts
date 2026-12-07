import type { Deck } from '@core/schema'
import type { Intent, PresentState } from '@core/present'
import type { PrintSteps } from '@core/print'

export type PresentRole = 'audience' | 'presenter'
/** Sent by the main process to every window of a running slide show. */
export interface PresentBroadcast {
  state: PresentState
  role: PresentRole
  /** True while the separate presenter window (Alt+P) is open. */
  presenterWindow: boolean
}

export interface ImportedAsset {
  src: string
  kind: 'image' | 'video'
}
type AssetResult = { ok: true; assets: ImportedAsset[] } | Fail

type Fail = { ok: false; error: string } | { ok: false; canceled: true }

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }

export type MenuAction =
  | 'new' | 'open' | 'save' | 'saveAs' | 'exportHtml' | 'exportPdf' | 'exportPng'
  | 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'duplicate' | 'delete' | 'bringFront' | 'sendBack'
  | 'selectAll' | 'bringForward' | 'sendBackward' | 'group' | 'ungroup'
  | 'alignLeft' | 'alignCenter' | 'alignRight' | 'alignTop' | 'alignMiddle' | 'alignBottom' | 'distributeH' | 'distributeV'
  | 'addRect' | 'addRoundRect' | 'addEllipse' | 'addTriangle' | 'addDiamond' | 'addChevron' | 'addLine' | 'addArrow'
  | 'addText' | 'addEquation' | 'addImage' | 'addVideo'
  | 'addSlide' | 'duplicateSlide' | 'deleteSlide' | 'slideUp' | 'slideDown'
  | 'present' | 'presentCurrent'

declare global {
  interface Window {
    scistage: {
      openProject(): Promise<{ ok: true; deck: Deck; folder: string } | Fail>
      saveProject(deckJson: string): Promise<{ ok: true; folder: string } | Fail>
      saveProjectAs(deckJson: string): Promise<{ ok: true; folder: string } | Fail>
      newProject(): Promise<void>
      exportHtml(deckJson: string): Promise<{ ok: true; path: string; kind: 'file' | 'folder'; bytes: number; missing: string[] } | Fail>
      exportPdf(deckJson: string): Promise<{ ok: true; path: string; pages: number; bytes: number } | Fail>
      exportPng(deckJson: string): Promise<{ ok: true; path: string; files: number } | Fail>
      printInfo(): Promise<{ deckJson: string; steps: PrintSteps; single: boolean } | null>
      printReady(index: number): void
      onPrintShow(cb: (index: number) => void): () => void
      pickMedia(kind: 'image' | 'video', multiple: boolean): Promise<AssetResult>
      importDropped(files: File[]): Promise<AssetResult>
      pasteMedia(): Promise<AssetResult>
      savePoster(png: Uint8Array): Promise<AssetResult>
      clearClipboard(): void
      startPresenting(deckJson: string, slide: number): Promise<{ ok: true } | { ok: false; error: string }>
      presentInfo(): Promise<{ deckJson: string; state: PresentState; role: PresentRole } | null>
      presentIntent(intent: Intent): void
      onPresentState(cb: (s: PresentBroadcast | null) => void): () => void
      setState(state: { dirty: boolean; title: string }): void
      getVersion(): Promise<string>
      checkForUpdates(): void
      downloadUpdate(): void
      installUpdate(): void
      onUpdateStatus(cb: (status: UpdateStatus) => void): () => void
      onMenuAction(cb: (action: MenuAction) => void): () => void
    }
  }
}
