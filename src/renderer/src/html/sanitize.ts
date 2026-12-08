/**
 * Deck HTML and SVG (html and vector objects) are drawn without their code (spec I 3.6): no <script>,
 * no event handlers, no javascript: links, and nothing that loads another page. Addresses of the deck's
 * own files ("assets/…") are turned into addresses the page can load. Done on a parsed copy, the way
 * the browser reads it, like the skin cleaner of spec C2.
 */

/** Elements that run code or load another page. */
const BANNED = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta', 'base', 'noscript', 'portal'])
const URL_ATTRS = new Set(['href', 'src', 'srcset', 'poster', 'action', 'formaction', 'xlink:href', 'background', 'data', 'ping'])

const isCode = (value: string): boolean => /^(javascript|vbscript):/.test(value.replace(/[\u0000- \u007f-\u009f]/g, '').toLowerCase())

function clean(root: ParentNode, assetUrl: (src: string) => string): void {
  for (const child of [...root.children]) {
    const tag = child.localName.toLowerCase()
    if (BANNED.has(tag)) {
      child.remove()
      continue
    }
    // SVG animation that rewrites a link could make it javascript: after cleaning.
    if ((tag === 'animate' || tag === 'set') && /href/i.test(child.getAttribute('attributeName') ?? '')) {
      child.remove()
      continue
    }
    for (const attr of [...child.attributes]) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on') || name === 'srcdoc') child.removeAttribute(attr.name)
      else if (URL_ATTRS.has(name) || name.endsWith(':href')) {
        if (isCode(attr.value)) child.removeAttribute(attr.name)
        else if (/^assets\//.test(attr.value)) child.setAttribute(attr.name, assetUrl(attr.value))
      } else if (name === 'style' && /url\(/i.test(attr.value)) child.setAttribute(attr.name, attr.value.replace(/url\(\s*(["']?)(assets\/[^"')]+)\1\s*\)/g, (_all, _q: string, src: string) => `url("${assetUrl(src)}")`))
    }
    if (tag === 'template') clean((child as HTMLTemplateElement).content, assetUrl)
    clean(child, assetUrl)
  }
}

/**
 * Markup with every inline handler attribute (onclick=, onerror=…) renamed, as text, before anything parses it.
 * Even an inert parse (DOMParser, a template) makes Chromium check such attributes against the page's Content
 * Security Policy and log a refusal; renamed first, nothing is ever offered.
 */
export const quietHandlers = (html: string): string => html.replace(/<[a-zA-Z][^>]*>/g, (tag) => tag.replace(/([\s/"'])(on[a-zA-Z0-9_-]+\s*=)/gi, '$1data-ss-removed-$2'))

/** Inner HTML of an html object, ready to draw: same markup, minus its code. */
export function drawableHtml(html: string, assetUrl: (src: string) => string): string {
  // Handlers are renamed before parsing too, so a page with a Content Security Policy does not report them.
  const tpl = document.createElement('template')
  tpl.innerHTML = quietHandlers(html)
  clean(tpl.content, assetUrl)
  const box = document.createElement('div')
  box.append(tpl.content)
  return box.innerHTML
}

/** An <svg> element's markup, cleaned, as its root's attributes and its inner markup. Null when it is not an SVG. */
export function drawableSvg(svg: string, assetUrl: (src: string) => string): { attrs: [string, string][]; inner: string } | null {
  const tpl = document.createElement('template')
  tpl.innerHTML = quietHandlers(svg)
  const root = tpl.content.querySelector('svg')
  if (!root) return null
  const holder = document.createElement('div')
  holder.append(root)
  clean(holder, assetUrl)
  const el = holder.querySelector('svg')
  if (!el) return null
  return { attrs: [...el.attributes].map((a) => [a.name, a.value]), inner: el.innerHTML }
}
