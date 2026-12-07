import { renderToStaticMarkup } from 'react-dom/server'
import { elementHashes } from '@core/htmlOut'
import type { Deck, Slide } from '@core/schema'
import { AssetUrlContext, ThemeContext } from '../components/Theme'
import { DrawState, SlideBody, type HtmlDrawState } from './HtmlSlide'

/**
 * A slide of an imported deck as markup for the exported page (spec I 9): its root element and objects,
 * drawn by the same components as the editor, with everything showing. The player hides and reveals by click.
 * The root carries data-ss-slide, the slide's id, so the player finds it.
 * Asset addresses stay relative (assets/…), as the page sits next to its assets/ folder.
 */
const STATIC: HtmlDrawState = { step: null, editing: false, playVideos: true, editingId: null, static: true }

export function staticSlideMarkup(deck: Deck, slide: Slide, assetUrl: (src: string) => string = (s) => s, at: Partial<HtmlDrawState> = {}): string {
  return renderToStaticMarkup(
    <ThemeContext.Provider value={deck.theme}>
      <AssetUrlContext.Provider value={assetUrl}>
        <DrawState.Provider value={{ ...STATIC, ...at }}>
          {slide.root ? (
            <SlideBody slide={slide} rootAttrs={{ 'data-ss-slide': slide.id }} />
          ) : (
            // A slide without a root of its own gets one the size of the slide, so the player can show it alone.
            <div data-ss-root="" data-ss-slide={slide.id} style={{ ['--ss-x' as string]: '0px', ['--ss-y' as string]: '0px', ['--ss-w' as string]: `${deck.canvas.width}px`, ['--ss-h' as string]: `${deck.canvas.height}px` }}>
              <SlideBody slide={slide} />
            </div>
          )}
        </DrawState.Provider>
      </AssetUrlContext.Provider>
    </ThemeContext.Provider>
  )
}

/** A slide's markup for the exported page, with the hash of each identified element as the browser parses it (spec I 9). */
export function staticSlide(deck: Deck, slide: Slide): { id: string; markup: string; hashes: Record<string, string> } {
  const markup = staticSlideMarkup(deck, slide)
  const tpl = document.createElement('template')
  tpl.innerHTML = markup
  return { id: slide.id, markup, hashes: elementHashes(tpl.content) }
}
