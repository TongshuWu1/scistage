import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import katex from 'katex'
import type { CanvasComponent, Component, Deck, HtmlComponent, Slide, TableComponent, TextComponent, VectorComponent } from '@core/schema'
import { backgroundCss } from '@core/theme'
import { DEFAULT_TAG, VOID_TAGS, type Arrange, type HtmlIdentity } from '@core/html'
import type { Paragraph, RichText } from '@core/richtext'
import { drawnByPage } from '@core/motion'
import { RunView, reactStyle } from '../components/RichText'
import { useAssetUrl, useTheme } from '../components/Theme'
import { drawableHtml, drawableSvg } from './sanitize'
import { extraCss, fixCss, katexCss, sheetFor, useClassPreview, useDocCss, withAssetUrls } from './sheets'

/**
 * The HTML renderer (spec I 3.6). A slide of an imported HTML deck is drawn in a shadow root, inside the
 * deck's own stylesheet and the frame of elements that surrounded the slides in the original page, so the
 * same CSS rules match and it looks the same. The deck's CSS cannot touch the app, and the app's CSS cannot
 * touch the slide. No deck code runs here: html and vector objects are drawn without scripts or handlers,
 * and canvases show their poster.
 *
 * Only objects with HTML identity are drawn here. SciStage's own objects on such a slide are drawn by the
 * stage on top, as everywhere else.
 */

/** Does this slide use the HTML renderer? A deck does when it has a stylesheet, a slide when it has a root. */
export const isHtmlSlide = (deck: Deck, slide: Slide): boolean => deck.styles !== undefined || slide.root !== undefined

/** Objects the HTML renderer draws. Shapes and lines are always SciStage's own drawing. */
export const drawnAsHtml = drawnByPage

export interface HtmlDrawState {
  /** Current click step; null = everything (editor and thumbnails). */
  step: number | null
  /** The objects of the slide that are not on it at that click (they come later, or have left). They keep their room. */
  hidden?: string[]
  /** Objects a trigger brings in (spec A3): hidden, but an animation can show them (no !important). */
  waiting?: string[]
  /** How far a click has moved an object from its saved place. An object in the page flow is shifted by it (translate); a free one sits at its x/y anyway. */
  offsets?: Record<string, { x: number; y: number }>
  /** Text shown one paragraph per click: how many of its paragraphs are there. The others keep their room. */
  paragraphs?: Record<string, number>
  /** In the editor, with a click picked: the objects that are not on the slide at that click. Drawn faint, or hidden in place. */
  ghosts?: { ids: string[]; hide: boolean }
  /** Drawn in the editor: objects hidden while editing are not shown, animations can be paused. */
  editing: boolean
  /** Videos play (the slide show) or show a still. */
  playVideos: boolean
  /** Drawn once as markup for an exported page (renderToStaticMarkup): no effects run, so what they do is written as attributes. */
  static?: boolean
  /** The text object whose words are being edited, if any, and what draws its editor. */
  editingId: string | null
  renderEditor?: (c: TextComponent, el: HTMLElement) => React.ReactNode
}

export const DrawState = createContext<HtmlDrawState>({ step: null, editing: false, playVideos: false, editingId: null })

const defaultChain: HtmlIdentity[] = [{ tag: 'html' }, { tag: 'body' }]

/** React's names for a few attributes HTML spells in lower case. */
const ATTR_NAMES: Record<string, string> = { colspan: 'colSpan', rowspan: 'rowSpan', tabindex: 'tabIndex', for: 'htmlFor', viewbox: 'viewBox', spellcheck: 'spellCheck', readonly: 'readOnly' }

/** The element's attributes from its identity, for React. */
function identityProps(h: HtmlIdentity | undefined, extraStyle: React.CSSProperties = {}, extraClass = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(h?.attrs ?? {})) out[ATTR_NAMES[k.toLowerCase()] ?? k] = v
  const cls = [...(h?.classes ?? []), extraClass].filter((x) => x !== '').join(' ')
  if (cls) out['className'] = cls
  if (h?.id) out['id'] = h.id
  const style = { ...extraStyle, ...reactStyle(h?.style ?? {}) }
  if (Object.keys(style).length > 0) out['style'] = style
  return out
}

