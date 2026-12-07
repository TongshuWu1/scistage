import type { Deck } from './schema'
import { maxStep } from './steps'

/** PDF pages: each slide once with everything showing, or one page for every click step. */
export type PrintSteps = 'final' | 'all'

export interface PrintPage {
  /** Index of the slide in the deck. */
  slide: number
  step: number
}

/** The pages of a PDF or the pictures of a PNG export, in order. */
export function printPages(deck: Deck, steps: PrintSteps): PrintPage[] {
  const pages: PrintPage[] = []
  deck.slides.forEach((s, slide) => {
    const last = maxStep(s)
    if (steps === 'all') for (let step = 0; step <= last; step++) pages.push({ slide, step })
    else pages.push({ slide, step: last })
  })
  return pages
}

/** Does any slide build up in clicks? Only then is "one page per click step" worth asking about. */
export const hasSteps = (deck: Deck): boolean => deck.slides.some((s) => maxStep(s) > 0)

/** A name that is allowed as a file name on Windows. */
export const safeFileName = (title: string): string =>
  title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim() || 'presentation'

/** "talk-01.png", "talk-02.png"…: enough digits that the files sort in slide order. */
export function pngName(title: string, index: number, total: number): string {
  const digits = Math.max(2, String(total).length)
  return `${safeFileName(title)}-${String(index + 1).padStart(digits, '0')}.png`
}

/** CSS pixels are 1/96 inch: a 1920 × 1080 slide is a 20 × 11.25 inch page. */
export const pageInches = (deck: Deck): { width: number; height: number } => ({ width: deck.canvas.width / 96, height: deck.canvas.height / 96 })
