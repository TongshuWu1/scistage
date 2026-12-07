/**
 * The deck stylesheet of an imported HTML deck (spec I 3.3): reading it, the rewrite rules that make
 * it draw a slide-sized box the same way the original page drew the window, and the edits that
 * commands make to it (css.setRule, css.setVar).
 *
 * A small reader of its own, not the browser's CSSOM, so that it runs in the main process, in the
 * commands and in tests, and so that what is not understood is kept as written instead of dropped.
 */

export interface Decl {
  prop: string
  value: string
  important: boolean
}
/** A style rule (`h2.title { … }`) or an at-rule (`@media …`), with what is inside its block. */
export interface CssNode {
  kind: 'rule' | 'at'
  /** The selector of a rule; the name of an at-rule without @ ("media"). */
  head: string
  /** What follows an at-rule's name ("screen and (max-width: 800px)"). Empty for rules. */
  prelude: string
  /** False for statements such as `@import "x.css";`. */
  block: boolean
  decls: Decl[]
  rules: CssNode[]
}

// ---- reading -------------------------------------------------------------------

/** Remove comments, keeping strings intact. */
function stripComments(css: string): string {
  let out = ''
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]!
    if (ch === '"' || ch === "'") {
      const end = endOfString(css, i)
      out += css.slice(i, end)
      i = end - 1
    } else if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2)
      i = close < 0 ? css.length : close + 1
      out += ' '
    } else out += ch
  }
  return out
}

/** Index just after the string that starts at i (quotes and backslash escapes respected). */
function endOfString(s: string, i: number): number {
  const q = s[i]
  let j = i + 1
  while (j < s.length && s[j] !== q) {
    if (s[j] === '\\') j++
    else if (s[j] === '\n') break
    j++
  }
  return Math.min(s.length, j + 1)
}

/** Read up to (not including) the first of `stops` at nesting depth 0, outside strings and brackets. */
function readUntil(s: string, i: number, stops: string): { text: string; end: number } {
  let depth = 0
  let j = i
  for (; j < s.length; j++) {
    const ch = s[j]!
    if (ch === '"' || ch === "'") {
      j = endOfString(s, j) - 1
      continue
    }
    if (ch === '\\') {
      j++
      continue
    }
    if (ch === '(' || ch === '[') depth++
    else if ((ch === ')' || ch === ']') && depth > 0) depth--
    else if (depth === 0 && stops.includes(ch)) break
  }
  return { text: s.slice(i, j), end: j }
}

function parseDecl(text: string): Decl | null {
  const colon = readUntil(text, 0, ':')
  if (colon.end >= text.length) return null
  const prop = colon.text.trim()
  if (prop === '') return null
  let value = text.slice(colon.end + 1).trim()
  const important = /!\s*important\s*$/i.test(value)
  if (important) value = value.replace(/!\s*important\s*$/i, '').trim()
  return { prop: prop.startsWith('--') ? prop : prop.toLowerCase(), value, important }
}

/** Read a block's content (top level or inside braces) until a closing brace or the end. */
function parseBlock(s: string, i: number): { decls: Decl[]; rules: CssNode[]; end: number } {
  const decls: Decl[] = []
  const rules: CssNode[] = []
  while (i < s.length) {
    while (i < s.length && /\s|;/.test(s[i]!)) i++
    if (i >= s.length) break
    if (s[i] === '}') return { decls, rules, end: i + 1 }
    if (s[i] === '@') {
      const nameMatch = /^@([A-Za-z-]+)/.exec(s.slice(i))
      const name = (nameMatch?.[1] ?? '').toLowerCase()
      const pre = readUntil(s, i + (nameMatch?.[0].length ?? 1), '{;}')
      if (s[pre.end] === '{') {
        const inner = parseBlock(s, pre.end + 1)
        rules.push({ kind: 'at', head: name, prelude: pre.text.trim().replace(/\s+/g, ' '), block: true, decls: inner.decls, rules: inner.rules })
        i = inner.end
      } else {
        rules.push({ kind: 'at', head: name, prelude: pre.text.trim().replace(/\s+/g, ' '), block: false, decls: [], rules: [] })
        i = s[pre.end] === ';' ? pre.end + 1 : pre.end
      }
      continue
    }
    // A declaration ends at ; or }, a nested rule's selector at {.
    const item = readUntil(s, i, '{;}')
    if (s[item.end] === '{') {
      const inner = parseBlock(s, item.end + 1)
      rules.push({ kind: 'rule', head: item.text.trim().replace(/\s+/g, ' '), prelude: '', block: true, decls: inner.decls, rules: inner.rules })
      i = inner.end
    } else {
      const d = parseDecl(item.text)
      if (d) decls.push(d)
      i = s[item.end] === ';' ? item.end + 1 : item.end
    }
  }
  return { decls, rules, end: i }
}