/** Frame elements keep their inline style, except what would move or scale the slide. */
const frameStyle = (h: HtmlIdentity): HtmlIdentity => {
  if (!h.style) return h
  const style = Object.fromEntries(Object.entries(h.style).filter(([k]) => !/^(transform|translate|scale|zoom|rotate|margin|padding|width|height|position|left|top|right|bottom|inset|overflow)/.test(k)))
  return { ...h, style }
}

export function HtmlSlide(props: {
  deck: Deck
  slide: Slide
  state: HtmlDrawState
  /** Pause CSS animations (View > Pause Animations while editing). */
  paused?: boolean
  hostRef?: (el: HTMLDivElement | null) => void
  /** Called once the slide's elements are in the shadow root (one step after the host itself is drawn). */
  onDrawn?: () => void
  hostProps?: React.HTMLAttributes<HTMLDivElement>
}): React.JSX.Element {
  const { deck, slide, state } = props
  const assetUrl = useAssetUrl()
  const host = useRef<HTMLDivElement | null>(null)
  const [shadow, setShadow] = useState<ShadowRoot | null>(null)
  useLayoutEffect(() => {
    const h = host.current
    if (h) setShadow(h.shadowRoot ?? h.attachShadow({ mode: 'open' }))
  }, [])

  const onDrawn = props.onDrawn
  useLayoutEffect(() => {
    if (shadow) onDrawn?.()
  }, [shadow, onDrawn])

  useDocCss(deck, assetUrl)
  // The slide being edited shows a class style before it is saved (Class styles, "Change all").
  const preview = useClassPreview()
  const shownCss = (state.editing ? preview?.css : null) ?? deck.styles?.css ?? ''
  const deckCss = useMemo(() => withAssetUrls(shownCss, assetUrl), [shownCss, assetUrl])
  const fix = fixCss(deck)
  const extra = extraCss(deck)
  useLayoutEffect(() => {
    if (!shadow) return
    shadow.adoptedStyleSheets = [sheetFor(katexCss()), sheetFor(deckCss), sheetFor(fix), sheetFor(extra)]
  }, [shadow, deckCss, fix, extra])

  const chain = deck.frames?.find((f) => f.id === slide.frame)?.chain ?? deck.frames?.[0]?.chain ?? defaultChain
  const inner = <SlideBody slide={slide} />
  /**
   * React treats a portal as part of the tree it was written in, so a press inside the shadow root would
   * reach the stage's own handlers (which would start a selection box). The outermost element stops it;
   * the editor's layer listens to the real events on the host instead.
   */
  const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
  const stopAll = state.editing ? { onPointerDown: stop, onPointerUp: stop, onPointerMove: stop, onClick: stop, onDoubleClick: stop, onContextMenu: stop, onKeyDown: stop } : {}
  // The frame from the outside in: <html> and <body> become divs with the classes the rewritten CSS looks for.
  // A slide's own background (reveal's data-background-color, or one set in Properties) goes on the innermost
  // frame element: it is the size of the slide and is painted over the rest of the frame, as reveal's layer is.
  const ownBackground = slide.background.kind !== 'theme' ? backgroundCss(slide.background, deck.theme, assetUrl) : null
  const framed = [...chain].reverse().reduce<React.ReactNode>((children, h, i) => {
    const depth = chain.length - 1 - i
    const tag = h.tag === 'html' || h.tag === 'body' || !h.tag ? 'div' : h.tag
    const own = h.tag === 'html' ? 'ss-html' : h.tag === 'body' ? 'ss-body' : ''
    const fh = frameStyle(h)
    const withBg = i === 0 && ownBackground ? { ...fh, style: { ...(fh.style ?? {}), background: ownBackground } } : fh
    return (
      <Element tag={tag} props={{ ...identityProps(withBg, {}, [own, 'ss-frame', depth === 0 && h.tag !== 'html' ? 'ss-html' : '', props.paused ? 'ss-paused' : ''].filter(Boolean).join(' ')), ...(i === chain.length - 1 ? stopAll : {}) }}>
        {children}
      </Element>
    )
  }, inner)

  return (
    <div
      className="html-host"
      ref={(el) => {
        host.current = el
        props.hostRef?.(el)
      }}
      {...props.hostProps}
    >
      {shadow && createPortal(<DrawState.Provider value={state}>{framed}</DrawState.Provider>, shadow)}
    </div>
  )
}

