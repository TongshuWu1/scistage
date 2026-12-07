import { MIME, extensionOf } from './assets'
import { mapUrls } from './css'
import type { Component, Deck } from './schema'
import { serializeDeck } from './schema'
import type { Background } from './theme'

/** One font file of the exported player (see scripts/player-resources.mjs). */
export interface FontFile {
  family: string
  style: string
  weight: string
  format: string
  unicodeRange?: string
  file: string
}

/** @font-face rules for the player. urlOf says where each file is: a data URI, or a path next to the page. */
export function fontFaceCss(fonts: FontFile[], urlOf: (file: string) => string): string {
  return fonts
    .map(
      (f) =>
        `@font-face{font-family:'${f.family}';font-style:${f.style};font-weight:${f.weight};font-display:block;src:url(${urlOf(f.file)}) format('${f.format}')${f.unicodeRange ? `;unicode-range:${f.unicodeRange}` : ''}}`
    )
    .join('\n')
}

/** Every file in assets/ that the deck shows: pictures, videos, video posters and background pictures. */
export function deckAssets(deck: Deck): string[] {
  const found = new Set<string>()
  const fromBackground = (b: Background): void => {
    if (b.kind === 'image') found.add(b.src)
  }
  const walk = (c: Component): void => {
    if (c.type === 'image') found.add(c.props.src)
    else if (c.type === 'video') {
      found.add(c.props.src)
      if (c.props.poster) found.add(c.props.poster)
    } else if (c.type === 'html' || c.type === 'canvas') {
      // Spec I: the picture of a canvas or of a part that needs code (an iframe).
      if (c.props.poster) found.add(c.props.poster)
    } else if (c.type === 'group') c.children.forEach(walk)
  }
  fromBackground(deck.theme.background)
  for (const s of deck.slides) {
    fromBackground(s.background)
    s.components.forEach(walk)
  }
  // Spec I: the deck's own fonts, and the files its stylesheet points at (background pictures, masks).
  for (const f of deck.fonts ?? []) found.add(f.file)
  for (const css of [deck.styles?.css, deck.styles?.docCss]) {
    if (!css) continue
    mapUrls(css, (u) => {
      if (/^assets\/[A-Za-z0-9._-]+$/.test(u)) found.add(u)
      return u
    })
  }
  return [...found]
}

export const mimeOf = (src: string): string => MIME[extensionOf(src)] ?? 'application/octet-stream'

