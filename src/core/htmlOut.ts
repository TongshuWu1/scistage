import { originalUnits } from './css'

/**
 * The readable side of an exported HTML deck (spec I 9): markup indented one element per line, and the hash
 * that tells a re-import whether the HTML was edited since SciStage wrote it.
 *
 * Indenting only adds whitespace between elements that HTML lays out as blocks by default, and only where an
 * element holds nothing but such elements. Text, inline elements, pre/textarea/script/style, svg and math are
 * written exactly as they came. A deck stylesheet can still make a div inline-block, where whitespace would
 * show as a gap, so the player removes whitespace-only text between elements of a slide before drawing it.
 */

const BLOCK = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'details', 'dialog', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'li', 'main', 'nav', 'ol', 'p', 'section', 'summary', 'table', 'tbody',
  'td', 'template', 'tfoot', 'th', 'thead', 'tr', 'ul', 'caption', 'colgroup', 'col'
])
/** Elements whose contents are written exactly as they are. */
const VERBATIM = new Set(['pre', 'textarea', 'script', 'style', 'svg', 'math', 'title', 'code'])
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
const isBlockEl = (n: Node): n is El => typeof n !== 'string' && (BLOCK.has(n.tag) || n.tag === 'section')
/** Its children go one per line: it is a block that holds only block elements (and whitespace or comments). */
const opens = (n: El): boolean =>
  BLOCK.has(n.tag) && n.kids.length > 0 && n.kids.every((k) => (typeof k === 'string' ? k.trim() === '' || k.startsWith('<!--') : isBlockEl(k))) && n.kids.some((k) => typeof k !== 'string')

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
 * Markup with one block element per line, indented. Only whitespace between block elements that hold no
 * text changes; `stripBetween(indentHtml(x))` equals `stripBetween(x)` (see the tests).
 */
export function indentHtml(html: string, pad = '  '): string {
  const nodes = parse(html)
  // At the top level only whitespace-only text may be dropped; anything else is kept in order.
  if (nodes.some((n) => typeof n === 'string' && n.trim() !== '' && !n.startsWith('<!--'))) return html
  const out: string[] = []
  write(nodes, 0, pad, out)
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
    return Object.fromEntries(
      Object.entries(o).map(([k, x]) => {
        if (styled && k === 'style' && x !== null && typeof x === 'object' && !Array.isArray(x)) {
          return [k, Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([p, val]) => [p, typeof val === 'string' ? originalUnits(val) : val]))]
        }
        return [k, walk(x, k)]
      })
    )
  }
  return walk(value, null) as T
}
