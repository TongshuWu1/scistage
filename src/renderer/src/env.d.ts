import type { Deck } from '@core/schema'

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
  | 'addText' | 'addEquation'
  | 'addSlide' | 'duplicateSlide' | 'deleteSlide' | 'slideUp' | 'slideDown'
  | 'present' | 'presentCurrent'

declare global {
  interface Window {
    scistage: {
      openProject(): Promise<{ ok: true; deck: Deck; folder: string } | Fail>
      saveProject(deckJson: string): Promise<{ ok: true; folder: string } | Fail>
      saveProjectAs(deckJson: string): Promise<{ ok: true; folder: string } | Fail>
      newProject(): Promise<void>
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