export interface EmbeddedAsset {
  /** "assets/<name>", as the deck refers to it. */
  src: string
  base64: string
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * JSON that is safe inside a <script> element: no "<" survives, so the text can neither
 * close the element ("</script>") nor open a comment ("<!--"). It is still the same JSON.
 */
export const jsonForScript = (json: string): string => json.replace(/</g, '\\u003c')

const HEAD_MARK = '<!--scistage:head-->'
const DATA_MARK = '<!--scistage:data-->'

/**
 * A page that may run its own inline code and show what is embedded in it, and nothing
 * else: no request to any server is allowed. Used for the single-file export.
 */
export const SINGLE_FILE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; img-src data: blob:; media-src data: blob:; font-src data: blob:"

const assetOpen = (src: string): string => `<script type="application/octet-stream" data-asset="${escapeHtml(src)}" data-mime="${escapeHtml(mimeOf(src))}">`
const ASSET_CLOSE = '</script>\n    '

/**
 * The exported page in pieces, so that large videos can be written to disk piece by piece
 * instead of being held in memory as one text: write `before`, then for each embedded
 * file `assetOpen(src)`, its base64 text and `assetClose`, then `after`.
 */
export function playerHtmlParts(o: { template: string; deck: Deck; fontCss: string; katexCss: string; singleFile: boolean }): {
  before: string
  after: string
  assetOpen: (src: string) => string
  assetClose: string
} {
  if (!o.template.includes(HEAD_MARK) || !o.template.includes(DATA_MARK)) throw new Error('The player template is missing its markers.')
  const head = [
    o.singleFile ? `<meta http-equiv="Content-Security-Policy" content="${SINGLE_FILE_CSP}" />` : '',
    '<meta name="generator" content="SciStage" />',
    `<style id="fonts">\n${o.fontCss}\n</style>`,
    `<style id="katex">${o.katexCss}</style>`
  ]
    .filter(Boolean)
    .join('\n    ')
  // Function replacements, so "$&" and friends inside the deck or the CSS are not treated as patterns.
  const page = o.template.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(o.deck.title)}</title>`).replace(HEAD_MARK, () => head)
  const at = page.indexOf(DATA_MARK)
  return {
    before: page.slice(0, at) + `<script type="application/json" id="deck">${jsonForScript(serializeDeck(o.deck))}</script>\n    `,
    after: page.slice(at + DATA_MARK.length),
    assetOpen,
    assetClose: ASSET_CLOSE
  }
}

/**
 * Fill the built player (out/player/player.html) with one presentation, as one text.
 * assets = the files to embed; leave it empty for "export as folder", where the page
 * loads them from the assets/ folder next to it.
 */
export function buildPlayerHtml(o: { template: string; deck: Deck; fontCss: string; katexCss: string; assets: EmbeddedAsset[]; singleFile: boolean }): string {
  const parts = playerHtmlParts(o)
  const embedded = o.assets.map((a) => {
    if (!/^[A-Za-z0-9+/=\s]*$/.test(a.base64)) throw new Error(`Asset ${a.src} is not base64.`)
    return parts.assetOpen(a.src) + a.base64 + parts.assetClose
  })
  return parts.before + embedded.join('') + parts.after
}

/** Text that looks like a web address but is only a name inside the player's libraries (XML namespaces, error-message links). */
const INERT_URLS = [/^http:\/\/www\.w3\.org\//, /^https:\/\/react\.dev\/errors\//, /^https?:\/\/json-schema\.org\//]

/** The page without the presentation's own data (deck text and embedded files), which the browser never fetches from. */
const withoutData = (html: string): string => html.replace(/<script type="application\/(json|octet-stream)"[^>]*>[\s\S]*?<\/script>/g, '')

/**
 * Check that an exported page can work with no network and outside SciStage.
 * Returns the problems found (empty = fine). The deck's own text is not looked at:
 * a web address typed on a slide, or a link on a word, is content and not something the page loads.
 */
export function selfContainedProblems(html: string, o: { singleFile: boolean }): string[] {
  const page = withoutData(html)
  // The player's code is looked at separately from the markup and stylesheets: a piece of
  // code such as z.url(e) is not a stylesheet url(), and must not be read as one.
  const code: string[] = []
  const markup = page.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g, (_all, open: string, body: string, close: string) => {
    code.push(body)
    return open + close
  })
  const problems: string[] = []
  if (page.includes('asset://')) problems.push('asset:// address left in the page')
  if (/@import\s/i.test(markup)) problems.push('@import in a stylesheet')
  // Anything the browser would fetch by itself.
  for (const m of markup.matchAll(/<(script|link|img|video|audio|source|iframe)\b[^>]*\s(src|href)\s*=\s*["']?([^"'\s>]+)/gi)) problems.push(`<${m[1]} ${m[2]}="${m[3]!.slice(0, 60)}">`)
  for (const m of markup.matchAll(/url\(\s*["']?([^"')]+)/g)) {
    const target = m[1]!
    if (target.startsWith('data:')) continue
    if (!o.singleFile && /^fonts\/[A-Za-z0-9._-]+$/.test(target)) continue
    problems.push(`url(${target.slice(0, 60)})`)
  }
  for (const m of page.matchAll(/https?:\/\/[^\s"'`<>\\)]*/g)) {
    const u = m[0]
    // A bare scheme, or one glued to a variable, is the code building or checking addresses, not a fixed one.
    if (/^https?:\/\/$/.test(u) || /[$[{]/.test(u)) continue
    if (INERT_URLS.some((r) => r.test(u))) continue
    problems.push(`web address ${u.slice(0, 80)}`)
  }
  return [...new Set(problems)]
}