/** A slide's root element with its objects (or its objects alone): what sits inside the frame. Also drawn as markup for the exported page. */
export function SlideBody({ slide, rootAttrs = {} }: { slide: Slide; rootAttrs?: Record<string, string> }): React.JSX.Element {
  const objects = slide.components.filter(drawnAsHtml)
  const root = slide.root
  return root ? (
    <Element
      tag={root.html.tag ?? 'section'}
      props={{
        ...identityProps(root.html, {
          ['--ss-x' as string]: `${root.box.x}px`,
          ['--ss-y' as string]: `${root.box.y}px`,
          ['--ss-w' as string]: `${root.box.w}px`,
          ['--ss-h' as string]: `${root.box.h}px`,
          ...(root.display ? { ['--ss-display' as string]: root.display } : {})
        }),
        'data-ss-root': '',
        ...(root.display ? { 'data-ss-display': '' } : {}),
        ...rootAttrs
      }}
    >
      {objects.map((c) => (
        <Obj key={c.id} c={c} parent={root.arrange} />
      ))}
    </Element>
  ) : (
    <>
      {objects.map((c) => (
        <Obj key={c.id} c={c} parent="free" />
      ))}
    </>
  )
}

/** "fill: red; stroke-width: 2" as a React style object. */
function cssTextToReact(text: string): React.CSSProperties {
  const out: Record<string, string> = {}
  for (const part of text.split(';')) {
    const at = part.indexOf(':')
    if (at < 0) continue
    const k = part.slice(0, at).trim()
    if (k) out[k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_m, ch: string) => ch.toUpperCase())] = part.slice(at + 1).trim()
  }
  return out
}

function Element({ tag, props, children }: { tag: string; props: Record<string, unknown>; children?: React.ReactNode }): React.JSX.Element {
  const Tag = tag as 'div'
  return VOID_TAGS.has(tag) ? <Tag {...props} /> : <Tag {...props}>{children}</Tag>
}

/** Where the object goes and whether it shows, as attributes and style. */
function placement(c: Component, parent: Arrange, state: HtmlDrawState): { style: React.CSSProperties; attrs: Record<string, string> } {
  const style: React.CSSProperties = {}
  const attrs: Record<string, string> = { 'data-ss-id': c.id }
  if (parent === 'free' && c.type !== 'line') {
    // In a free container the object sits at its x/y, as SciStage's own objects do.
    Object.assign(style, { position: 'absolute', left: c.layout.x, top: c.layout.y, width: c.layout.w, height: c.layout.h })
    attrs['data-ss-free'] = ''
  }
  const moved = parent === 'flow' ? state.offsets?.[c.id] : undefined
  if (moved) style.translate = `${moved.x}px ${moved.y}px`
  if (c.type !== 'line' && c.rotation !== 0) style.rotate = `${c.rotation}deg`
  // Hidden keeps its space, as fragments do, so the rest of a flow layout does not move.
  const notYet = state.hidden?.includes(c.id) ?? false
  const ghost = state.ghosts?.ids.includes(c.id) ?? false
  if (notYet || (state.editing && c.hidden) || (ghost && state.ghosts!.hide)) attrs['data-ss-hidden'] = ''
  else if (ghost) attrs['data-ss-later'] = ''
  else if (state.waiting?.includes(c.id)) attrs['data-ss-waiting'] = ''
  return { style, attrs }
}

