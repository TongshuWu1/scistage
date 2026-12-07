import { authorCss, authorSelector, originalUnits, parseCss, rewriteSelector, type CssNode } from './css'
import { DEFAULT_TAG, nudgeOf, walkTree } from './html'
import type { Deck } from './schema'

/**
 * The readable side of an exported HTML deck (spec I 9): markup indented one element per line, and the hash
 * that tells a re-import whether the HTML was edited since SciStage wrote it.
 *
 * Indenting only adds whitespace with a line break between elements, inside an element that holds elements
 * and no text of its own (an element holding only inline formatting such as <b> and <i> stays on one line).
 * Text, pre/textarea/script/style, svg and math are written exactly as they came. Whitespace can show in
 * layout (between inline-block cards), so the player removes whitespace-only text with a line break from the
 * slides before drawing them (stripIndentation), and the page draws exactly what the editor draws.
 */

/** Elements whose contents are written exactly as they are. */
const VERBATIM = new Set(['pre', 'textarea', 'script', 'style', 'svg', 'math', 'title', 'code'])
/** Inline formatting: an element holding only these stays on one line. */
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr'])
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

interface El {
  tag: string
  open: string
  close: string
  kids: Node[]
}
type Node = El | string

const TOKEN = /<!--[\s\S]*?-->|<\/([A-Za-z][\w:-]*)\s*>|<([A-Za-z][\w:-]*)(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>|[^<]+|</g

/** A small parser for well-formed markup (as React writes it). Unclosed elements end with their parent. */
function parse(html: string): Node[] {
  const root: El = { tag: '#root', open: '', close: '', kids: [] }
  const stack: El[] = [root]
  let m: RegExpExecArray | null
  TOKEN.lastIndex = 0
  while ((m = TOKEN.exec(html))) {
    const top = stack.at(-1)!
    const [text, closing, opening] = m
    if (VERBATIM.has(top.tag) && !(closing && closing.toLowerCase() === top.tag)) {
      // Inside a verbatim element everything up to its own end tag is kept as text.
      const end = new RegExp(`</${top.tag}\\s*>`, 'ig')
      end.lastIndex = m.index
      const e = end.exec(html)
      const stop = e ? e.index : html.length
      top.kids.push(html.slice(m.index, stop))
      top.close = e ? e[0] : ''
      stack.pop()
      TOKEN.lastIndex = e ? e.index + e[0].length : html.length
      continue
    }
    if (closing) {
      const name = closing.toLowerCase()
      const at = stack.map((s) => s.tag).lastIndexOf(name)
      if (at > 0) {
        stack[at]!.close = text
        stack.length = at
      } else top.kids.push(text)
    } else if (opening) {
      const tag = opening.toLowerCase()
      const el: El = { tag, open: text, close: '', kids: [] }
      top.kids.push(el)
      if (!VOID.has(tag) && !text.endsWith('/>')) {
        stack.push(el)
        if (VERBATIM.has(tag)) {
          const end = new RegExp(`</${tag}\\s*>`, 'ig')
          end.lastIndex = TOKEN.lastIndex
          const e = end.exec(html)
          const stop = e ? e.index : html.length
          if (stop > TOKEN.lastIndex) el.kids.push(html.slice(TOKEN.lastIndex, stop))
          el.close = e ? e[0] : ''
          stack.pop()
          TOKEN.lastIndex = e ? e.index + e[0].length : html.length
        }
      }
    } else top.kids.push(text)
  }
  return root.kids
}

const flat = (n: Node): string => (typeof n === 'string' ? n : n.open + n.kids.map(flat).join('') + n.close)
/** Its children go one per line: it holds elements and no text, and not only inline formatting. */
const opens = (n: El): boolean => {
  if (VERBATIM.has(n.tag)) return false
  const els = n.kids.filter((k): k is El => typeof k !== 'string')
  if (els.length === 0) return false
  if (!n.kids.every((k) => typeof k !== 'string' || k.trim() === '' || k.startsWith('<!--'))) return false
  return !els.every((k) => INLINE.has(k.tag))
}

function write(nodes: Node[], depth: number, pad: string, out: string[]): void {
  for (const n of nodes) {
    if (typeof n === 'string') {
      if (n.trim() === '') continue
      out.push(pad.repeat(depth) + n.trim())
    } else if (opens(n)) {
      out.push(pad.repeat(depth) + n.open)
      write(n.kids, depth + 1, pad, out)
      out.push(pad.repeat(depth) + n.close)
    } else out.push(pad.repeat(depth) + flat(n))
  }
}

/**
 * Markup with one element per line, indented (`depth` levels to start with). Only the start of a line is
 * indented: nothing inside pre, textarea, script, style, svg, math or code changes. Only whitespace between elements of an element that holds no
 * text changes; `stripBetween(indentHtml(x))` equals `stripBetween(x)` (see the tests).
 */
export function indentHtml(html: string, pad = '  ', depth = 0): string {
  const nodes = parse(html)
  // At the top level only whitespace-only text may be dropped; anything else is kept in order.
  if (nodes.some((n) => typeof n === 'string' && n.trim() !== '' && !n.startsWith('<!--'))) return html
  const out: string[] = []
  write(nodes, depth, pad, out)
  return out.join('\n')
}

/** The whitespace indentHtml adds, taken away again: whitespace-only text between two tags outside verbatim elements. */
export function stripBetween(html: string): string {
  return parse(html).map(function strip(n: Node): string {
    if (typeof n === 'string') return n.trim() === '' ? '' : n
    if (VERBATIM.has(n.tag)) return flat(n)
    return n.open + n.kids.map(strip).join('') + n.close
  }).join('')
}

/**
 * A hash for each element that carries a SciStage identity (data-ss-id), over its whole subtree:
 * contentHash(stripBetween(el.outerHTML)). Written into the exported page (script#ss-hashes) from the DOM
 * the page's markup parses to, before indenting; the importer recomputes it from DOMParser output and
 * treats an element whose hash still matches as unedited (spec I 9).
 */
export function elementHashes(root: ParentNode): Record<string, string> {
  const out: Record<string, string> = {}
  for (const el of root.querySelectorAll('[data-ss-id]')) {
    const id = el.getAttribute('data-ss-id')
    if (id) out[id] = contentHash(stripBetween(el.outerHTML))
  }
  return out
}

/**
 * A short fingerprint of a text: two 32-bit FNV-1a hashes with different seeds, as 16 hex digits. Not for
 * security; it only tells whether the exported markup is still exactly what SciStage wrote.
 */
export function contentHash(text: string): string {
  const s = text.replace(/\r\n?/g, '\n')
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0
    b = (b ^ (b >>> 15)) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/**
 * A slide (or any part of a deck) as an agent reads it: inline styles of HTML identities and styled spans in the
 * units the deck's author wrote (vh, rem), not the stored container form. Commands take these units back and
 * store them the import's way (htmlCommands forward), so what an agent reads it can write unchanged.
 */
export function forAgent<T>(value: T): T {
  const walk = (v: unknown, key: string | null): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, null))
    if (v === null || typeof v !== 'object') return v
    const o = v as Record<string, unknown>
    const styled = key === 'html' || key === 'span'
    const out = Object.fromEntries(
      Object.entries(o).map(([k, x]) => {
        if (styled && k === 'style' && x !== null && typeof x === 'object' && !Array.isArray(x)) {
          return [k, Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([p, val]) => [p, typeof val === 'string' ? originalUnits(val) : val]))]
        }
        return [k, walk(x, k)]
      })
    )
    // An item of a flow drawn a few pixels from its place (C2.2): said plainly, in px as the author writes them.
    const nudge = key === 'html' ? nudgeOf(o['style'] as Record<string, string> | undefined) : null
    return nudge ? { ...out, nudge: { x: nudge.x, y: nudge.y, unit: 'px', by: nudge.by === 'translate' ? 'translate' : 'position: relative; left/top' } } : out
  }
  return walk(value, null) as T
}

