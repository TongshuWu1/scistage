/**
 * Spec I2, the mapping half of the HTML deck importer: a captured deck (htmlCapture.ts) becomes a format 5
 * deck of SciStage objects that keep their HTML identity (spec I 3, 6.4, 6.5).
 *
 * Everything is decided on the captured tree and the computed styles the capture measured, so this runs
 * without a DOM: in the main process and in unit tests. What is not understood becomes an html block,
 * kept exactly, so nothing is ever lost; the report says how much of each kind there is.
 */
import { SCHEMA_VERSION, Deck, type Component, type Slide } from './schema'
import type { Paragraph, RichText, Run } from './richtext'
import { isCssProperty, isKeptAttr, tidyIdentity, type HtmlIdentity, type SpanMark } from './html'
import { CLEAN_LIGHT } from './theme'
import { DEFAULT_CONTROLS, DEFAULT_FOOTER } from './controls'
import { parseCss } from './css'
import type { CapturedDeck, CapturedElement, CapturedElementNode, CapturedNode, CapturedSlide } from './htmlCapture'
import { currentFragmentStyler, nameOf, stepsToBeats, type StepPlace } from './htmlSteps'
import { clicksToTriggers } from './htmlClicks'
import { DEMO_ADAPTER_NOTE, deckCodeFrom, demoAdapter, type DroppedScript } from './deckCode'

// ---- the report -------------------------------------------------------------------

export interface MappingReport {
  /** Objects by kind, over all slides. */
  objects: Record<string, number>
  /** Objects edited by clicking (text, images, math, tables, groups) vs kept as HTML or code. */
  editable: number
  keptAsHtml: number
  /** Why things became html blocks, with how often. */
  htmlBecause: Record<string, number>
  /** Per object kept as HTML, why (the same words as htmlBecause). */
  htmlWhy: Record<string, string>
  /** Elements the deck's code made, kept as html blocks (they show what the code drew). */
  madeByCode: number
  /** Sections found, by name. */
  sections: string[]
  /** What 6.4 says to map and this importer leaves for later, with a reason. */
  notMapped: string[]
  /** The recorded presses of Next as clicks (spec I 8): how many clicks and animations, and what was left out, by reason. */
  clicks: { beats: number; animations: number; left: string[]; interactions: string[]; /** Clicks on elements that became click triggers (spec A3 6). */ triggers: number }
  /** The deck's scripts (spec I 7.1): how many are kept to run in the slide show, and which were left out and why. */
  /** `added`: what SciStage added to the deck's code, one line each (a known pattern adapted, spec I 7.2). */
  code: { kept: number; data: number; dropped: DroppedScript[]; added?: string[] }
}

// ---- small pieces -------------------------------------------------------------------

const ASSET = /^assets\/[A-Za-z0-9._-]+$/
const isAsset = (v: string | undefined): v is string => v !== undefined && ASSET.test(v)