function Obj({ c, parent }: { c: Component; parent: Arrange }): React.JSX.Element | null {
  const state = useContext(DrawState)
  const assetUrl = useAssetUrl()
  const { style, attrs } = placement(c, parent, state)
  const p = { ...identityProps(c.html, style), ...attrs }
  const tag = c.html?.tag ?? DEFAULT_TAG[c.type] ?? 'div'
  switch (c.type) {
    case 'text':
      if (state.editingId === c.id && state.renderEditor) return <EditingText c={c} tag={tag} props={p} render={state.renderEditor} />
      return (
        <Element tag={tag} props={p}>
          {/* Only a text shown one paragraph per click gets its paragraphs numbered: a mark is an extra element around plain words, and the deck's CSS counts and styles children. */}
          <TextContent content={c.props.content} tag={tag} shown={c.props.reveal === 'paragraphs' ? (state.paragraphs?.[c.id] ?? c.props.content.length) : undefined} />
        </Element>
      )
    case 'latex':
      return <Element tag={tag} props={{ ...p, dangerouslySetInnerHTML: { __html: katex.renderToString(c.props.latex, { displayMode: true, throwOnError: false, trust: false, output: 'html' }) } }} />
    case 'image':
      return <Element tag="img" props={{ ...p, src: assetUrl(c.props.src), alt: c.props.alt, draggable: false }} />
    case 'video':
      return (
        <Element
          tag="video"
          props={{
            ...p,
            src: assetUrl(c.props.src),
            poster: c.props.poster ? assetUrl(c.props.poster) : undefined,
            muted: c.props.muted || !state.playVideos,
            loop: c.props.loop,
            autoPlay: state.playVideos && c.props.autoplay,
            playsInline: true,
            preload: 'metadata',
            controls: state.playVideos && c.props.controls === 'always'
          }}
        />
      )
    case 'group':
      return (
        <Element tag={tag} props={{ ...p, ...(c.props?.arrange !== 'flow' ? { 'data-ss-freebox': '' } : {}) }}>
          {c.children.filter((k) => k.type !== 'shape' && k.type !== 'line').map((k) => (
            <Obj key={k.id} c={k} parent={c.props?.arrange ?? 'free'} />
          ))}
        </Element>
      )
    case 'html':
      return <HtmlBlock c={c} tag={tag} props={p} assetUrl={assetUrl} />
    case 'vector':
      return <Vector c={c} props={p} assetUrl={assetUrl} />
    case 'table':
      return <Table c={c} props={p} />
    case 'canvas':
      return <Canvas c={c} props={p} poster={c.props.poster ? assetUrl(c.props.poster) : null} />
    case 'shape':
    case 'line':
      // Drawn by the stage, as SciStage's own objects.
      return null
  }
}

// ---- text ------------------------------------------------------------------------

/** One paragraph's words. */
function Runs({ p }: { p: Paragraph }): React.JSX.Element {
  const theme = useTheme()
  return (
    <>
      {p.runs.map((r, j) => (
        <RunView key={j} r={r} theme={theme} />
      ))}
    </>
  )
}

/** A paragraph that has its own element (li.done, p.lead). */
function ParaElement({ p, tag, mark, children }: { p: Paragraph; tag: string; mark?: Record<string, string>; children?: React.ReactNode }): React.JSX.Element {
  return (
    <Element tag={p.html?.tag ?? tag} props={{ ...identityProps(p.html), ...mark }}>
      <Runs p={p} />
      {children}
    </Element>
  )
}

/** A paragraph that is plain runs: nothing around it, unless it has to be found again (one by one). */
function Para({ mark, children }: { mark: Record<string, string> | undefined; children: React.ReactNode }): React.JSX.Element {
  return mark ? (
    <span style={{ display: 'contents' }} {...mark}>
      {children}
    </span>
  ) : (
    <>{children}</>
  )
}

/**
 * The words of a text object inside its element:
 * - in ul/ol, each paragraph is an li (its classes kept), deeper levels as nested lists;
 * - in pre, paragraphs are lines;
 * - otherwise paragraphs with their own element are drawn as it, the others are joined by line breaks.
 *
 * `shown` is given for a text object of its own: each paragraph then carries its number (the animations find
 * it by that), and the paragraphs from `shown` on are hidden in place.
 */
