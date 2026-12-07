/**
 * Custom control skins (spec C2): HTML and CSS written by a person, an AI or the importer, never script.
 * SciStage wires up what the skin does through attributes (data-action, data-show), so a skin can
 * change how the controls look but cannot break keys, steps or the clicker, and an exported file
 * stays safe to open. Everything a skin may not do is taken out here and reported in plain words.
 *
 * The HTML is cleaned on a parsed copy (DOMParser), never with text patterns, so odd spellings
 * (<ScRiPt>, attributes without quotes) are caught the same way the browser would read them.
 */

/** What was taken out of a skin, counted by kind. */
export type Removed = Partial<Record<RemovedKind, number>>
type RemovedKind = 'script' | 'element' | 'handler' | 'jsUrl' | 'outside' | 'import'

/** Elements that run code, load other pages, or change how the page itself is read. */
const BANNED = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta', 'base', 'form', 'noscript', 'template', 'portal'])
/** Attributes that hold an address. */
const URL_ATTRS = new Set(['href', 'src', 'srcset', 'poster', 'action', 'formaction', 'xlink:href', 'background', 'data', 'ping', 'lowsrc', 'dynsrc', 'longdesc', 'cite', 'manifest', 'codebase', 'archive'])

const add = (r: Removed, k: RemovedKind, n = 1): void => {
  r[k] = (r[k] ?? 0) + n
}

// ---- CSS ---------------------------------------------------------------------

/**
 * Turn CSS escapes of ordinary characters back into the characters, so that "\75 rl(" is seen as
 * "url(". Escapes of quotes, backslashes and brackets stay escaped: decoding them would change
 * where strings and blocks end.
 */
function unescapeCss(css: string): string {
  return css.replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n0-9a-fA-F])/g, (all, hex: string | undefined, ch: string | undefined) => {
    const c = hex !== undefined ? String.fromCodePoint(Math.min(parseInt(hex, 16) || 0xfffd, 0x10ffff)) : ch!
    return /[\p{L}_\-@]/u.test(c) ? c : all
  })
}