const CLASS_OK = /^[^\s"'<>]+$/
const ID_OK = /^[^\s"'<>]+$/
const TAG_OK = /^[a-z][a-z0-9-]*$/

/** Parse an inline style attribute into properties, dropping anything the model would refuse. */
export function parseStyle(text: string | undefined): Record<string, string> | undefined {
  if (!text) return undefined
  const out: Record<string, string> = {}
  let depth = 0
  let quote = ''
  let cur = ''
  const parts: string[] = []
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ';' && depth === 0) {
      parts.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  parts.push(cur)
  for (const part of parts) {
    const colon = part.indexOf(':')
    if (colon < 0) continue
    const prop = part.slice(0, colon).trim()
    const key = prop.startsWith('--') ? prop : prop.toLowerCase()
    const value = part.slice(colon + 1).trim()
    if (!key || !value || !isCssProperty(key)) continue
    if (/[;{}]/.test(value.replace(/"[^"]*"|'[^']*'/g, ''))) continue
    out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** The element's identity from its captured attributes (classes, id, kept attributes, inline style). */
export function identityOf(node: { tag: string; attrs: Record<string, string> }, tag = node.tag): HtmlIdentity {
  const attrs: Record<string, string> = {}
  for (const [k, v] of Object.entries(node.attrs)) {
    const n = k.toLowerCase()
    if (n.startsWith('data-ss-') || n === 'class' || n === 'id' || n === 'style') continue
    if (isKeptAttr(n)) attrs[n] = v
  }
  const classes = (node.attrs['class'] ?? '').split(/\s+/).filter((c) => c !== '' && CLASS_OK.test(c))
  const id = node.attrs['id']
  return tidyIdentity({
    ...(TAG_OK.test(tag) ? { tag } : {}),
    classes,
    ...(id && ID_OK.test(id) ? { id } : {}),
    attrs,
    style: parseStyle(node.attrs['style'])
  })
}

const VOID = new Set(['img', 'br', 'hr', 'input', 'wbr', 'area', 'col', 'embed', 'source', 'track', 'meta', 'link'])
const escText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** A captured node back as HTML, the way the browser wrote it. Our own data-ss-* attributes are left out. */
export function serialize(n: CapturedNode): string {
  if (typeof n === 'string') return escText(n)
  if (n.outer !== undefined) return n.outer
  const attrs = Object.entries(n.attrs)
    .filter(([k]) => !k.startsWith('data-ss-'))
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join('')
  if (VOID.has(n.tag)) return `<${n.tag}${attrs}>`
  return `<${n.tag}${attrs}>${n.children.map(serialize).join('')}</${n.tag}>`
}
const innerHtml = (n: CapturedElementNode): string => (n.outer !== undefined ? '' : n.children.map(serialize).join(''))

const textOf = (n: CapturedNode): string => (typeof n === 'string' ? n : n.children.map(textOf).join(''))
const classesOf = (n: CapturedElementNode): string[] => (n.attrs['class'] ?? '').split(/\s+/).filter(Boolean)
const hasClass = (n: CapturedElementNode, c: string): boolean => classesOf(n).includes(c)
const elementsOf = (n: CapturedElementNode): CapturedElementNode[] => n.children.filter((c): c is CapturedElementNode => typeof c !== 'string')
const DROP = new Set(['script', 'style', 'template', 'noscript', 'link', 'meta'])

/** KaTeX output: the element that holds it, inline (.katex) or display (.katex-display). */
const isKatex = (n: CapturedElementNode): boolean => hasClass(n, 'katex') || hasClass(n, 'katex-display')
/** The LaTeX KaTeX wrote down next to what it drew. */
function texOf(n: CapturedElementNode): string | null {
  if (n.tag === 'annotation' && n.attrs['encoding'] === 'application/x-tex') return textOf(n).trim()
  for (const c of elementsOf(n)) {
    const t = texOf(c)
    if (t !== null) return t
  }
  return null
}

/** Not text: these are objects of their own, never part of a line of text. */
const REPLACED = new Set(['img', 'svg', 'video', 'audio', 'canvas', 'iframe', 'embed', 'object', 'input', 'button', 'select', 'textarea', 'table', 'picture'])
/** Plain marks: b, i, sub, sup… with no class, style or id are marks of the run, not spans. */
const PLAIN_MARK: Record<string, 'bold' | 'italic' | 'underline' | 'strike' | 'subscript' | 'superscript'> = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', s: 'strike', del: 'strike', strike: 'strike', sub: 'subscript', sup: 'superscript' }

class Fallback extends Error {}

// ---- the mapper ------------------------------------------------------------------------

interface Ctx {
  slide: CapturedSlide
  byPath: Map<string, CapturedElement>
  next: () => string
  report: MappingReport
  /** Mark tags that SciStage draws as another tag (b as strong) and that the deck's CSS styles by name. */
  styledTags: Set<string>
  /** What each element path became, for turning the recorded presses into clicks (htmlSteps.ts). */
  places: Map<string, StepPlace>
  /** Re-import of a SciStage export (spec I 9): an element's data-ss-id becomes its object's id. */
  ownIds?: boolean
  /** Ids already given in this deck (and, on a re-import, every id of the exported deck), never given twice. */
  used: Set<string>
}

/** SciStage draws these marks with another element (RunView: strong, em, s). */
const DRAWN_AS: Record<string, string> = { b: 'strong', i: 'em', del: 's', strike: 's' }

/**
 * The mark tags the deck's CSS names in a selector (`.but b`, `i.note`), among those SciStage would draw as
 * another element. Such a mark stays a styled span with its own tag, so the rule still reaches it.
 */
export function styledMarkTags(css: string): Set<string> {
  const out = new Set<string>()
  const preludes = [...css.matchAll(/([^{};]+)\{/g)].map((m) => m[1]!).filter((p) => !p.trim().startsWith('@'))
  for (const tag of Object.keys(DRAWN_AS)) {
    const re = new RegExp(`(^|[\\s>+~,(])${tag}(?=$|[\\s.:#\\[>+~,)])`)
    if (preludes.some((p) => re.test(p.trim()))) out.add(tag)
  }
  return out
}

const BLOCKISH = (d: string | undefined): boolean => d !== undefined && !d.startsWith('inline') && d !== 'contents' && d !== 'none'

/** Is this child part of a line of text (an inline element), as the page drew it? */
function isInline(ctx: Ctx, n: CapturedElementNode): boolean {
  if (REPLACED.has(n.tag) || DROP.has(n.tag)) return false
  if (isKatex(n)) return !hasClass(n, 'katex-display')
  if (n.tag === 'br') return true
  const d = ctx.byPath.get(n.path)?.display
  if (d === undefined) return ['span', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'small', 'code', 'a', 'mark', 'kbd', 'abbr', 'q', 'cite', 'var', 'samp', 'time'].includes(n.tag)
  return !BLOCKISH(d)
}

/** The words of an element whose children are all inline, as paragraphs of runs (spec I 3.5). */
function inlineParagraphs(ctx: Ctx, n: CapturedElementNode, pre: boolean): RichText {
  const paras: Paragraph[] = [{ type: 'p', list: null, level: 0, runs: [] }]
  const push = (r: Run): void => void paras.at(-1)!.runs.push(r)
  const walk = (node: CapturedNode, marks: Partial<Run>, span: SpanMark | undefined): void => {
    if (typeof node === 'string') {
      if (pre) {
        const lines = node.split('\n')
        lines.forEach((line, i) => {
          if (i > 0) paras.push({ type: 'p', list: null, level: 0, runs: [] })
          if (line !== '' || span) push({ text: line, ...marks, ...(span ? { span } : {}) } as Run)
        })
      } else {
        // Only HTML's own white space folds: no-break, en and em spaces are the author's and stay.
        const text = node.replace(/[ \t\n\r\f]+/g, ' ')
        if (text !== '') push({ text, ...marks, ...(span ? { span } : {}) } as Run)
      }
      return
    }
    if (DROP.has(node.tag)) return
    if (node.tag === 'br') {
      paras.push({ type: 'p', list: null, level: 0, runs: [] })
      return
    }
    if (isKatex(node)) {
      const tex = texOf(node)
      if (tex === null) throw new Fallback('math without its LaTeX')
      push({ math: tex })
      return
    }
    if (!isInline(ctx, node)) throw new Fallback('a picture or a box inside a line of text')
    // A run is either subscript or superscript, one level deep: nested ones (a_{H-1}) keep their exact look as HTML.
    if ((node.tag === 'sub' || node.tag === 'sup') && ((marks as { subscript?: true }).subscript || (marks as { superscript?: true }).superscript || span?.tag === 'sub' || span?.tag === 'sup')) throw new Fallback('nested sub/superscript')
    const plain = PLAIN_MARK[node.tag]
    const bare = !node.attrs['class'] && !node.attrs['style'] && !node.attrs['id']
    if (plain && bare && !ctx.styledTags.has(node.tag)) {
      for (const c of node.children) walk(c, { ...marks, [plain]: true }, span)
      return
    }
    if (node.tag === 'a' && bare && node.attrs['href'] && /^(https?:|mailto:|#)/.test(node.attrs['href'])) {
      for (const c of node.children) walk(c, { ...marks, link: node.attrs['href'] }, span)
      return
    }
    // Anything else is a styled span. A run holds one span, so a span inside a span cannot be kept.
    if (span) throw new Fallback('a styled span inside another')
    const id = identityOf(node)
    const mark: SpanMark = { tag: TAG_OK.test(node.tag) ? node.tag : 'span', ...(id.classes ? { classes: id.classes } : {}), ...(id.style ? { style: id.style } : {}), ...(id.id ? { id: id.id } : {}) }
    if (node.tag === 'a' && node.attrs['href'] && /^(https?:|mailto:|#)/.test(node.attrs['href'])) marks = { ...marks, link: node.attrs['href'] }
    const before = paras.at(-1)!.runs.length
    for (const c of node.children) walk(c, marks, mark)
    // An empty span is kept (spec I, spike finding 2): the deck's CSS may draw it as a dot or a bar.
    if (paras.at(-1)!.runs.length === before) push({ text: '', ...marks, span: mark } as Run)
  }
  for (const c of n.children) walk(c, {}, undefined)
  if (!pre) {
    // Spaces at the start and end of a line do not show in HTML.
    for (const p of paras) {
      const first = p.runs[0]
      if (first && 'text' in first) first.text = first.text.replace(/^ /, '')
      const last = p.runs.at(-1)
      if (last && 'text' in last) last.text = last.text.replace(/ $/, '')
      p.runs = p.runs.filter((r) => !('text' in r) || r.text !== '' || r.span !== undefined)
    }
  }
  return paras
}

function box(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }): { x: number; y: number; w: number; h: number } {
  const e = ctx.byPath.get(n.path)
  if (!e) return { x: 0, y: 0, w: 1, h: 1 }
  const r = (v: number): number => Math.round(v * 10) / 10
  return { x: r(e.x - parent.x), y: r(e.y - parent.y), w: Math.max(1, r(e.w)), h: Math.max(1, r(e.h)) }
}
const originOf = (ctx: Ctx, n: CapturedElementNode): { x: number; y: number } => {
  const e = ctx.byPath.get(n.path)
  return e ? { x: e.x, y: e.y } : { x: 0, y: 0 }
}

function base(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }, tag = n.tag): { id: string; layout: { x: number; y: number; w: number; h: number }; html: HtmlIdentity } {
  const own = ctx.ownIds ? n.attrs['data-ss-id'] : undefined
  const id = own && /^[A-Za-z0-9_-]{1,64}$/.test(own) && !ctx.used.has(own) ? own : ctx.next()
  ctx.used.add(id)
  const b = { id, layout: box(ctx, n, parent), html: identityOf(n, tag) }
  ctx.places.set(n.path, { kind: 'object', id: b.id, classes: b.html.classes ?? [] })
  return b
}

/** The attribute on an object the deck's code made (spec I 9): the exported page shows it without script, and drops it before the code runs. */
export const MADE_BY_CODE = 'data-ss-made-by-code'

function htmlBlock(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }, why: string, poster?: string): Component {
  ctx.report.htmlBecause[why] = (ctx.report.htmlBecause[why] ?? 0) + 1
  const b = base(ctx, n, parent)
  ctx.report.htmlWhy[b.id] = why
  // An element that cannot hold children (img, input) is kept whole inside a box of its own.
  const code = VOID.has(n.tag) || n.tag === 'svg' ? serialize(n) : innerHtml(n)
  if (poster) {
    // Drawn as its picture: a div that keeps the element's classes, id and style (so it sits and sizes as the
    // original did), with the picture filling it. An iframe or video cannot show a picture inside itself.
    const own = identityOf(n, 'div')
    return { ...b, html: tidyIdentity({ ...own, attrs: { ...(own.attrs ?? {}), 'data-ss-kept': n.tag } }), type: 'html', props: { code: '', poster } } as Component
  }
  const html = VOID.has(n.tag) || n.tag === 'svg' ? tidyIdentity({ tag: 'div', attrs: { 'data-ss-kept': n.tag } }) : b.html
  // Kept whole inside a box: its classes are in the code, not on the object, so class changes cannot be shown.
  if (html !== b.html) ctx.places.set(n.path, { kind: 'object', id: b.id, classes: [], fixedClasses: true })
  return { ...b, html, type: 'html', props: { code } } as Component
}

function textObject(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }, content: RichText): Component {
  const e = ctx.byPath.get(n.path)
  const weight = e?.fontWeight ?? 400
  return {
    ...base(ctx, n, parent),
    type: 'text',
    props: {
      content,
      fontSize: Math.max(1, Math.round(e?.fontSize ?? 16)),
      bold: weight >= 700,
      ...(weight !== 400 && weight !== 700 ? { weight: Math.min(900, Math.max(100, Math.round(weight / 100) * 100)) } : {}),
      ...(e?.color ? { color: e.color } : {})
    }
  } as Component
}

/** A list (ul/ol) as text with list paragraphs, the li classes kept. */
function listObject(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }): Component {
  const paras: Paragraph[] = []
  const itemPaths: string[] = []
  const list = n.tag === 'ol' ? 'number' : 'bullet'
  const items = (l: CapturedElementNode, level: number): void => {
    for (const c of l.children) {
      if (typeof c === 'string') {
        if (c.trim() !== '') throw new Fallback('text directly in a list')
        continue
      }
      if (DROP.has(c.tag)) continue
      if (c.tag !== 'li') throw new Fallback('a list with something other than items')
      const own: CapturedElementNode = { ...c, children: c.children.filter((k) => typeof k === 'string' || (k.tag !== 'ul' && k.tag !== 'ol')) }
      const nested = c.children.filter((k): k is CapturedElementNode => typeof k !== 'string' && (k.tag === 'ul' || k.tag === 'ol'))
      if (elementsOf(own).some((k) => !isInline(ctx, k))) throw new Fallback('a list item with boxes inside')
      const runs = inlineParagraphs(ctx, own, false)
      if (runs.length > 1) throw new Fallback('a line break inside a list item')
      const id = identityOf(c, 'li')
      paras.push({ type: 'p', list, level: Math.min(4, level), runs: runs[0]?.runs ?? [], ...(Object.keys(id).length > 1 ? { html: id } : {}) })
      itemPaths.push(c.path)
      if (level >= 4 && nested.length > 0) throw new Fallback('a list nested too deep')
      for (const k of nested) items(k, level + 1)
    }
  }
  items(n, 0)
  const text = textObject(ctx, n, parent, paras)
  itemPaths.forEach((p, index) => ctx.places.set(p, { kind: 'paragraph', owner: text.id, index, of: itemPaths.length }))
  return text
}

function tableObject(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }): Component {
  const rows: { html?: HtmlIdentity; part: 'head' | 'body' | 'foot'; cells: { html?: HtmlIdentity; content: RichText }[] }[] = []
  const partOf: Record<string, 'head' | 'body' | 'foot'> = { thead: 'head', tbody: 'body', tfoot: 'foot' }
  const addRow = (tr: CapturedElementNode, part: 'head' | 'body' | 'foot'): void => {
    const cells = elementsOf(tr)
      .filter((c) => !DROP.has(c.tag))
      .map((c) => {
        if (c.tag !== 'td' && c.tag !== 'th') throw new Fallback('a table row with something other than cells')
        if (elementsOf(c).some((k) => !isInline(ctx, k))) throw new Fallback('a table cell with boxes inside')
        const id = identityOf(c, c.tag)
        return { html: id, content: inlineParagraphs(ctx, c, false) }
      })
    const id = identityOf(tr, 'tr')
    rows.push({ ...(Object.keys(id).length > 1 ? { html: id } : {}), part, cells })
  }
  for (const c of elementsOf(n)) {
    if (DROP.has(c.tag)) continue
    if (c.tag === 'tr') addRow(c, 'body')
    else if (partOf[c.tag]) for (const tr of elementsOf(c)) tr.tag === 'tr' ? addRow(tr, partOf[c.tag]!) : DROP.has(tr.tag) ? undefined : (() => { throw new Fallback('a table part with something other than rows') })()
    else if (c.tag === 'caption' || c.tag === 'colgroup') throw new Fallback('a table caption or column group')
    else throw new Fallback('a table with unexpected parts')
  }
  if (rows.length === 0) throw new Fallback('an empty table (filled by code)')
  return { ...base(ctx, n, parent, 'table'), type: 'table', props: { rows } } as Component
}

/** One element of a slide and what it becomes (spec I 6.5), decided top-down on computed style. */
function classify(ctx: Ctx, n: CapturedElementNode, parent: { x: number; y: number }): Component | null {
  if (DROP.has(n.tag)) return null
  const e = ctx.byPath.get(n.path)
  if (!e) return htmlBlock(ctx, n, parent, 'not measured (more than 4000 elements)')
  try {
    // Made by the deck's code: kept as the code drew it, as an html block, except math (KaTeX), which SciStage draws itself.
    if (e.madeByCode && !isKatex(n) && !hasKatexOnly(n)) {
      ctx.report.madeByCode++
      // Marked, so that an exported page takes it away just before the deck's code makes it again (spec I 9).
      const kept = htmlBlock(ctx, n, parent, 'made by the deck’s code')
      return kept.html ? ({ ...kept, html: { ...kept.html, attrs: { ...(kept.html.attrs ?? {}), [MADE_BY_CODE]: '' } } } as Component) : kept
    }
    const posterOf = (kind: string): string | undefined => ctx.slide.posters.find((p) => p.path === n.path && p.kind === kind)?.file
    if (n.tag === 'img' && n.attrs['data-ss-poster'] === 'canvas') {
      const size = /^(\d+)x(\d+)$/.exec(n.attrs['data-ss-canvas'] ?? '')
      const poster = isAsset(n.attrs['src']) ? n.attrs['src'] : undefined
      return { ...base(ctx, n, parent, 'canvas'), type: 'canvas', props: { ...(poster ? { poster } : {}), ...(size && +size[1]! > 0 && +size[2]! > 0 ? { width: +size[1]!, height: +size[2]! } : {}) } } as Component
    }
    if (n.attrs['data-ss-poster'] === 'video') {
      const poster = isAsset(n.attrs['src']) ? n.attrs['src'] : undefined
      const src = n.attrs['data-ss-src']
      if (!isAsset(src)) return htmlBlock(ctx, n, parent, 'a video whose file could not be copied', poster)
      const flag = (f: string): boolean => n.attrs[`data-ss-${f}`] !== undefined
      return { ...base(ctx, n, parent, 'video'), type: 'video', props: { src, ...(poster ? { poster } : {}), muted: flag('muted'), loop: flag('loop'), autoplay: flag('autoplay'), ...(flag('controls') ? { controls: 'always' } : {}) } } as Component
    }
    switch (n.tag) {
      case 'img':
        if (!isAsset(n.attrs['src'])) return htmlBlock(ctx, n, parent, 'a picture that could not be copied')
        return { ...base(ctx, n, parent), type: 'image', props: { src: n.attrs['src'], alt: n.attrs['alt'] ?? '' } } as Component
      case 'svg':
        return { ...base(ctx, n, parent, 'svg'), type: 'vector', props: { svg: n.outer ?? serialize(n) } } as Component
      case 'table':
        return tableObject(ctx, n, parent)
      case 'iframe':
      case 'embed':
      case 'object':
        return htmlBlock(ctx, n, parent, 'an embedded page', posterOf('frame'))
      case 'input':
      case 'button':
      case 'select':
      case 'textarea':
      case 'audio':
      case 'picture':
      case 'canvas':
      case 'video':
        return htmlBlock(ctx, n, parent, 'a control or medium that needs the deck’s code')
      case 'ul':
      case 'ol':
        return listObject(ctx, n, parent)
      case 'pre':
        if (elementsOf(n).some((k) => !isInline(ctx, k) && k.tag !== 'code')) throw new Fallback('a code block with boxes inside')
        return textObject(ctx, n, parent, inlineParagraphs(ctx, n.children.length === 1 && typeof n.children[0] !== 'string' && n.children[0]!.tag === 'code' && !n.children[0]!.attrs['class'] ? n.children[0]! : n, true))
    }
    // Display math: SciStage draws it from its LaTeX.
    if (hasClass(n, 'katex-display') || hasKatexOnly(n)) {
      const tex = texOf(n)
      if (tex !== null) return { ...base(ctx, n, parent), type: 'latex', props: { latex: tex, fontSize: Math.round(e.fontSize * 1.21) || 48 } } as Component
    }
    const kids = elementsOf(n).filter((k) => !DROP.has(k.tag))
    const bareText = n.children.some((c) => typeof c === 'string' && c.trim() !== '')
    if (kids.length === 0 && !bareText) return htmlBlock(ctx, n, parent, 'an empty element (drawn by its CSS)')
    const allInline = kids.every((k) => isInline(ctx, k))
    const grid = /flex|grid/.test(e.display)
    if (allInline && !(grid && kids.length >= 2)) return textObject(ctx, n, parent, inlineParagraphs(ctx, n, false))
    if (bareText) throw new Fallback('text and boxes side by side')
    // A container: a flow group, its children placed by the deck's CSS.
    const origin = originOf(ctx, n)
    const children = kids.map((k) => classify(ctx, k, origin)).filter((c): c is Component => c !== null)
    if (children.length === 0) return htmlBlock(ctx, n, parent, 'a container of things not kept')
    return { ...base(ctx, n, parent), type: 'group', props: { arrange: 'flow' }, children } as Component
  } catch (err) {
    if (err instanceof Fallback) return htmlBlock(ctx, n, parent, err.message)
    return htmlBlock(ctx, n, parent, 'an error while reading it')
  }
}

/** A block whose only content is display math (KaTeX's .katex-display, possibly in a p). */
function hasKatexOnly(n: CapturedElementNode): boolean {
  if (n.children.some((c) => typeof c === 'string' && c.trim() !== '')) return false
  const kids = elementsOf(n)
  return kids.length === 1 && (hasClass(kids[0]!, 'katex-display') || hasKatexOnly(kids[0]!))
}

// ---- deck level (6.4) --------------------------------------------------------------------

/** Colour variables on the frame root (`--accent: #c0392b`), offered as named theme colours. */
export function colorVariables(css: string): { name: string; label: string; value: string; cssVar: string }[] {
  const out = new Map<string, { name: string; label: string; value: string; cssVar: string }>()
  for (const node of parseCss(css)) {
    if (node.kind !== 'rule' || !node.head.split(',').some((s) => s.trim() === '.ss-html')) continue
    for (const d of node.decls) {
      if (!d.prop.startsWith('--')) continue
      if (!/^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\))$/i.test(d.value.trim())) continue
      const bare = d.prop.slice(2)
      const name = bare.replace(/^[^A-Za-z]+/, '').replace(/[^A-Za-z0-9_-]/g, '-') || 'color'
      const label = bare.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
      out.set(d.prop, { name, label, value: d.value.trim(), cssVar: d.prop })
    }
  }
  return [...out.values()].slice(0, 24)
}

/**
 * The deck's own fonts, from its @font-face rules whose files were copied: one entry per family, weight and
 * style (font services split a face into many files by unicode-range; the one with basic Latin is kept).
 */
export function deckFonts(docCss: string): { family: string; weight: string; style: string; file: string }[] {
  const out = new Map<string, { family: string; weight: string; style: string; file: string; latin: boolean }>()
  for (const node of parseCss(docCss)) {
    if (node.kind !== 'at' || node.head !== 'font-face') continue
    const get = (p: string): string | undefined => node.decls.find((d) => d.prop === p)?.value
    const family = get('font-family')?.replace(/^["']|["']$/g, '').trim()
    const file = /url\(\s*["']?(assets\/[A-Za-z0-9._-]+)["']?\s*\)/.exec(get('src') ?? '')?.[1]
    if (!family || !file) continue
    const weight = (get('font-weight') ?? '400').trim()
    const style = (get('font-style') ?? 'normal').trim()
    const latin = coversLatin(get('unicode-range'))
    const key = `${family}|${weight}|${style}`
    const had = out.get(key)
    if (!had || (!had.latin && latin)) out.set(key, { family, weight, style, file, latin })
  }
  return [...out.values()].map(({ latin: _latin, ...f }) => f)
}

/** Whether a unicode-range includes "A" (U+41); no range covers everything. */
function coversLatin(range: string | undefined): boolean {
  if (!range) return true
  return range.split(',').some((part) => {
    const m = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part.trim())
    if (!m) return false
    const lo = parseInt(m[1]!.replace(/\?/g, '0'), 16)
    const hi = m[2] ? parseInt(m[2], 16) : m[1]!.includes('?') ? parseInt(m[1]!.replace(/\?/g, 'F'), 16) : lo
    return lo <= 0x41 && 0x41 <= hi
  })
}

/** The first heading's words, for a section name. */
export function headingOf(n: CapturedElementNode): string | null {
  if (/^h[1-6]$/.test(n.tag)) return textOf(n).replace(/\s+/g, ' ').trim() || null
  for (const c of elementsOf(n)) {
    const t = headingOf(c)
    if (t) return t
  }
  return null
}

/**
 * Sections (6.4): a reveal vertical stack (its frame has the stack's section), or a change of the deck's
 * own part marker (data-part, data-section). Named after the first heading of their first slide.
 */
function sectionsOf(d: CapturedDeck): (string | undefined)[] {
  const names: (string | undefined)[] = d.slides.map(() => undefined)
  const marker = (s: CapturedSlide): string | undefined => s.tree?.attrs['data-part'] ?? s.tree?.attrs['data-section']
  const withMarker = d.slides.filter((s) => marker(s) !== undefined).length
  if (withMarker >= d.slides.length / 2) {
    let last: string | undefined
    d.slides.forEach((s, i) => {
      const m = marker(s)
      if (m !== undefined && m !== last) names[i] = (s.tree && headingOf(s.tree)) ?? `Part ${m}`
      last = m ?? last
    })
    return names
  }
  // Reveal stacks: slides whose frame ends in a <section> share a stack.
  let lastStack = -1
  d.slides.forEach((s, i) => {
    const chain = d.frames[s.frame] ?? []
    const stacked = chain.at(-1)?.tag === 'section'
    if (stacked && s.frame !== lastStack) names[i] = (s.tree && headingOf(s.tree)) ?? `Section ${i + 1}`
    else if (!stacked && lastStack !== -1 && names.slice(0, i).some((x) => x !== undefined)) names[i] = undefined
    lastStack = stacked ? s.frame : -1
  })
  return names
}

/** What a click on an element did, in a few words: "opens (adds open), and back on a second click". */
function clickWords(c: NonNullable<CapturedSlide['clicks']>[number]): string {
  const own = c.diff.classes.find((x) => x.path === c.path)
  const parts: string[] = []
  if (own && own.added.length > 0) parts.push(`adds the class ${own.added.join(' ')}`)
  if (own && own.removed.length > 0) parts.push(`takes away the class ${own.removed.join(' ')}`)
  if (c.diff.shown.length > 0) parts.push('shows more')
  if (c.diff.hidden.length > 0) parts.push('hides something')
  if (parts.length === 0) parts.push('changes')
  return `${parts.join(', ')}${c.toggles ? ' (and back on a second click)' : ''}`
}

/** An object (and the objects inside it) with the classes it keeps and its one-by-one setting from the recorded presses. */
function withStepState(c: Component, classes: Map<string, string[]>, oneByOne: Set<string>): Component {
  let out = c
  const keep = classes.get(c.id)
  if (keep && out.html) out = { ...out, html: tidyIdentity({ ...out.html, classes: keep }) } as Component
  if (oneByOne.has(c.id) && out.type === 'text') out = { ...out, props: { ...out.props, reveal: 'paragraphs' } } as Component
  if (out.type === 'group') out = { ...out, children: out.children.map((k) => withStepState(k, classes, oneByOne)) } as Component
  return out
}

/** Every data-ss-id under a node. */
function walkIds(n: CapturedElementNode, into: Set<string>): void {
  const id = n.attrs['data-ss-id']
  if (id) into.add(id)
  for (const k of n.children) if (typeof k !== 'string') walkIds(k, into)
}

const shortName = (s: string): string => (s.length > 80 ? s.slice(0, 79) + '…' : s)

/** Turn a captured deck into a format 5 deck. Throws only if the result fails the model, which would be a bug here. */
export interface MapOptions {
  /** Spec I 9, re-import of a page SciStage exported: keep each element's data-ss-id as its object id. */
  ownIds?: boolean
  /** Ids new objects must not take (the exported deck's ids, so a new paragraph never takes a removed card's id). */
  reserved?: Iterable<string>
}

export function mapCapturedDeck(d: CapturedDeck, opts: MapOptions = {}): { deck: Deck; report: MappingReport } {
  const reserved = new Set(opts.reserved ?? [])
  const used = new Set<string>()
  // Object ids the page itself names come first: a new object must not take one that a later slide keeps.
  if (opts.ownIds) for (const s of d.slides) if (s.tree) walkIds(s.tree, reserved)
  const report: MappingReport = { objects: {}, editable: 0, keptAsHtml: 0, htmlBecause: {}, htmlWhy: {}, madeByCode: 0, sections: [], notMapped: [], code: { kept: 0, data: 0, dropped: [] }, clicks: { beats: 0, animations: 0, left: [], interactions: [], triggers: 0 } }
  const styledCurrent = /\.current-fragment\b/.test(d.css.slide) ? currentFragmentStyler(d.css.slide) : undefined
  const reveal = d.source.how.startsWith('reveal')
  const frames = d.frames.map((chain, i) => ({ id: `f${i + 1}`, chain: chain.map((f) => identityOf({ tag: f.tag, attrs: { ...f.attrs, ...(f.classes.length ? { class: f.classes.join(' ') } : {}), ...(f.id ? { id: f.id } : {}), ...(f.style ? { style: f.style } : {}) } })) }))
  const sections = sectionsOf(d)
  const styledTags = styledMarkTags(d.css.slide)
  let footerSeen = false
  const slides: Slide[] = d.slides.map((s, i) => {
    let n = 0
    const next = (): string => {
      let id = `s${i + 1}-${++n}`
      while (reserved.has(id) || used.has(id)) id = `s${i + 1}-${++n}`
      return id
    }
    const ownSlide = opts.ownIds ? s.tree?.attrs['data-ss-slide'] : undefined
    const slideId = ownSlide && /^[A-Za-z0-9_-]{1,64}$/.test(ownSlide) && !used.has(`slide:${ownSlide}`) ? ownSlide : `slide-${i + 1}`
    used.add(`slide:${slideId}`)
    const ctx: Ctx = { slide: s, byPath: new Map(s.elements.map((e) => [e.path, e])), next, report, styledTags, places: new Map(), ownIds: opts.ownIds, used }
    const tree = s.tree
    let components = tree ? elementsOf(tree).map((k) => classify(ctx, k, { x: 0, y: 0 })).filter((c): c is Component => c !== null) : []
    // The presses of Next become clicks (spec I 8).
    const steps = stepsToBeats(s, slideId, ctx.places, { reveal, styledCurrent })
    if (steps.classes.size > 0 || steps.oneByOne.size > 0) components = components.map((c) => withStepState(c, steps.classes, steps.oneByOne))
    report.clicks.beats += steps.beats.length
    report.clicks.animations += steps.beats.reduce((k, b) => k + b.items.length, 0)
    for (const l of steps.left) report.clicks.left.push(`Slide ${i + 1}, ${nameOf(s, l.path)}: ${l.why}.`)
    // Things that change when clicked (the RL card that opens) become click triggers (spec A3 6).
    const taken = steps.beats.flatMap((b) => [b.id, ...b.items.map((x) => x.id)])
    const clicked = clicksToTriggers(s, ctx.places, taken)
    report.clicks.triggers += clicked.triggers.length
    for (const l of clicked.left) report.clicks.interactions.push(`Slide ${i + 1}, ${nameOf(s, l.path)}: ${clickWords(l.click)} when clicked; not kept, because ${l.why}.`)
    const bg = tree?.attrs['data-background-color']
    if (tree?.attrs['data-background-image']) report.notMapped.push(`Slide ${i + 1}: a reveal background picture (data-background-image) is not brought in yet.`)
    if (tree && elementsOf(tree).some((k) => hasClass(k, 'foot') || hasClass(k, 'footer'))) footerSeen = true
    const name = sections[i]
    if (name) report.sections.push(name)
    return {
      id: slideId,
      background: bg ? { kind: 'color', color: bg } : { kind: 'theme' },
      notes: s.notes,
      layout: null,
      showFooter: false,
      ...(name ? { section: shortName(name) } : {}),
      root: {
        html: tree ? identityOf(tree) : { tag: s.tag },
        arrange: 'flow',
        box: { x: s.box.x, y: s.box.y, w: Math.max(1, s.box.w), h: Math.max(1, s.box.h) },
        ...(/^[a-z-]+( [a-z-]+)?$/.test(s.display) ? { display: s.display } : {})
      },
      frame: frames[s.frame]?.id ?? 'f1',
      components,
      beats: steps.beats,
      ...(clicked.triggers.length > 0 ? { triggers: clicked.triggers } : {})
    } as Slide
  })
  if (footerSeen) report.notMapped.push('The deck draws its own footer on each slide; it is kept as it is on every slide, not turned into the SciStage footer yet.')
  report.notMapped.push('Navigation bars, counters and progress bars outside the slides are not brought in: the deck gets SciStage’s own controls.')
  for (const i of d.report.clicksNotProbed ?? []) report.notMapped.push(`Slide ${i + 1}: what clicking its objects does was not tried, because the deck showed a different number of steps the second time.`)
  // Each one named, so the person can fix it by hand.
  report.notMapped.push(...report.clicks.left, ...report.clicks.interactions)

  // Count what came out.
  const count = (c: Component): void => {
    report.objects[c.type] = (report.objects[c.type] ?? 0) + 1
    if (c.type === 'html' || c.type === 'canvas') report.keptAsHtml++
    else report.editable++
    if (c.type === 'group') c.children.forEach(count)
  }
  slides.forEach((s) => s.components.forEach(count))

  // The deck's own code (spec I3): kept in order, runs only in the slide show.
  const { code, data, dropped } = deckCodeFrom(d.scripts)
  // Data blocks alone run nothing: without any code the show draws the deck as usual.
  if (code.length === data) code.length = 0
  report.code = { kept: code.length - (code.length > 0 ? data : 0), data: code.length > 0 ? data : 0, dropped }
  // The deck's demos started from its own navigation: started on enter instead (not counted as the deck's code).
  const adapter = demoAdapter(code, slides.filter((s) => s.root?.html.attrs?.['data-demo']).length)
  if (adapter) {
    code.push(adapter)
    report.code.added = [DEMO_ADAPTER_NOTE]
  }

  const raw = {
    schemaVersion: SCHEMA_VERSION,
    title: d.source.title || 'Imported deck',
    canvas: { width: d.size.width, height: d.size.height },
    footer: { ...DEFAULT_FOOTER, text: '', number: false },
    controls: DEFAULT_CONTROLS,
    theme: { ...CLEAN_LIGHT, name: 'Imported', extra: colorVariables(d.css.slide) },
    styles: { css: d.css.slide, rem: d.rem > 0 ? d.rem : 16, docCss: d.css.doc },
    frames,
    fonts: deckFonts(d.css.doc),
    ...(code.length > 0 ? { code, ...(d.removedIds?.length ? { codeStubs: d.removedIds } : {}) } : {}),
    slides
  }
  const parsed = Deck.safeParse(raw)
  if (!parsed.success) throw new Error(`The imported deck does not fit the model: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  return { deck: parsed.data, report }
}