export function TextContent({ content, tag, shown }: { content: RichText; tag: string; shown?: number }): React.JSX.Element {
  const mark = (p: Paragraph): Record<string, string> | undefined => {
    if (shown === undefined) return undefined
    const i = content.indexOf(p)
    return { 'data-ss-para': String(i), ...(i >= shown ? { 'data-ss-hidden': '' } : {}) }
  }
  if (tag === 'ul' || tag === 'ol') return <ListItems paras={content} level={0} listTag={tag} mark={mark} />
  if (tag === 'pre') {
    return (
      <>
        {content.map((p, i) => (
          <span key={i} {...mark(p)}>
            {i > 0 && '\n'}
            <Runs p={p} />
          </span>
        ))}
      </>
    )
  }
  return (
    <>
      {content.map((p, i) =>
        p.html ? (
          <ParaElement key={i} p={p} tag="p" mark={mark(p)} />
        ) : (
          // No wrapper element: the deck's CSS counts children (span:first-child, span:last-child).
          // Only a text that shows its paragraphs one by one needs one, to bring each in on its click.
          <Para key={i} mark={mark(p)}>
            {i > 0 && !content[i - 1]!.html && <br />}
            <Runs p={p} />
          </Para>
        )
      )}
    </>
  )
}

/** List items from the paragraphs at this level; a deeper paragraph starts a list inside the item before it. */
function ListItems({ paras, level, listTag, mark }: { paras: Paragraph[]; level: number; listTag: string; mark: (p: Paragraph) => Record<string, string> | undefined }): React.JSX.Element {
  const items: { p: Paragraph; deeper: Paragraph[] }[] = []
  for (const p of paras) {
    if (p.level > level && items.length > 0) items.at(-1)!.deeper.push(p)
    else items.push({ p, deeper: [] })
  }
  return (
    <>
      {items.map(({ p, deeper }, i) => (
        <ParaElement key={i} p={p} tag="li" mark={mark(p)}>
          {deeper.length > 0 && (
            <Element tag={listTag} props={{}}>
              <ListItems paras={deeper} level={level + 1} listTag={listTag} mark={mark} />
            </Element>
          )}
        </ParaElement>
      ))}
    </>
  )
}

/** The text element while its words are edited: the editor is mounted in it, so the deck's CSS applies while typing. */
function EditingText({ c, tag, props, render }: { c: TextComponent; tag: string; props: Record<string, unknown>; render: NonNullable<HtmlDrawState['renderEditor']> }): React.JSX.Element {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const Tag = tag as 'div'
  return (
    <Tag {...props} ref={setEl} data-ss-editing="">
      {el && render(c, el)}
    </Tag>
  )
}

// ---- html, vector, table, canvas ------------------------------------------------------

function HtmlBlock({ c, tag, props, assetUrl }: { c: HtmlComponent; tag: string; props: Record<string, unknown>; assetUrl: (s: string) => string }): React.JSX.Element {
  const html = useMemo(() => drawableHtml(c.props.code, assetUrl), [c.props.code, assetUrl])
  if (c.props.poster) {
    return (
      <Element tag={tag} props={props}>
        <img src={assetUrl(c.props.poster)} alt="" draggable={false} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }} />
      </Element>
    )
  }
  return <Element tag={tag} props={{ ...props, dangerouslySetInnerHTML: { __html: html } }} />
}

/** An inline SVG: the <svg> element itself, with the attributes of its markup, so CSS matches it as before. */
function Vector({ c, props, assetUrl }: { c: VectorComponent; props: Record<string, unknown>; assetUrl: (s: string) => string }): React.JSX.Element {
  const ref = useRef<SVGSVGElement>(null)
  const svg = useMemo(() => drawableSvg(c.props.svg, assetUrl), [c.props.svg, assetUrl])
  const { style, className, ...rest } = props as { style?: React.CSSProperties; className?: string }
  const isStatic = useContext(DrawState).static === true
  useLayoutEffect(() => {
    const el = ref.current
    if (isStatic || !el || !svg) return
    for (const [k, v] of svg.attrs) {
      // The identity's classes and style win over the markup's own.
      if (k === 'class' && className) continue
      el.setAttribute(k, v)
    }
    if (className) el.setAttribute('class', className)
    if (style) for (const [k, v] of Object.entries(style)) el.style.setProperty(k.startsWith('--') ? k : k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), typeof v === 'number' && !/^(opacity|zIndex|flex|order)/.test(k) ? `${v}px` : String(v))
  })
  if (isStatic) {
    // No effect runs in markup: the markup's own attributes are written as they are, under the identity's.
    const own = Object.fromEntries((svg?.attrs ?? []).filter(([k]) => k !== 'class' && k !== 'style' && !(k in rest)))
    const ownStyle = svg?.attrs.find(([k]) => k === 'style')?.[1]
    return <svg {...own} {...rest} className={className ?? svg?.attrs.find(([k]) => k === 'class')?.[1]} style={ownStyle || style ? { ...(ownStyle ? cssTextToReact(ownStyle) : {}), ...(style ?? {}) } : undefined} dangerouslySetInnerHTML={{ __html: svg?.inner ?? '' }} />
  }
  return <svg ref={ref} {...rest} dangerouslySetInnerHTML={{ __html: svg?.inner ?? '' }} />
}