/** data: URLs carry their file inside; "#id" points into the skin itself. Neither loads anything. */
const isDataUrl = (u: string): boolean => /^\s*(data:|#)/i.test(u)

/** Clean a skin's CSS: no @import, and no file or web address other than data: URLs. */
export function sanitizeCss(css: string, removed: Removed = {}): string {
  const before = { ...removed }
  // Comments become a space: a comment inside a word ends the word for the browser too.
  let out = unescapeCss(css.replace(/\/\*[\s\S]*?(\*\/|$)/g, ' '))
  out = out.replace(/@import\b[^;]*(;|$)/gi, () => (add(removed, 'import'), ''))
  // url(...) with or without quotes. What is not a data: URL is dropped.
  out = out.replace(/\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (all, a?: string, b?: string, c?: string) => {
    const target = a ?? b ?? c ?? ''
    if (isDataUrl(target)) return all
    add(removed, 'outside')
    return 'none'
  })
  // Functions that load an address given as a plain string: image-set("x.png"), src("x").
  out = out.replace(/\b(-webkit-image-set|image-set|image|src|cross-fade)\(([^()]*)\)/gi, (all, _fn: string, args: string) => {
    if (!/["']/.test(args)) return all
    const strings = args.match(/"[^"]*"|'[^']*'/g) ?? []
    if (strings.every((s) => isDataUrl(s.slice(1, -1)))) return all
    add(removed, 'outside')
    return 'none'
  })
  // Nothing taken out: the CSS stays exactly as written, comments and escapes included.
  const changed = (Object.keys(removed) as RemovedKind[]).some((k) => removed[k] !== before[k])
  return changed ? out : css
}

// ---- HTML --------------------------------------------------------------------

/** Clean a skin's HTML. Needs a DOM (the app, the player, or a test DOM). */
export function sanitizeHtml(html: string, removed: Removed = {}): string {
  // Handlers are renamed before parsing as well: a page with a Content Security Policy reports every
  // handler it parses, even in a document that never runs them. The pass over the parsed copy below
  // is what makes it safe; this only keeps that report quiet.
  const quiet = html.replace(/<[a-zA-Z][^>]*>/g, (tag) => tag.replace(/([\s/"'])(on[a-zA-Z0-9_-]+\s*=)/gi, '$1data-sc-removed-$2'))
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${quiet}`, 'text/html')
  cleanTree(doc.body, removed)
  return doc.body.innerHTML
}

/** Take out of a parsed tree, in place, everything a skin or a picture may not do. */
function cleanTree(root: Element, removed: Removed): void {
  const walk = (el: Element): void => {
    for (const child of [...el.children]) {
      const tag = child.localName.toLowerCase()
      if (BANNED.has(tag)) {
        add(removed, tag === 'script' ? 'script' : 'element')
        child.remove()
        continue
      }
      // SVG animation that rewrites a link could turn it into javascript: after cleaning.
      if ((tag === 'animate' || tag === 'set' || tag === 'animatetransform' || tag === 'animatemotion') && /href/i.test(child.getAttribute('attributeName') ?? '')) {
        add(removed, 'element')
        child.remove()
        continue
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase()
        const value = attr.value
        if (name.startsWith('on') || name.startsWith('data-sc-removed-')) {
          add(removed, 'handler')
          child.removeAttribute(attr.name)
        } else if (name === 'srcdoc') {
          add(removed, 'element')
          child.removeAttribute(attr.name)
        } else if (URL_ATTRS.has(name) || name.endsWith(':href')) {
          // Browsers ignore spaces and control characters inside the scheme: "java\tscript:".
          const plain = value.replace(/[\u0000- \u007f-\u009f]/g, '').toLowerCase()
          if (/^(javascript|vbscript):/.test(plain)) {
            add(removed, 'jsUrl')
            child.removeAttribute(attr.name)
          } else if (!(plain.startsWith('#') || plain.startsWith('data:') || plain === '')) {
            add(removed, 'outside')
            child.removeAttribute(attr.name)
          }
        } else if (name === 'style' || /url\(|image-set\(|@import/i.test(unescapeCss(value))) {
          // Also SVG attributes such as fill="url(…)" or filter="url(…)" can point at a file.
          child.setAttribute(attr.name, sanitizeCss(value, removed))
        }
      }
      if (tag === 'style') child.textContent = sanitizeCss(child.textContent ?? '', removed)
      walk(child)
    }
  }
  walk(root)
}

/**
 * Clean an SVG picture (spec M2): the same rules as a skin, so no scripts, no handlers and no outside
 * addresses. Parsed as XML, as a picture file is read, and written back as XML. null if it is not an SVG.
 */
export function sanitizeSvg(svg: string, removed: Removed = {}): string | null {
  // Handlers renamed before parsing, as for skins: a page with a Content Security Policy reports every handler it parses.
  const quiet = svg.replace(/^\uFEFF/, '').replace(/<[a-zA-Z][^>]*>/g, (tag) => tag.replace(/([\s/"'])(on[a-zA-Z0-9_-]+\s*=)/gi, '$1data-sc-removed-$2'))
  const doc = new DOMParser().parseFromString(quiet, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length > 0) return null
  // Handlers on the root itself, then everything inside it.
  const holder = doc.createElementNS('http://www.w3.org/2000/svg', 'g')
  holder.appendChild(root.cloneNode(true))
  cleanTree(holder, removed)
  const clean = holder.firstElementChild
  if (!clean) return null
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clean)
}

/** A whole skin, cleaned, with what was taken out. */
export function sanitizeSkin(skin: { html: string; css: string }): { html: string; css: string; removed: Removed } {
  const removed: Removed = {}
  const html = sanitizeHtml(skin.html, removed)
  const css = sanitizeCss(skin.css, removed)
  return { html, css, removed }
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** What was removed, as a person would say it. Empty when nothing was. */
export function describeRemoved(r: Removed): string[] {
  const out: string[] = []
  if (r.script) out.push(`Removed ${plural(r.script, 'script', 'scripts')}: skins cannot run code`)
  if (r.handler) out.push(`Removed ${plural(r.handler, 'event handler', 'event handlers')} (such as onclick): use data-action instead`)
  if (r.jsUrl) out.push(`Removed ${plural(r.jsUrl, 'javascript: link', 'javascript: links')}: skins cannot run code`)
  if (r.element) out.push(`Removed ${plural(r.element, 'element', 'elements')} that could load or run something (such as iframe or form)`)
  if (r.import) out.push(`Removed ${plural(r.import, '@import', '@imports')}: put the CSS in the box itself`)
  if (r.outside) out.push(`Removed ${plural(r.outside, 'outside file or web address', 'outside files or web addresses')}: an exported file never loads from the network, so use data: URLs`)
  return out
}

// ---- starting points: the built-in styles written as skins ----------------------

/** The built-in looks as skins, for "Start from", so nobody starts from an empty box. */
export const SKIN_TEMPLATES: Record<'minimal' | 'bar' | 'line', { label: string; html: string; css: string }> = {
  minimal: {
    label: 'Minimal',
    html: `<div class="pill">
  <button data-action="prev" aria-label="Previous">‹</button>
  <span data-show="count"></span>
  <button data-action="next" aria-label="Next">›</button>
  <button data-action="notes" aria-label="Speaker notes">Notes</button>
  <button data-action="fullscreen" aria-label="Full screen">⛶</button>
</div>`,
    css: `.pill {
  position: fixed; right: 12px; bottom: 12px;
  display: flex; align-items: center; gap: 4px; height: 32px; padding: 0 4px;
  border-radius: 8px; background: rgba(27, 30, 35, .88); backdrop-filter: blur(12px);
  color: #e9ecf0; font: 500 13px system-ui, sans-serif;
  transition: opacity .15s;
}
.sc-hidden .pill { opacity: 0; pointer-events: none; }
.pill button { border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; min-width: 28px; height: 28px; cursor: pointer; }
.pill button:hover { background: rgba(255, 255, 255, .1); }
.pill [data-show] { padding: 0 4px; font-variant-numeric: tabular-nums; }`
  },
  bar: {
    label: 'Bar',
    html: `<nav class="bar">
  <button data-action="prev" aria-label="Previous">←</button>
  <button data-action="next" aria-label="Next">→</button>
  <span data-show="count"></span>
  <div class="parts" data-show="sections"></div>
  <span class="name" data-show="section"></span>
  <button data-action="notes">Notes</button>
  <button data-action="fullscreen">Full screen</button>
</nav>`,
    css: `.bar {
  position: fixed; left: 0; right: 0; bottom: 0; height: 44px; padding: 0 12px;
  display: flex; align-items: center; gap: 8px;
  background: rgba(27, 30, 35, .88); backdrop-filter: blur(12px);
  color: #e9ecf0; font: 500 13px system-ui, sans-serif;
  transition: opacity .15s;
}
.sc-hidden .bar { opacity: 0; pointer-events: none; }
.bar button { border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; height: 28px; padding: 0 8px; cursor: pointer; }
.bar button:hover { background: rgba(255, 255, 255, .1); }
.parts { flex: 1; display: flex; gap: 3px; height: 6px; margin: 0 12px; }
.parts .seg { flex: 1; position: relative; border-radius: 3px; overflow: hidden; background: rgba(255, 255, 255, .18); cursor: pointer; }
.parts .seg::after { content: ''; position: absolute; inset: 0; width: calc(var(--fill) * 100%); background: var(--sc-accent); }
.name { color: #a2abb7; }`
  },
  line: {
    label: 'Line',
    html: `<div class="line"></div>
<div class="pill">
  <button data-action="prev" aria-label="Previous">‹</button>
  <span data-show="count"></span>
  <button data-action="next" aria-label="Next">›</button>
</div>`,
    css: `.line { position: fixed; left: 0; bottom: 0; height: 4px; width: calc(var(--sc-progress) * 100%); background: var(--sc-accent); }
.pill {
  position: fixed; right: 12px; bottom: 16px;
  display: flex; align-items: center; gap: 4px; height: 32px; padding: 0 4px;
  border-radius: 8px; background: rgba(27, 30, 35, .88);
  color: #e9ecf0; font: 500 13px system-ui, sans-serif; transition: opacity .15s;
}
.sc-hidden .pill { opacity: 0; pointer-events: none; }
.pill button { border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; min-width: 28px; height: 28px; cursor: pointer; }`
  }
}