/** Read a stylesheet. Comments go; everything else is kept in order. */
export function parseCss(css: string): CssNode[] {
  return parseBlock(stripComments(css), 0).rules
}

// ---- writing -------------------------------------------------------------------

const declText = (d: Decl): string => `${d.prop}: ${d.value}${d.important ? ' !important' : ''}`

function nodeText(n: CssNode, indent: string): string {
  const head = n.kind === 'rule' ? n.head : `@${n.head}${n.prelude ? ' ' + n.prelude : ''}`
  if (!n.block) return `${indent}${head};`
  const decls = n.decls.map(declText).join('; ')
  if (n.rules.length === 0) return `${indent}${head} { ${decls}${decls ? ' ' : ''}}`
  const inner = n.rules.map((r) => nodeText(r, indent + '  ')).join('\n')
  return `${indent}${head} {${decls ? ' ' + decls + ';' : ''}\n${inner}\n${indent}}`
}

/** Write a stylesheet back: one rule per line, nested blocks indented, so a person or an AI can read it. */
export function serializeCss(nodes: CssNode[]): string {
  return nodes.map((n) => nodeText(n, '')).join('\n') + (nodes.length > 0 ? '\n' : '')
}

// ---- the rewrite rules (3.3) ----------------------------------------------------

/**
 * Rule 1: `:root` and `html` become `.ss-html`, `body` becomes `.ss-body`: the outer frame elements.
 * Only whole type selectors change: `.body`, `#html`, `[data-x=body]` and `bodyguard` stay as they are.
 */
