import type { Deck } from '@core/schema'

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
  | 'new' | 'open' | 'save' | 'saveAs'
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
      pickMedia(kind: 'image' | 'video', multiple: boolean): Promise<AssetResult>
      importDropped(files: File[]): Promise<AssetResult>
      pasteMedia(): Promise<AssetResult>
      clearClipboard(): void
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
