import { useLayoutEffect, useSyncExternalStore } from 'react'
import { mapUrls } from '@core/css'
import type { Deck } from '@core/schema'

/**
 * Stylesheets of the HTML renderer (spec I 3.6). Every drawn slide has its own shadow root, but they all
 * share one parsed copy of each stylesheet through adoptedStyleSheets, so 60 thumbnails cost one parse.
 */

const cache = new Map<string, CSSStyleSheet>()
/** A parsed sheet for this text, made once. The cache keeps the most recent few texts (one deck, while it is edited). */
export function sheetFor(text: string): CSSStyleSheet {
  let s = cache.get(text)
  if (s) {
    // Most recently used goes last, so the oldest is the first to go.
    cache.delete(text)
    cache.set(text, s)
    return s
  }
  s = new CSSStyleSheet()
  s.replaceSync(text)
  cache.set(text, s)
  while (cache.size > 24) cache.delete(cache.keys().next().value!)
  return s
}

/** Addresses of the deck's own files ("assets/…") as addresses this page can load. */
export const withAssetUrls = (css: string, assetUrl: (src: string) => string): string => (css.includes('assets/') ? mapUrls(css, (u) => (/^assets\//.test(u) ? assetUrl(u) : u)) : css)

/**
 * What the frame and the slide root need whatever the deck says: frame elements the size of the slide,
 * with no transform, margin, padding or scroll (3.4); the frame root a size container, so container units
 * mean slide units; the slide root frozen where it was measured (3.6).
 */
export function fixCss(deck: Deck): string {
  const { width, height } = deck.canvas
  const rem = deck.styles?.rem ?? 16
  return `:host { all: initial; display: block; position: absolute; inset: 0; overflow: hidden; isolation: isolate; }
.ss-frame { display: block !important; position: relative !important; inset: auto !important; width: ${width}px !important; height: ${height}px !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important; transform: none !important; translate: none !important; scale: none !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; zoom: 1 !important; }
.ss-html { container: ss / size; --ss-rem: ${rem}px; }
[data-ss-root] { box-sizing: border-box !important; position: absolute !important; left: var(--ss-x) !important; top: var(--ss-y) !important; width: var(--ss-w) !important; height: var(--ss-h) !important; margin: 0 !important; transform: none !important; translate: none !important; scale: none !important; opacity: 1 !important; visibility: visible !important; transition: none !important; }
[data-ss-root][data-ss-display] { display: var(--ss-display) !important; }
[data-ss-free] { box-sizing: border-box; margin: 0 !important; }
:where([data-ss-freebox]) { position: relative; }
[data-ss-hidden] { visibility: hidden !important; }
[data-ss-waiting] { visibility: hidden; }
[data-ss-trigger] { cursor: pointer; }
[data-ss-trigger]:focus { outline: none; }
[data-ss-later] { opacity: .25 !important; }
[data-ss-peek] { opacity: .35 !important; visibility: visible !important; transition: none !important; outline: 1.5px dashed var(--ss-ui-trigger) !important; outline-offset: 3px !important; }
.ss-paused, .ss-paused * { animation-play-state: paused !important; }
[data-ss-lifted] { opacity: .28 !important; transition: none !important; }
[data-ss-ghost] { position: absolute !important; left: 0 !important; top: 0 !important; margin: 0 !important; box-sizing: border-box !important; max-width: none !important; max-height: none !important; pointer-events: none !important; z-index: 2147483000 !important; opacity: .85 !important; rotate: -1.5deg !important; box-shadow: var(--ss-ui-lift), 0 0 0 1.5px var(--ss-ui-accent) !important; transition: none !important; animation: none !important; }`
}

/** The deck's own colour variables (theme.extra) after its stylesheet, so a Theme change wins (spike finding 7). */
export function extraCss(deck: Deck): string {
  const extra = deck.theme.extra ?? []
  if (extra.length === 0) return ''
  return `.ss-html { ${extra.map((e) => `${e.cssVar}: ${e.value};`).join(' ')} }`
}

let katexText: string | null = null
/**
 * KaTeX's rules for math inside a shadow root. Copied from the page, where the app and the exported
 * player both load KaTeX's stylesheet; its @font-face rules stay in the page, where they work.
 */
export function katexCss(): string {
  if (katexText !== null) return katexText
  const rules: string[] = []
  for (const sheet of document.styleSheets) {
    let list: CSSRuleList
    try {
      list = sheet.cssRules
    } catch {
      continue
    }
    const text = [...list].filter((r) => r instanceof CSSStyleRule && r.selectorText.includes('.katex')).map((r) => r.cssText)
    if (text.length > 20) rules.push(...text)
  }
  // Until the page's sheets are there, try again next time rather than remembering nothing.
  if (rules.length > 0) katexText = rules.join('\n')
  return rules.join('\n')
}

// ---- rules that only work in the document: @font-face and @property --------------------

const users = new Map<string, number>()
let docStyle: HTMLStyleElement | null = null
function writeDocCss(): void {
  if (!docStyle) {
    docStyle = document.createElement('style')
    docStyle.id = 'ss-deck-doc-css'
    document.head.append(docStyle)
  }
  const text = [...users.keys()].join('\n')
  if (docStyle.textContent !== text) docStyle.textContent = text
}

/** The deck's fonts and @property rules, in the document while a slide of the deck is drawn; removed when none is. */
export function useDocCss(deck: Deck, assetUrl: (src: string) => string): void {
  const fonts = (deck.fonts ?? []).map((f) => `@font-face { font-family: "${f.family.replace(/"/g, '')}"; font-weight: ${f.weight}; font-style: ${f.style}; font-display: block; src: url("${assetUrl(f.file)}"); }`).join('\n')
  const text = [withAssetUrls(deck.styles?.docCss ?? '', assetUrl), fonts].filter(Boolean).join('\n')
  useLayoutEffect(() => {
    if (!text) return
    users.set(text, (users.get(text) ?? 0) + 1)
    writeDocCss()
    return () => {
      const n = (users.get(text) ?? 1) - 1
      if (n <= 0) users.delete(text)
      else users.set(text, n)
      writeDocCss()
    }
  }, [text])
}

// ---- a class style previewed before it is saved (spec I5, "Change all") ---------------------
// The Class styles panel shows on the slide what saving would do: the deck stylesheet as it would be.
// Only the slide being edited draws it; thumbnails and the show keep the saved one.

export interface ClassPreview {
  /** The deck stylesheet with the change, as css.setRule would write it. */
  css: string
  /** What the slide says while it shows. */
  caption: string
}

let preview: ClassPreview | null = null
const previewListeners = new Set<() => void>()

export function setClassPreview(p: ClassPreview | null): void {
  if (preview === p || (p && preview && p.css === preview.css && p.caption === preview.caption)) return
  preview = p
  previewListeners.forEach((l) => l())
}

export function useClassPreview(): ClassPreview | null {
  return useSyncExternalStore(
    (l) => {
      previewListeners.add(l)
      return () => previewListeners.delete(l)
    },
    () => preview
  )
}