export function rewriteSelector(sel: string): string {
  const parts: string[] = []
  // Strings and attribute selectors are kept as they are.
  let rest = sel
  while (rest.length > 0) {
    const m = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[[^\]]*\]/.exec(rest)
    const plain = m ? rest.slice(0, m.index) : rest
    parts.push(
      plain
        .replace(/:root\b/g, '.ss-html')
        .replace(/(^|[\s,>+~(])html(?=$|[\s,>+~.:#[),])/g, '$1.ss-html')
        .replace(/(^|[\s,>+~(])body(?=$|[\s,>+~.:#[),])/g, '$1.ss-body')
    )
    if (!m) break
    parts.push(m[0])
    rest = rest.slice(m.index + m[0].length)
  }
  return parts.join('')
}

const VIEWPORT_UNITS: Record<string, string> = { vw: 'cqw', vh: 'cqh', vmin: 'cqmin', vmax: 'cqmax', dvh: 'cqh', svh: 'cqh', lvh: 'cqh', dvw: 'cqw', svw: 'cqw', lvw: 'cqw', dvmin: 'cqmin', svmin: 'cqmin', lvmin: 'cqmin', dvmax: 'cqmax', svmax: 'cqmax', lvmax: 'cqmax' }
/** A number as CSS writes it: 2, -2, 2.25, .5, 1e3. Not part of a name (h1vw) or of another number. */
const NUM = String.raw`(?<![A-Za-z_\d.\-])([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`
const VIEWPORT_RE = new RegExp(`${NUM}(dvmin|svmin|lvmin|dvmax|svmax|lvmax|vmin|vmax|dvh|svh|lvh|dvw|svw|lvw|vw|vh)(?![A-Za-z\\d_-])`, 'g')
const REM_RE = new RegExp(`${NUM}rem(?![A-Za-z\\d_-])`, 'g')

/** Apply `fn` to the parts of a value outside strings and url(…), which are addresses and words, not lengths. */
function outsideStrings(value: string, fn: (plain: string) => string): string {
  const out: string[] = []
  let rest = value
  while (rest.length > 0) {
    const m = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\burl\([^)]*\)/i.exec(rest)
    out.push(fn(m ? rest.slice(0, m.index) : rest))
    if (!m) break
    out.push(m[0])
    rest = rest.slice(m.index + m[0].length)
  }
  return out.join('')
}

/**
 * Rule 2: window units become container units (the frame root is a size container, so 100vw means
 * "slide width" whatever the window), and `Nrem` becomes `calc(N * var(--ss-rem))`, because inside the
 * editor rem would mean the app's own root font size.
 */
export function rewriteUnits(value: string): string {
  return outsideStrings(value, (plain) =>
    plain.replace(VIEWPORT_RE, (_all, n: string, unit: string) => `${n}${VIEWPORT_UNITS[unit.toLowerCase()]}`).replace(REM_RE, (_all, n: string) => `calc(${n} * var(--ss-rem))`)
  )
}

const CONTAINER_UNITS: Record<string, string> = { cqw: 'vw', cqh: 'vh', cqmin: 'vmin', cqmax: 'vmax' }
const CONTAINER_RE = new RegExp(`${NUM}(cqmin|cqmax|cqw|cqh)(?![A-Za-z\\d_-])`, 'g')
const SS_REM_RE = new RegExp(`calc\\(\\s*${NUM}\\s*\\*\\s*var\\(\\s*--ss-rem\\s*\\)\\s*\\)`, 'g')

/**
 * The reverse of rule 2, for showing a value to a person or an agent: `cqw`/`cqh` read as `vw`/`vh` and
 * `calc(N * var(--ss-rem))` as `Nrem`, the units the deck's author wrote. Those rewrites are SciStage's own
 * internals. What is typed back goes through rewriteUnits again, so `rewriteUnits(originalUnits(v))`
 * gives back `v` for any value rewriteUnits made. (The dvh/svh/lvh variants all read back as vh: inside a
 * slide they mean the same size.)
 */
export function originalUnits(value: string): string {
  return outsideStrings(value, (plain) =>
    plain.replace(SS_REM_RE, (_all, n: string) => `${n}rem`).replace(CONTAINER_RE, (_all, n: string, unit: string) => `${n}${CONTAINER_UNITS[unit.toLowerCase()]}`)
  )
}

/** Apply `fn` to every url(…) target in a value. */
export function mapUrls(value: string, fn: (url: string) => string): string {
  return value.replace(/\burl\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"']*?))\s*\)/gi, (_all, a?: string, b?: string, c?: string) => `url("${fn(a ?? b ?? c ?? '').replace(/"/g, '\\"')}")`)
}

// ---- media queries, decided at one size (rule 3) -----------------------------------

const SIZE_FEATURE = /\b(width|height|aspect-ratio|orientation|resolution|device-width|device-height|device-aspect-ratio)\b/i

/** Does this media query depend on the size of the window? Then it is decided once, at the import size. */
export const dependsOnSize = (query: string): boolean => SIZE_FEATURE.test(query)

export interface MediaEnv {
  width: number
  height: number
  /** px per rem/em in a media query (16 unless the deck's root says otherwise; queries ignore the root font size, so 16). */
  em?: number
}

function lengthPx(v: string, env: MediaEnv): number | null {
  const m = /^\s*(-?\d*\.?\d+)\s*(px|em|rem|vw|vh|in|cm|mm|pt)?\s*$/i.exec(v)
  if (!m) return null
  const n = Number(m[1])
  const unit = (m[2] ?? 'px').toLowerCase()
  const em = env.em ?? 16
  return unit === 'px' ? n : unit === 'em' || unit === 'rem' ? n * em : unit === 'vw' ? (n * env.width) / 100 : unit === 'vh' ? (n * env.height) / 100 : unit === 'in' ? n * 96 : unit === 'cm' ? (n * 96) / 2.54 : unit === 'mm' ? (n * 96) / 25.4 : (n * 96) / 72
}

function ratio(v: string): number | null {
  const m = /^\s*(\d*\.?\d+)\s*(?:\/\s*(\d*\.?\d+))?\s*$/.exec(v)
  return m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : null
}

/** The value of a feature in this window, for comparing. */
function featureValue(name: string, env: MediaEnv): number | string | null {
  switch (name.replace(/^device-/, '')) {
    case 'width':
      return env.width
    case 'height':
      return env.height
    case 'aspect-ratio':
      return env.width / env.height
    case 'orientation':
      return env.width >= env.height ? 'landscape' : 'portrait'
    case 'resolution':
      return 1
    // Features that do not depend on size, as a laptop with a mouse would answer them.
    case 'hover':
    case 'any-hover':
      return 'hover'
    case 'pointer':
    case 'any-pointer':
      return 'fine'
    case 'prefers-reduced-motion':
      return 'no-preference'
    case 'prefers-color-scheme':
      return 'light'
    case 'color':
      return 8
    default:
      return null
  }
}

function compareValue(name: string, raw: string, env: MediaEnv): number | null {
  const n = name.replace(/^device-/, '')
  if (n === 'aspect-ratio') return ratio(raw)
  if (n === 'resolution') {
    const m = /^\s*(\d*\.?\d+)\s*(dppx|x|dpi|dpcm)\s*$/i.exec(raw)
    if (!m) return null
    const v = Number(m[1])
    return m[2]!.toLowerCase() === 'dpi' ? v / 96 : m[2]!.toLowerCase() === 'dpcm' ? (v * 2.54) / 96 : v
  }
  if (n === 'color') return Number(raw)
  return lengthPx(raw, env)
}

function cmp(a: number, op: string, b: number): boolean {
  const eps = 1e-9
  switch (op) {
    case '<':
      return a < b - eps
    case '<=':
      return a <= b + eps
    case '>':
      return a > b + eps
    case '>=':
      return a >= b - eps
    default:
      return Math.abs(a - b) <= eps
  }
}

/** One feature in brackets: (min-width: 800px), (orientation: landscape), (width >= 600px), (400px < width < 900px). */
function evalFeature(text: string, env: MediaEnv): boolean {
  const t = text.trim()
  const range = /^(.+?)\s*(<=|>=|<|>|=)\s*([a-z-]+)\s*(?:(<=|>=|<|>|=)\s*(.+))?$/i.exec(t)
  const rangeRev = /^([a-z-]+)\s*(<=|>=|<|>|=)\s*(.+)$/i.exec(t)
  if (rangeRev && featureValue(rangeRev[1]!.toLowerCase(), env) !== null && !t.includes(':')) {
    const name = rangeRev[1]!.toLowerCase()
    const v = featureValue(name, env)
    const b = compareValue(name, rangeRev[3]!, env)
    return typeof v === 'number' && b !== null && cmp(v, rangeRev[2]!, b)
  }
  if (range && !t.includes(':')) {
    const name = range[3]!.toLowerCase()
    const v = featureValue(name, env)
    const a = compareValue(name, range[1]!, env)
    if (typeof v !== 'number' || a === null) return false
    // a < width  is  width > a
    const flip: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '=': '=' }
    if (!cmp(v, flip[range[2]!]!, a)) return false
    if (range[4] && range[5]) {
      const b = compareValue(name, range[5], env)
      return b !== null && cmp(v, range[4], b)
    }
    return true
  }
  const colon = t.indexOf(':')
  const rawName = (colon < 0 ? t : t.slice(0, colon)).trim().toLowerCase()
  const prefix = rawName.startsWith('min-') ? 'min' : rawName.startsWith('max-') ? 'max' : null
  const name = prefix ? rawName.slice(4) : rawName
  const v = featureValue(name, env)
  if (v === null) return false
  if (colon < 0) return v !== 0 && v !== 'none'
  const raw = t.slice(colon + 1).trim()
  if (typeof v === 'string') return raw.toLowerCase() === v
  const b = compareValue(name, raw, env)
  if (b === null) return false
  return prefix === 'min' ? cmp(v, '>=', b) : prefix === 'max' ? cmp(v, '<=', b) : cmp(v, '=', b)
}

/** A condition with and / or / not and brackets, as in `(min-width: 600px) and (not (orientation: portrait))`. */
function evalCondition(text: string, env: MediaEnv): boolean {
  const t = text.trim()
  if (/^not\s/i.test(t)) return !evalCondition(t.slice(4), env)
  const terms: string[] = []
  const ops: string[] = []
  let i = 0
  while (i < t.length) {
    while (i < t.length && /\s/.test(t[i]!)) i++
    if (t[i] === '(') {
      let depth = 0
      let j = i
      for (; j < t.length; j++) {
        if (t[j] === '(') depth++
        else if (t[j] === ')' && --depth === 0) break
      }
      terms.push(t.slice(i + 1, j))
      i = j + 1
    } else {
      const m = /^(and|or)\b/i.exec(t.slice(i))
      if (!m) return false
      ops.push(m[1]!.toLowerCase())
      i += m[0].length
    }
  }
  const values = terms.map((x) => (/^\s*\(|^\s*not\s/i.test(x) || /\)\s*(and|or)\s*\(/i.test(x) ? evalCondition(x, env) : evalFeature(x, env)))
  if (values.length === 0) return false
  return ops.includes('or') ? values.some(Boolean) : values.every(Boolean)
}

/** Does this media query list match a screen of this size? Media type print never does; screen and all do. */
export function mediaMatches(query: string, env: MediaEnv): boolean {
  return query.split(',').some((q) => {
    let t = q.trim().toLowerCase()
    let negate = false
    const m = /^(not|only)\s+/.exec(t)
    if (m) {
      negate = m[1] === 'not'
      t = t.slice(m[0].length)
    }
    let result: boolean
    const type = /^([a-z]+)\b/.exec(t)
    if (type && type[1] !== 'and' && type[1] !== 'not') {
      const ok = type[1] === 'all' || type[1] === 'screen'
      const rest = t.slice(type[0].length).trim().replace(/^and\s+/, '')
      result = ok && (rest === '' || evalCondition(rest, env))
    } else result = evalCondition(t, env)
    return negate ? !result : result
  })
}

// ---- the whole rewrite --------------------------------------------------------------

export interface RewriteOptions {
  /** The size the deck is imported at: size-dependent media queries are decided for it. */
  size: { width: number; height: number }
  /** Where each url() should point (rule 4: against the stylesheet's own address, then copied into the deck). */
  resolveUrl?: (url: string) => string
}
export interface Rewritten {
  /** The slide stylesheet, rules 1-3 applied. */
  css: string
  /** @font-face and @property rules: they do not work inside a shadow root, so they go to the document. */
  docCss: string
  /** @import addresses found (the caller fetches them and puts their text in place before rewriting). */
  imports: string[]
  /** Every url() target, after resolveUrl. */
  urls: string[]
}

/** Rules 1 to 4 and 7 of spec I 3.3 on one stylesheet's text. */
export function rewriteDeckCss(css: string, o: RewriteOptions): Rewritten {
  const doc: CssNode[] = []
  const imports: string[] = []
  const urls: string[] = []
  const resolve = (u: string): string => {
    const to = u.startsWith('data:') || u.startsWith('#') ? u : o.resolveUrl ? o.resolveUrl(u) : u
    if (!to.startsWith('data:') && !to.startsWith('#')) urls.push(to)
    return to
  }
  const value = (v: string): string => rewriteUnits(mapUrls(v, resolve))
  const decls = (ds: Decl[]): Decl[] => ds.map((d) => ({ ...d, value: value(d.value) }))
  const walk = (nodes: CssNode[]): CssNode[] =>
    nodes.flatMap((n): CssNode[] => {
      if (n.kind === 'rule') return [{ ...n, head: rewriteSelector(n.head), decls: decls(n.decls), rules: walk(n.rules) }]
      switch (n.head) {
        case 'font-face':
        case 'property':
          // Font files keep their address (resolved); lengths inside @property stay as written.
          doc.push({ ...n, decls: n.head === 'font-face' ? n.decls.map((d) => ({ ...d, value: mapUrls(d.value, (u) => resolve(u)) })) : n.decls })
          return []
        case 'import': {
          const m = /^(?:url\(\s*)?["']?([^"')\s]+)/.exec(n.prelude)
          if (m) imports.push(m[1]!)
          return []
        }
        case 'charset':
          return []
        case 'media':
          if (dependsOnSize(n.prelude)) return mediaMatches(n.prelude, o.size) ? walk(n.rules) : []
          return [{ ...n, rules: walk(n.rules) }]
        case 'keyframes':
        case '-webkit-keyframes':
          return [{ ...n, rules: n.rules.map((k) => ({ ...k, decls: decls(k.decls) })) }]
        default:
          return [{ ...n, decls: decls(n.decls), rules: walk(n.rules) }]
      }
    })
  const out = walk(parseCss(css))
  return { css: serializeCss(out), docCss: serializeCss(doc), imports, urls: [...new Set(urls)] }
}

// ---- back to the author's form (spec I 9: readable export, agents) -------------------------

/** The reverse of rule 1: `.ss-html` reads as `:root`, `.ss-body` as `body`. (`html` also reads back as `:root`.) */
export function authorSelector(sel: string): string {
  const parts: string[] = []
  let rest = sel
  while (rest.length > 0) {
    const m = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[[^\]]*\]/.exec(rest)
    const plain = m ? rest.slice(0, m.index) : rest
    parts.push(plain.replace(/\.ss-html(?![\w-])/g, ':root').replace(/(^|[\s,>+~(])\.ss-body(?![\w-])/g, '$1body').replace(/\.ss-body(?![\w-])/g, ':is(body)'))
    if (!m) break
    parts.push(m[0])
    rest = rest.slice(m.index + m[0].length)
  }
  return parts.join('')
}

/**
 * A stored deck stylesheet (rules 1 and 2 applied) in the form its author wrote: `:root` and `body`, vw/vh
 * and rem. What the rewrite decided for good (size @media at import size, @import inlined, @font-face moved
 * to the document) stays decided. rewriteDeckCss(authorCss(css)).css gives back `css`.
 */
export function authorCss(css: string): string {
  const decls = (ds: Decl[]): Decl[] => ds.map((d) => ({ ...d, value: originalUnits(d.value) }))
  const walk = (nodes: CssNode[]): CssNode[] =>
    nodes.map((n): CssNode => {
      if (n.kind === 'rule') return { ...n, head: authorSelector(n.head), decls: decls(n.decls), rules: walk(n.rules) }
      if (n.head === 'keyframes' || n.head === '-webkit-keyframes') return { ...n, rules: n.rules.map((k) => ({ ...k, decls: decls(k.decls) })) }
      if (n.head === 'property') return n
      return { ...n, decls: decls(n.decls), rules: walk(n.rules) }
    })
  return serializeCss(walk(parseCss(css)))
}

// ---- edits (css.setRule, css.setVar) ------------------------------------------------------

const sameSelector = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').replace(/\s*([,>+~])\s*/g, '$1').trim() === b.replace(/\s+/g, ' ').replace(/\s*([,>+~])\s*/g, '$1').trim()

/** Set or remove declarations in a node's list. A null or empty value removes the property. */
function patchDecls(decls: Decl[], set: Record<string, string | null>): Decl[] {
  let next = [...decls]
  for (const [prop, v] of Object.entries(set)) {
    const at = next.map((d) => d.prop).lastIndexOf(prop)
    if (v === null || v.trim() === '') {
      next = next.filter((d) => d.prop !== prop)
      continue
    }
    const important = /!\s*important\s*$/i.test(v)
    const decl = { prop, value: v.replace(/!\s*important\s*$/i, '').trim(), important }
    if (at >= 0) next[at] = decl
    else next.push(decl)
  }
  return next
}

/**
 * Edit the top-level rule with this selector (the last one, which wins), or add one at the end.
 * Rules inside @media and the like are not touched: they were decided at import, or depend on printing.
 */
export function setRule(css: string, selector: string, set: Record<string, string | null>): string {
  const nodes = parseCss(css)
  let at = -1
  nodes.forEach((n, i) => {
    if (n.kind === 'rule' && sameSelector(n.head, selector)) at = i
  })
  if (at >= 0) {
    const n = nodes[at]!
    nodes[at] = { ...n, decls: patchDecls(n.decls, set) }
  } else {
    const decls = patchDecls([], set)
    if (decls.length > 0) nodes.push({ kind: 'rule', head: selector.trim(), prelude: '', block: true, decls, rules: [] })
  }
  return serializeCss(nodes)
}

/** The declarations of the top-level rule with this selector (the last one), or null. */
export function ruleDecls(css: string, selector: string): Decl[] | null {
  const found = parseCss(css).filter((n) => n.kind === 'rule' && sameSelector(n.head, selector))
  return found.length > 0 ? found.at(-1)!.decls : null
}

/** The value of a custom property on the frame root (`.ss-html`, which `:root` became), or null. */
export function varValue(css: string, name: string): string | null {
  let value: string | null = null
  for (const n of parseCss(css)) if (n.kind === 'rule' && n.head.split(',').some((s) => s.trim() === '.ss-html')) for (const d of n.decls) if (d.prop === name) value = d.value
  return value
}

/** Change a custom property where the deck sets it on the frame root, or add it there. */
export function setVar(css: string, name: string, value: string | null): string {
  const nodes = parseCss(css)
  let at = -1
  nodes.forEach((n, i) => {
    if (n.kind === 'rule' && n.head.split(',').some((s) => s.trim() === '.ss-html') && n.decls.some((d) => d.prop === name)) at = i
  })
  if (at < 0) return setRule(css, '.ss-html', { [name]: value })
  nodes[at] = { ...nodes[at]!, decls: patchDecls(nodes[at]!.decls, { [name]: value }) }
  return serializeCss(nodes)
}

// ---- which elements a selector reaches --------------------------------------------------

interface Ident {
  tag?: string | undefined
  classes?: string[] | undefined
  id?: string | undefined
}

/** The last compound of each selector in a list: what the rule styles (".slides section h2" → "h2"). */
function subjects(selector: string): string[] {
  return selector.split(',').map((s) => {
    const parts = s
      .trim()
      .replace(/\[[^\]]*\]/g, '')
      .split(/\s*[\s>+~]\s*/)
    return parts.at(-1) ?? ''
  })
}

/** Could this compound selector (h2.title#x:hover) match this element? Pseudo-classes are ignored, so the answer errs towards yes. */
function compoundMatches(compound: string, el: Ident): boolean {
  const c = compound.replace(/::?[a-zA-Z-]+(\([^)]*\))?/g, '')
  if (c === '' || c === '*') return true
  const tag = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(c)?.[0]?.toLowerCase()
  if (tag && tag !== (el.tag ?? 'div')) return false
  for (const m of c.matchAll(/\.([^.#:\s[]+)/g)) if (!(el.classes ?? []).includes(m[1]!)) return false
  for (const m of c.matchAll(/#([^.#:\s[]+)/g)) if (el.id !== m[1]) return false
  return true
}

/** Would a rule with this selector style one of these frame elements? (css.setRule refuses those: the frame carries no content.) */
export function selectorReachesFrame(selector: string, frames: Ident[]): boolean {
  if (/(^|[^\w-])(\.ss-html|\.ss-body|\.ss-frame|:root|:host)(?![\w-])/.test(selector)) return true
  return subjects(selector).some((compound) => {
    const plain = compound.replace(/::?[a-zA-Z-]+(\([^)]*\))?/g, '')
    if (plain === '' || plain === '*') return true
    if (/^(html|body)\b/i.test(plain)) return true
    return frames.some((f) => compoundMatches(compound, f))
  })
}