function Table({ c, props }: { c: TableComponent; props: Record<string, unknown> }): React.JSX.Element {
  // Rows are grouped into thead, tbody and tfoot in the order they come.
  const parts: { part: 'head' | 'body' | 'foot'; rows: TableComponent['props']['rows'] }[] = []
  for (const r of c.props.rows) {
    if (parts.at(-1)?.part === r.part) parts.at(-1)!.rows.push(r)
    else parts.push({ part: r.part, rows: [r] })
  }
  const PART = { head: 'thead', body: 'tbody', foot: 'tfoot' } as const
  return (
    <Element tag="table" props={props}>
      {parts.map((g, i) => (
        <Element key={i} tag={PART[g.part]} props={{}}>
          {g.rows.map((r, j) => (
            <Element key={j} tag="tr" props={{ ...identityProps(r.html), 'data-ss-row': String(c.props.rows.indexOf(r)) }}>
              {r.cells.map((cell, k) => (
                <Element key={k} tag={cell.html?.tag ?? (g.part === 'head' ? 'th' : 'td')} props={{ ...identityProps(cell.html), 'data-ss-cell': String(k) }}>
                  <TextContent content={cell.content} tag="td" />
                </Element>
              ))}
            </Element>
          ))}
        </Element>
      ))}
    </Element>
  )
}

/** A real <canvas>, so the deck's CSS sizes it as before, with the poster painted on it. The code that draws it runs only in the show (I3). */
function Canvas({ c, props, poster }: { c: CanvasComponent; props: Record<string, unknown>; poster: string | null }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  // In markup the poster is named, and the exported page's player paints it.
  const named = useContext(DrawState).static && poster ? { 'data-ss-poster': poster } : {}
  useEffect(() => {
    const el = ref.current
    if (!el || !poster) return
    const img = new Image()
    let live = true
    img.onload = () => {
      if (!live) return
      const ctx = el.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, el.width, el.height)
      ctx.drawImage(img, 0, 0, el.width, el.height)
    }
    img.src = poster
    return () => {
      live = false
    }
  }, [poster, c.props.width, c.props.height])
  return <canvas ref={ref} {...props} {...named} width={c.props.width ?? 300} height={c.props.height ?? 150} />
}

const ISOLATED_CSS = `:host { all: initial; display: block; width: 100%; height: 100%; overflow: hidden; }
:host > [data-ss-id] { display: block; width: 100%; height: 100%; box-sizing: border-box; }
:host > table[data-ss-id] { display: table; border-collapse: collapse; }
:host > table td, :host > table th { border: 1px solid currentColor; padding: 6px 10px; }`

/**
 * An html, vector, table or canvas object that is SciStage's own (made by hand or by an AI, without HTML
 * identity), drawn in its box. In a shadow root of its own, so a <style> in an HTML block stays inside it.
 */
export function IsolatedObject({ c, state }: { c: Component; state: HtmlDrawState }): React.JSX.Element {
  const host = useRef<HTMLDivElement | null>(null)
  const [shadow, setShadow] = useState<ShadowRoot | null>(null)
  useLayoutEffect(() => {
    const h = host.current
    if (!h) return
    const sh = h.shadowRoot ?? h.attachShadow({ mode: 'open' })
    sh.adoptedStyleSheets = [sheetFor(katexCss()), sheetFor(ISOLATED_CSS)]
    setShadow(sh)
  }, [])
  return (
    <div ref={host} className="html-isolated" style={{ width: '100%', height: '100%' }}>
      {shadow && createPortal(<DrawState.Provider value={state}><Obj c={c} parent="flow" /></DrawState.Provider>, shadow)}
    </div>
  )
}
