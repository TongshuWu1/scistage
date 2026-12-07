import { authorCss, originalUnits } from './css'
import { contentHash, indentHtml } from './htmlOut'
import { VOID_TAGS, type HtmlIdentity } from './html'
import { serializeDeck, type Deck } from './schema'
import { codeLoaderScript, fontFaceFamilies, INERT_CODE, runsAsCode } from './codeLoader'

/**
 * The exported page of an imported HTML deck (spec I 9 and 7.4): a real HTML deck people and AIs can read.
 *
 * - The deck's own structure: its <html> and <body> with their attributes, the frame elements inside them
 *   (#app, #stage…), and every slide root inside the innermost frame, the way the original deck was written.
 *   One chain per frame when a deck has several (they share <html> and <body>).
 * - The deck CSS at the top, in the form its author wrote it (:root, body, vh, rem). The player applies the
 *   container form when the page loads, so the slides scale to any window.
 * - At the bottom: the deck as JSON, the player, the runtime hook (spec I 7.4, before deck code), then every
 *   deck.code entry in order (running code by type, with crossorigin on files; data blocks by element id).
 * - A hash of the whole page, so a re-import knows whether the HTML was edited (spec I 9).
 *
 * Pure: the slides' markup is drawn by the renderer with the same components as the editor, and given here.
 */

export const HASH_META = 'scistage-hash'
const HASH_HOLE = '{{ss-hash}}'

const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const escText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Text inside <script> or <style>: only a closing tag could end it early. */
const rawText = (s: string, tag: 'script' | 'style'): string => s.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1')

/** An element's attributes from its HTML identity, inline style in the author's units. */
export function identityAttrs(h: HtmlIdentity | undefined): string {
  const out: string[] = []
  if (h?.id) out.push(`id="${escAttr(h.id)}"`)
  if (h?.classes?.length) out.push(`class="${escAttr(h.classes.join(' '))}"`)
  for (const [k, v] of Object.entries(h?.attrs ?? {})) out.push(v === '' ? k : `${k}="${escAttr(v)}"`)
  const style = Object.entries(h?.style ?? {}).map(([k, v]) => `${k}: ${originalUnits(v)}`).join('; ')
  if (style) out.push(`style="${escAttr(style)}"`)
  return out.length > 0 ? ' ' + out.join(' ') : ''
}

const openTag = (tag: string, h: HtmlIdentity | undefined, extra = ''): string => `<${tag}${identityAttrs(h)}${extra}>`

export interface PlayerDocumentInput {
  deck: Deck
  /** Each slide's root element with its objects, as the renderer draws it for export (data-ss-id on every object). */
  /** Each slide's markup; `hashes` = elementHashes of what that markup parses to (data-ss-id → hash). */
  slides: { id: string; markup: string; hashes?: Record<string, string> }[]
  /** @font-face rules for the fonts SciStage itself uses (Source Sans 3 and the others), ready to embed. */
  fontCss?: string
  /** KaTeX's stylesheet, when a slide shows math. */
  katexCss?: string
  /** The player's script (a module), written after the deck JSON. */
  player?: string
  /** Spec I 7.4: the in-app show's runtime (listener shim, stubs, ss:enter/ss:leave…), run before deck code. */
  runtime?: string
  /** Where deck code files are, relative to the page. Default "" (the page sits next to assets/). */
  base?: string
  /** One-file export: the text of each code file (by its assets/code/… name), written inline instead of src. */
  codeText?: Record<string, string>
  /** One-file export: leave a mark where the embedded pictures and videos go (before the player), outside the hash. */
  assetsMark?: boolean
  /** A Content-Security-Policy for the page (a one-file export needs nothing from the network). */
  csp?: string
  /**
   * One-file export: the file itself, as a data: URL with its name (see assetDataUrl), for an address of the
   * deck's files; null leaves the address. Applied to the slides' markup and the CSS, so pictures show at once,
   * even without script, and nothing asks the network. Called once per address it is used for.
   */
  inlineAsset?: (src: string) => string | null
}

/**
 * A deck file as a data: URL that still says which file it is: `data:<mime>;name=<assets/… encoded>;base64,…`.
 * Browsers ignore the name; canonicalAssets turns the URL back into the address, for hashes and re-import.
 */
export const assetDataUrl = (src: string, mime: string, base64: string): string => `data:${mime};name=${encodeURIComponent(src)};base64,${base64}`

