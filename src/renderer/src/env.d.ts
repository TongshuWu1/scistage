import type { Deck } from '@core/schema'

type Fail = { ok: false; error: string } | { ok: false; canceled: true }

declare global {
  interface Window {
    scistage: {
      openProject(): Promise<{ ok: true; deck: Deck; folder: string } | Fail>
      saveProject(deckJson: string): Promise<{ ok: true; folder: string } | Fail>
      saveProjectAs(deckJson: string): Promise<{ ok: true; folder: string } | Fail>
    }
  }
}
export {}
