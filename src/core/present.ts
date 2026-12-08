import { matchShortcut } from './shortcuts'
import type { Deck } from './schema'
import { next, prev, type Position } from './steps'

/** Where a running slide show is. black: the screen is blanked black or white, as with B and W in PowerPoint. */
export interface PresentState extends Position {
  black: null | 'black' | 'white'
  /** Past the last click of the last slide: the black "End of slide show" page (app's show and the native export). */
  end?: true
  /**
   * Objects with a click trigger pressed on this click, in order (spec A3). Every window replays them, so the
   * presenter's Now and the audience agree; a window that opens later goes straight to where they ended. Any move clears it.
   */
  presses?: string[]
}

/** Something a viewer asked for with a key or a click. Windows send these; the main process applies them. */
export type Intent =
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'first' }
  | { type: 'last' }
  | { type: 'goto'; slide: number }
  | { type: 'black'; value: 'black' | 'white' }
  | { type: 'exit' }
  | { type: 'togglePresenter' }
  | { type: 'press'; id: string }

const clampSlide = (deck: Deck, i: number): number => Math.max(0, Math.min(deck.slides.length - 1, Math.trunc(i)))

/** The state after an intent. Pure, so every window agrees and it can be tested. */
export function applyIntent(deck: Deck, state: PresentState, intent: Intent, opts: { endPage?: boolean } = {}): PresentState {
  switch (intent.type) {
    case 'next':
    case 'prev': {
      // With the screen blanked, the first key only brings the slide back, as in PowerPoint.
      if (state.black) return { ...state, black: null }
      // The end page: Next stays on it, Back returns to the last slide as it was.
      if (state.end) return intent.type === 'next' ? state : { slide: state.slide, step: state.step, black: null }
      const to = intent.type === 'next' ? next(deck, state) : prev(deck, state)
      if (intent.type === 'next' && opts.endPage && to.slide === state.slide && to.step === state.step) return { slide: state.slide, step: state.step, black: null, end: true }
      return { ...to, black: null }
    }
    case 'press':
      if (state.end || !intent.id) return state
      // Never cut: a window that opens later replays the whole list, so a dropped press would flip a toggle there.
      return { ...state, presses: [...(state.presses ?? []), intent.id] }
    case 'first':
      return { slide: 0, step: 0, black: null }
    case 'last':
      return { slide: deck.slides.length - 1, step: 0, black: null }
    case 'goto':
      return { slide: clampSlide(deck, intent.slide), step: 0, black: null }
    case 'black':
      return { ...state, black: state.black === intent.value ? null : intent.value }
    case 'exit':
    case 'togglePresenter':
      return state
  }
}

/** Check an intent that arrived from a window. */
export function parseIntent(raw: unknown): Intent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as { type?: unknown; slide?: unknown; value?: unknown }
  switch (r.type) {
    case 'next':
    case 'prev':
    case 'first':
    case 'last':
    case 'exit':
    case 'togglePresenter':
      return { type: r.type }
    case 'goto':
      return typeof r.slide === 'number' && Number.isFinite(r.slide) ? { type: 'goto', slide: r.slide } : null
    case 'black':
      return r.value === 'black' || r.value === 'white' ? { type: 'black', value: r.value } : null
    case 'press':
      return typeof (raw as { id?: unknown }).id === 'string' && (raw as { id: string }).id.length > 0 && (raw as { id: string }).id.length <= 200 ? { type: 'press', id: (raw as { id: string }).id } : null
    default:
      return null
  }
}

export interface KeyResult {
  intent: Intent | null
  /** Digits typed so far for "number, then Enter". */
  digits: string
  /** True when the key belongs to the slide show and should not do anything else. */
  handled: boolean
}

/**
 * What a key does during a slide show. The forward and back keys cover presentation
 * clickers, which send Page Down / Page Up or the arrow keys.
 */
export function presentKey(e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }, digits: string, app = false): KeyResult {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (matchShortcut(e, { slideshow: true, typing: false, selection: false })?.id === 'show.presenter') return { intent: { type: 'togglePresenter' }, digits: '', handled: true }
  if (e.ctrlKey || e.metaKey || e.altKey) return { intent: null, digits, handled: false }
  // N and P (next, previous) are the app's show only: the exported page keeps N for its speaker notes.
  if (!app && (k === 'n' || k === 'p')) return { intent: null, digits, handled: false }
  if (/^[0-9]$/.test(k)) return { intent: null, digits: (digits + k).slice(0, 4), handled: true }
  if (k === 'Enter') return { intent: digits ? { type: 'goto', slide: Number(digits) - 1 } : { type: 'next' }, digits: '', handled: true }
  if (k === 'Backspace' && digits) return { intent: null, digits: digits.slice(0, -1), handled: true }
  const done = (intent: Intent): KeyResult => ({ intent, digits: '', handled: true })
  // The other keys come from the shortcut table, which the F1 sheet shows.
  switch (matchShortcut(e, { slideshow: true, typing: false, selection: false })?.id) {
    case 'show.next':
      return done({ type: 'next' })
    case 'show.prev':
      return done({ type: 'prev' })
    case 'show.first':
      return done({ type: 'first' })
    case 'show.last':
      return done({ type: 'last' })
    case 'show.black':
      return done({ type: 'black', value: 'black' })
    case 'show.white':
      return done({ type: 'black', value: 'white' })
    case 'show.exit':
      return done({ type: 'exit' })
  }
  return { intent: null, digits: '', handled: false }
}