const NAMED_DATA_URL = /data:[^;"'()\s,]*;name=([^;"'()\s,]+);base64,[A-Za-z0-9+/=]*/g

/** A page or element with every named data: URL put back as the file's address (assets/…), as SciStage wrote it before inlining. */
export const canonicalAssets = (text: string): string => text.replace(NAMED_DATA_URL, (_all, name: string) => decodeURIComponent(name))

/** The deck's file addresses in markup attributes and CSS url(), handed to `inline`. */
function inlineRefs(text: string, inline: (src: string) => string | null): string {
  const swap = (src: string): string => inline(src) ?? src
  return text
    .replace(/(\s(?:src|poster|href|data-ss-poster)=")(assets\/[^"]+)"/g, (_a, head: string, src: string) => `${head}${swap(src)}"`)
    .replace(/url\((&quot;|["']?)(assets\/[^"')&]+)\1\)/g, (_a, q: string, src: string) => `url(${q}${swap(src)}${q})`)
}

/** Where a one-file export streams its embedded files (see writeDocument in main/exportHtml.ts). */
export const ASSETS_MARK = '<!--ss-assets-->'
/** An embedded file of a one-file export, as the player reads it. */
const ASSET_BLOCK = /<script type="application\/octet-stream" data-asset="[^"]*" data-mime="[^"]*">[^<]*<\/script>/g

/** The page, indented, with its hash filled in. */
export function buildPlayerDocument(o: PlayerDocumentInput): string {
  const { deck } = o
  const frames = deck.frames?.length ? deck.frames : [{ id: 'frame', chain: [{ tag: 'html' }, { tag: 'body' }] }]
  const first = frames[0]!.chain
  const htmlId = first[0]?.tag === 'html' ? first[0] : undefined
  const bodyId = first[1]?.tag === 'body' ? first[1] : undefined
  const inl = o.inlineAsset
  const markupOf = new Map(o.slides.map((s) => [s.id, inl ? inlineRefs(s.markup, inl) : s.markup]))

  // The frames inside <body>, one chain per frame, each holding its slides in deck order.
  const blocks = frames.map((f, fi) => {
    const inner = f.chain.filter((h) => h.tag !== 'html' && h.tag !== 'body')
    const slides = deck.slides.filter((s) => (s.frame ? s.frame === f.id : fi === 0)).map((s) => markupOf.get(s.id) ?? '')
    const body = slides.join('')
    return inner.reduceRight((kids, h) => {
      const tag = h.tag ?? 'div'
      return VOID_TAGS.has(tag) ? openTag(tag, h) : `${openTag(tag, h, ' data-ss-frame=""')}${kids}</${tag}>`
    }, body)
  })
  // Slides of frames the deck no longer lists, so none is lost.
  const known = new Set(frames.map((f) => f.id))
  const strays = deck.slides.filter((s) => s.frame && !known.has(s.frame)).map((s) => markupOf.get(s.id) ?? '')
  const bodyMarkup = indentHtml(blocks.join('') + strays.join(''), '  ', 1)

  const css = deck.styles ? (inl ? inlineRefs(authorCss(deck.styles.css), inl) : authorCss(deck.styles.css)) : ''
  const docCss = inl ? inlineRefs(deck.styles?.docCss ?? '', inl) : (deck.styles?.docCss ?? '')
  const extra = (deck.theme.extra ?? []).map((e) => `${e.cssVar}: ${e.value};`).join(' ')
  const head = [
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    o.csp ? `<meta http-equiv="Content-Security-Policy" content="${escAttr(o.csp)}" />` : '',
    '<meta name="generator" content="SciStage" />',
    `<meta name="${HASH_META}" content="${HASH_HOLE}" />`,
    `<title>${escText(deck.title)}</title>`,
    docCss || o.fontCss ? `<style id="ss-fonts">\n${rawText([o.fontCss ?? '', docCss].filter(Boolean).join('\n'), 'style')}\n</style>` : '',
    o.katexCss ? `<style id="ss-katex">${rawText(o.katexCss, 'style')}</style>` : '',
    `<style id="ss-deck-css">\n${rawText(css, 'style')}\n</style>`,
    // The deck's colour variables as changed in Theme, written after the stylesheet so they win (spike finding 7).
    extra ? `<style id="ss-theme">\n:root { ${rawText(extra, 'style')} }\n</style>` : ''
  ].filter(Boolean)

  // With fonts of its own, the deck's running code waits for them (codeLoader): inert until the loader runs it.
  const families = (deck.code ?? []).some((c) => runsAsCode(c.type)) ? fontFaceFamilies(`${deck.styles?.docCss ?? ''}\n${deck.styles?.css ?? ''}`) : []
  const code = (deck.code ?? []).map((c) => {
    const inert = families.length > 0 && runsAsCode(c.type)
    const type = inert ? ` type="${INERT_CODE}"${c.type ? ` data-ss-type="${escAttr(c.type)}"` : ''}` : c.type ? ` type="${escAttr(c.type)}"` : ''
    const idAttr = c.elementId ? ` id="${escAttr(c.elementId)}"` : ''
    const inline = c.file ? o.codeText?.[c.file] : undefined
    if (inline !== undefined) return `<script${type}${idAttr} data-ss-file="${escAttr(c.file!)}">${rawText(inline, 'script')}</script>`
    if (c.file) return `<script${type}${idAttr} src="${escAttr((o.base ?? '') + c.file)}" crossorigin></script>`
    return `<script${type}${idAttr}>${rawText(c.text ?? '', 'script')}</script>`
  })
  // Per element hashes (data-ss-id → hash), for the re-import to tell which elements were edited by hand.
  const withHashes = o.slides.filter((x) => x.hashes)
  const hashes = withHashes.length > 0 ? Object.assign({}, ...withHashes.map((x) => x.hashes)) as Record<string, string> : null
  const tail = [
    `<script type="application/json" id="ss-deck">${rawText(serializeDeck(deck), 'script')}</script>`,
    hashes ? `<script type="application/json" id="ss-hashes">${rawText(JSON.stringify(hashes), 'script')}</script>` : '',
    o.assetsMark ? ASSETS_MARK : '',
    o.player ? `<script type="module" id="ss-player">${rawText(o.player, 'script')}</script>` : '',
    o.runtime ? `<script id="ss-runtime">${rawText(o.runtime, 'script')}</script>` : '',
    // What the deck's code made was kept as markup at import, so the page reads well without script.
    // The code makes it again: take the kept copy away first, so there is one (a classic script: it runs before the code;
    // when the code waits for the deck's fonts, it waits too, so the copies show until the code makes them again).
    code.length > 0 ? `<script id="ss-before-code"${families.length > 0 ? ` type="${INERT_CODE}"` : ''}>for (const e of document.querySelectorAll('[data-ss-made-by-code]')) e.remove()</script>` : '',
    ...code,
    families.length > 0 ? `<script id="ss-code-loader">${rawText(codeLoaderScript(families), 'script')}</script>` : ''
  ].filter(Boolean)

  // Each element of the head and the tail starts on its own indented line; what is inside (CSS, code) is written as it is.
  const lines = (items: string[]): string => items.map((x) => `  ${x}`).join('\n')
  const page = [
    '<!doctype html>',
    `<html${identityAttrs(htmlId)}${htmlId?.attrs?.['lang'] ? '' : ' lang="en"'}>`,
    '<head>',
    lines(head),
    '</head>',
    `<body${identityAttrs(bodyId)}>`,
    bodyMarkup,
    lines(tail),
    '</body>',
    '</html>',
    ''
  ].join('\n')
  // The hash is of the page as written with the files' addresses (inlined files put back), so it is the same for a folder and a one-file export.
  return page.replace(HASH_HOLE, contentHash(canonicalAssets(page)))
}

/** Is this page still exactly what SciStage wrote? (spec I 9: then the JSON is read directly, with no loss) */
export function unchangedExport(page: string): boolean {
  const m = new RegExp(`<meta name="${HASH_META}" content="([0-9a-f]{16})"`).exec(page)
  if (!m) return false
  // Embedded files of a one-file export were streamed in after the hash was taken, at the mark.
  let first = true
  const body = page.replace(ASSET_BLOCK, () => (first ? ((first = false), ASSETS_MARK) : ''))
  return contentHash(canonicalAssets(body.replace(m[0], m[0].replace(m[1]!, HASH_HOLE)))) === m[1]
}

/** The deck JSON SciStage put in an exported page, if any. */
export function embeddedDeckJson(page: string): string | null {
  const m = /<script type="application\/json" id="ss-deck">([\s\S]*?)<\/script>/.exec(page)
  return m ? m[1]!.replace(/<\\\/(script)/gi, '</$1') : null
}
