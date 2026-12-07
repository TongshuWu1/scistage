import { renderToStaticMarkup } from 'react-dom/server'
import { elementHashes } from '@core/htmlOut'
import { LAYER_KATEX } from '@core/playerDoc'
import { isMath } from '@core/richtext'
import type { Component } from '@core/schema'
import { drawnByPage, stateAt } from '@core/motion'
import { enteringByTrigger } from '@core/triggers'
import { backgroundCss, resolveColor, resolveFont } from '@core/theme'
import { StillObject } from '../components/Stage'
import tokensCss from '../theme/tokens.css?inline'
import deckCss from '../theme/deck.css?inline'
import stageCss from '../stage.css?inline'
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
            // Its background is the slide's own (or the theme's), as the stage paints it: a deck made in SciStage has no stylesheet (N1).
            <div data-ss-root="" data-ss-slide={slide.id} style={{ ['--ss-x' as string]: '0px', ['--ss-y' as string]: '0px', ['--ss-w' as string]: `${deck.canvas.width}px`, ['--ss-h' as string]: `${deck.canvas.height}px`, background: backgroundCss(slide.background, deck.theme, assetUrl) }}>
              <SlideBody slide={slide} />
            </div>
          )}
        </DrawState.Provider>
      </AssetUrlContext.Provider>
    </ThemeContext.Provider>
  )
}

/** The objects on an imported slide that SciStage draws itself (shapes, lines, its own text and pictures), not the page. */
export const ownObjects = (slide: Slide): Slide['components'] => slide.components.filter((c) => !drawnByPage(c))


/** Does any of these objects show math (an equation, or math inside its text)? */
export function showsMath(components: Component[]): boolean {
  return components.some((c) => {
    if (c.type === 'latex') return true
    if (c.type === 'group') return showsMath(c.children)
    const content = c.type === 'text' || c.type === 'shape' ? c.props.content : null
    return !!content?.some((p) => p.runs.some(isMath))
  })
}

/**
 * The stylesheet of a layer of SciStage's own objects: the stage's own CSS, in the layer's shadow root so the deck's
 * CSS and this never meet (spec I 9, step 4). The host covers the slide; only the objects take the pointer.
 */
export const layerCss = (deck: Deck): string =>
  [
    tokensCss.replace(/:root\b/g, ':host'),
    deckCss.replace(/:root\b/g, ':host'),
    stageCss,
    `:host { position: absolute; left: 0; top: 0; width: ${deck.canvas.width}px; height: ${deck.canvas.height}px; pointer-events: none; z-index: 1; display: block; }`,
    '.stage-outer { width: 100%; height: 100%; overflow: visible; pointer-events: none; }',
    '.stage { left: 0; top: 0; translate: none; transform: none !important; background: transparent !important; pointer-events: none; }',
    '.stage .comp { pointer-events: auto; }'
  ].join('\n')

/**
 * SciStage's own objects on an imported slide, as the page shows them at the start of the slide: a custom element
 * over the slide root with a declarative shadow root (spec I 9, step 4). Drawn by the stage's own components; the
 * player draws it live (clicks, triggers, videos) once it runs. Empty when the slide has none.
 */
export function staticLayerMarkup(deck: Deck, slide: Slide, assetUrl: (src: string) => string = (s) => s): string {
  const own = ownObjects(slide)
  const footer = slide.showFooter && (deck.footer.text.trim() !== '' || deck.footer.number)
  if (own.length === 0 && !footer) return ''
  const waiting = enteringByTrigger(slide, 0)
  const start = stateAt(slide, 0)
  const shown = own.flatMap((c) => {
    const at = start.find((x) => x.id === c.id)
    if (at) return [{ c: at, extra: '' }]
    return waiting.includes(c.id) ? [{ c, extra: ' trigger-waiting' }] : []
  })
  const theme = deck.theme
  const vars = `width:${deck.canvas.width}px;height:${deck.canvas.height}px;--inv:1;--sc-link:${theme.colors.link};--sc-muted:${theme.colors.muted};--sc-text:${theme.colors.text};--sc-sans:${resolveFont('sans', theme)};--sc-mono:${resolveFont('mono', theme)}`
  const body = renderToStaticMarkup(
    <ThemeContext.Provider value={theme}>
      <AssetUrlContext.Provider value={assetUrl}>
        {shown.map(({ c, extra }) => (
          <StillObject key={c.id} c={c} extra={extra} />
        ))}
        {footer && (
          <div className="slide-footer" style={{ color: resolveColor(deck.footer.color, theme) }}>
            {deck.footer.text.trim() !== '' && <div className="footer-text">{deck.footer.text}</div>}
            {deck.footer.number && <div className="slide-number">{deck.slides.indexOf(slide) + 1}</div>}
          </div>
        )}
      </AssetUrlContext.Provider>
    </ThemeContext.Provider>
  )
  const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  const math = showsMath(own) ? `<link rel="stylesheet" href="${LAYER_KATEX}" data-ss-katex="" />` : ''
  return `<ss-layer data-ss-layer="${esc(slide.id)}"><template shadowrootmode="open">${math}<style>${layerCss(deck).replace(/<\/style/gi, '<\\/style')}</style><div class="stage-outer"><div class="stage" style="${esc(vars)}">${body}</div></div></template></ss-layer>`
}

/** A slide's markup for the exported page, with the hash of each identified element as the browser parses it (spec I 9). */
export function staticSlide(deck: Deck, slide: Slide): { id: string; markup: string; hashes: Record<string, string> } {
  const markup = staticSlideMarkup(deck, slide) + staticLayerMarkup(deck, slide)
  const tpl = document.createElement('template')
  tpl.innerHTML = markup
  return { id: slide.id, markup, hashes: elementHashes(tpl.content) }
}