/** One compound selector such as `h1.title#top` or `.card`, or null when it has combinators or pseudo parts. */
function compound(sel: string): { tag: string | null; id: string | null; classes: string[] } | null {
  const m = /^([a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(sel.trim())
  if (!m || (!m[1] && !m[2])) return null
  const parts = m[2]!.match(/[.#][\w-]+/g) ?? []
  const ids = parts.filter((p) => p.startsWith('#'))
  if (ids.length > 1) return null
  return { tag: m[1]?.toLowerCase() ?? null, id: ids[0]?.slice(1) ?? null, classes: parts.filter((p) => p.startsWith('.')).map((p) => p.slice(1)) }
}

/** A selector text in the form commands take: whitespace and the spaces around combinators made the same. */
const norm = (s: string): string => s.replace(/\s+/g, ' ').replace(/\s*([,>+~])\s*/g, '$1').trim()
/** Whether `wanted` (one selector) appears in the rule's selector list, alone or as part of a longer selector. */
function mentions(head: string, wanted: string): boolean {
  const w = norm(wanted)
  return head.split(',').some((one) => {
    const o = norm(one)
    if (o === w) return true
    const i = o.indexOf(w)
    if (i < 0) return false
    const before = o[i - 1]
    const after = o[i + w.length]
    return (before === undefined || /[\s>+~(]/.test(before) || /^[.#[:]/.test(w)) && (after === undefined || /[\s>+~.:#[),]/.test(after))
  })
}

export interface StyleRule {
  /** In the deck author's form (:root, body), as css.setRule takes it. */
  selector: string
  /** The @media or @supports conditions it sits in, outermost first. Empty: always applies. */
  within: string[]
  /** Its declarations, in the author's units (vh, rem). */
  css: string
  /** How many objects of the deck the selector names directly, when it is one simple part such as ".card" or "h2.title"; null otherwise. */
  usedBy: number | null
}

/**
 * The deck stylesheet for an agent (spec I 9, get_styles): the whole sheet in the author's form, or the rules
 * that mention one selector (".card" finds ".card" and ".card h3").
 */
export function stylesForAgent(deck: Deck, selector?: string): { css: string } | { rules: StyleRule[] } | null {
  const css = deck.styles?.css
  if (css === undefined) return null
  if (!selector) return { css: authorCss(css) }
  const wanted = rewriteSelector(selector)
  const objects = deck.slides.flatMap((s) => walkTree(s.components))
  const count = (sel: string): number | null => {
    const c = compound(authorSelector(sel))
    if (!c) return null
    return objects.filter((o) => {
      const h = o.html
      if (!h) return false
      if (c.tag && (h.tag ?? DEFAULT_TAG[o.type] ?? 'div') !== c.tag) return false
      if (c.id && h.id !== c.id) return false
      return c.classes.every((k) => h.classes?.includes(k))
    }).length
  }
  const rules: StyleRule[] = []
  const walk = (nodes: CssNode[], within: string[]): void => {
    for (const n of nodes) {
      if (n.kind === 'rule') {
        if (mentions(n.head, wanted)) {
          rules.push({
            selector: authorSelector(n.head),
            within,
            css: n.decls.map((d) => `${d.prop}: ${originalUnits(d.value)}${d.important ? ' !important' : ''}`).join('; '),
            usedBy: n.head.includes(',') ? null : count(n.head)
          })
        }
        walk(n.rules, within)
      } else if (n.head === 'media' || n.head === 'supports' || n.head === 'layer' || n.head === 'container') walk(n.rules, [...within, `@${n.head} ${n.prelude}`.trim()])
    }
  }
  walk(parseCss(css), [])
  return { rules }
}
