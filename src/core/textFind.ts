import type { Component, Deck } from './schema'
import type { RichText, Run, TextRun } from './richtext'

/**
 * Finding and replacing words across a presentation, for Claude (AI trial 2: "update it everywhere" took one read per
 * slide, and changing a few words meant rewriting the whole text from an older read). Both work on the text as it is
 * now and keep everything else: other words, runs and their formatting, paragraphs.
 *
 * Where text lives: text boxes and shapes (`props.content`), table cells (imported decks), speaker notes, equation
 * source (`latex` objects and inline math runs) and, for finding only, object names. Inline math is an atom: a match
 * never runs from text into math.
 */

export type Where = 'text' | 'notes' | 'equation' | 'name'
export interface FindOptions {
  find: string
  matchCase?: boolean
  /** Only where the match is not part of a longer word or number: "12" then misses "2012". */
  wholeWord?: boolean
}
export interface Hit {
  slideId: string
  /** The slide's number, from 1. */
  number: number
  /** null for speaker notes. */
  objectId: string | null
  where: Where
  snippet: string
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The search as a regular expression (global). */
export function matcher(o: FindOptions): RegExp {
  const core = escape(o.find)
  const body = o.wholeWord ? `(?<![\\p{L}\\p{N}_])${core}(?![\\p{L}\\p{N}_])` : core
  return new RegExp(body, `gu${o.matchCase ? '' : 'i'}`)
}

/** About 60 characters around a match, on one line. */
export function snippetAt(text: string, start: number, end: number, insert?: string): string {
  const flat = (s: string): string => s.replace(/\s+/g, ' ')
  const a = Math.max(0, start - 25)
  const b = Math.min(text.length, end + 25)
  return `${a > 0 ? '…' : ''}${flat(text.slice(a, start))}${flat(insert ?? text.slice(start, end))}${flat(text.slice(end, b))}${b < text.length ? '…' : ''}`
}

const isText = (r: Run): r is TextRun => 'text' in r
const lastIndex = <T>(xs: readonly T[], ok: (x: T, i: number) => boolean): number => {
  for (let i = xs.length - 1; i >= 0; i--) if (ok(xs[i]!, i)) return i
  return -1
}

/** Each stretch of text runs in a paragraph (math runs split them), as [first run index, runs]. */
function stretches(runs: readonly Run[]): [number, TextRun[]][] {
  const out: [number, TextRun[]][] = []
  let cur: TextRun[] = []
  let at = 0
  runs.forEach((r, i) => {
    if (isText(r)) {
      if (cur.length === 0) at = i
      cur.push(r)
    } else if (cur.length > 0) {
      out.push([at, cur])
      cur = []
    }
  })
  if (cur.length > 0) out.push([at, cur])
  return out
}

/** Every searchable piece of a presentation, in slide order. */
interface Piece {
  slideId: string
  number: number
  objectId: string | null
  where: Where
  text: string
}
function* pieces(deck: Deck, slideIds?: readonly string[], ids?: readonly string[], withNames = true): Generator<Piece> {
  for (const [i, slide] of deck.slides.entries()) {
    if (slideIds && !slideIds.includes(slide.id)) continue
    const base = { slideId: slide.id, number: i + 1 }
    const rich = function* (c: Component, content: RichText): Generator<Piece> {
      for (const p of content) {
        for (const [, runs] of stretches(p.runs)) yield { ...base, objectId: c.id, where: 'text', text: runs.map((r) => r.text).join('') }
        for (const r of p.runs) if ('math' in r) yield { ...base, objectId: c.id, where: 'equation', text: r.math }
      }
    }
    const walk = function* (cs: readonly Component[]): Generator<Piece> {
      for (const c of cs) {
        if (!ids || ids.includes(c.id)) {
          if (withNames && c.name) yield { ...base, objectId: c.id, where: 'name', text: c.name }
          const props = (c as { props?: Record<string, unknown> }).props ?? {}
          if (Array.isArray(props['content'])) yield* rich(c, props['content'] as RichText)
          if (c.type === 'table') for (const row of c.props.rows) for (const cell of row.cells) yield* rich(c, cell.content)
          if (c.type === 'latex') yield { ...base, objectId: c.id, where: 'equation', text: c.props.latex }
        }
        if (c.type === 'group') yield* walk(c.children)
      }
    }
    yield* walk(slide.components)
    if (!ids && slide.notes) yield { ...base, objectId: null, where: 'notes', text: slide.notes }
  }
}

/** find_text: every match, in slide order. */
export function findText(deck: Deck, o: FindOptions, slideIds?: readonly string[], ids?: readonly string[]): Hit[] {
  if (!o.find) return []
  const re = matcher(o)
  const out: Hit[] = []
  for (const p of pieces(deck, slideIds, ids)) {
    for (const m of p.text.matchAll(re)) out.push({ slideId: p.slideId, number: p.number, objectId: p.objectId, where: p.where, snippet: snippetAt(p.text, m.index, m.index + m[0].length) })
  }
  return out
}

/**
 * Replace every match in a stretch of text runs. The replacement takes the formatting of the run where its match
 * starts; the rest of the match is cut from the runs it covered. Runs left empty are dropped (one stays).
 */
export function replaceInRuns(runs: readonly TextRun[], re: RegExp, replace: string): { runs: TextRun[]; count: number; before: string; after: string; first: number | null } {
  const text = runs.map((r) => r.text).join('')
  const matches = [...text.matchAll(re)].map((m) => [m.index, m.index + m[0].length] as const).filter(([s, e]) => e > s)
  if (matches.length === 0) return { runs: [...runs], count: 0, before: text, after: text, first: null }
  const out = runs.map((r) => ({ ...r }))
  const starts: number[] = []
  let pos = 0
  for (const r of runs) {
    starts.push(pos)
    pos += r.text.length
  }
  // From the last match back, so earlier offsets stay right.
  for (const [s, e] of [...matches].reverse()) {
    const i = lastIndex(starts, (x, k) => x <= s && s < x + runs[k]!.text.length)
    const j = lastIndex(starts, (x, k) => x < e && e <= x + runs[k]!.text.length)
    const si = s - starts[i]!
    const ej = e - starts[j]!
    if (i === j) out[i]!.text = out[i]!.text.slice(0, si) + replace + out[i]!.text.slice(ej)
    else {
      out[i]!.text = out[i]!.text.slice(0, si) + replace
      for (let k = i + 1; k < j; k++) out[k]!.text = ''
      out[j]!.text = out[j]!.text.slice(ej)
    }
  }
  const kept = out.filter((r) => r.text !== '')
  const after = out.map((r) => r.text).join('')
  return { runs: kept.length > 0 ? kept : [out[0]!], count: matches.length, before: text, after, first: matches[0]![0] }
}

// ---- text.replace ----

/**
 * Whether LaTeX still draws, or why not. Set by the editor (KaTeX lives there); without it every equation counts as fine.
 * A replacement that would break an equation is left out and reported, never applied.
 */
let latexCheck: ((tex: string) => string | null) | null = null
export function setLatexCheck(fn: ((tex: string) => string | null) | null): void {
  latexCheck = fn
}

export interface ReplaceParams extends FindOptions {
  replace: string
  slideIds?: string[] | undefined
  ids?: string[] | undefined
  /** When given, the number of matches must be exactly this, or nothing changes. */
  expectCount?: number | undefined
}
export interface Changed {
  slideId: string
  objectId: string | null
  where: Where
  count: number
  before: string
  after: string
}
export interface Skipped {
  slideId: string
  objectId: string | null
  before: string
  why: string
}

/** text.replace: the deck with every match replaced, or why not. Names are not replaced. */
export function replaceText(deck: Deck, p: ReplaceParams): { ok: true; deck: Deck; count: number; changed: Changed[]; skipped: Skipped[] } | { ok: false; error: string } {
  if (!p.find) return { ok: false, error: '"find" is empty.' }
  const hits = findText(deck, p, p.slideIds, p.ids).filter((h) => h.where !== 'name')
  if (hits.length === 0) return { ok: false, error: `No text matches "${p.find}"${p.slideIds ? ' on those slides' : ''}${p.ids ? ' in those objects' : ''}.` }
  if (p.expectCount !== undefined && hits.length !== p.expectCount) {
    const list = hits.slice(0, 20).map((h) => `- slide ${h.number} (${h.slideId}), ${h.objectId ?? 'speaker notes'}, ${h.where}: "${h.snippet}"`)
    return { ok: false, error: [`Expected ${p.expectCount} match${p.expectCount === 1 ? '' : 'es'} of "${p.find}", found ${hits.length}. Nothing was replaced. The matches:`, ...list, ...(hits.length > 20 ? [`(and ${hits.length - 20} more)`] : [])].join('\n') }
  }
  const re = (): RegExp => matcher(p)
  const changed: Changed[] = []
  const skipped: Skipped[] = []
  let count = 0
  const note = (slideId: string, objectId: string | null, where: Where, r: { count: number; before: string; after: string; first: number | null }): void => {
    if (r.count === 0 || r.first === null) return
    count += r.count
    const end = r.first + (r.before.slice(r.first).match(re())?.[0].length ?? p.find.length)
    const entry = changed.find((c) => c.slideId === slideId && c.objectId === objectId && c.where === where)
    if (entry) entry.count += r.count
    else changed.push({ slideId, objectId, where, count: r.count, before: snippetAt(r.before, r.first, end), after: snippetAt(r.before, r.first, end, p.replace) })
  }
  /** A piece of equation source: replaced only if it still draws. */
  const tex = (slideId: string, objectId: string, source: string): string => {
    const r = replaceInRuns([{ text: source }], re(), p.replace)
    if (r.count === 0) return source
    const problem = latexCheck ? latexCheck(r.after) : null
    if (problem) {
      skipped.push({ slideId, objectId, before: snippetAt(source, r.first!, r.first! + (source.slice(r.first!).match(re())?.[0].length ?? 0)), why: `the equation would no longer draw: ${problem}` })
      return source
    }
    note(slideId, objectId, 'equation', r)
    return r.after
  }
  const rich = (slideId: string, objectId: string, content: RichText): RichText =>
    content.map((para) => {
      const out: Run[] = []
      let changedHere = false
      const groups = stretches(para.runs)
      let k = 0
      while (k < para.runs.length) {
        const g = groups.find(([at]) => at === k)
        if (g) {
          const r = replaceInRuns(g[1], re(), p.replace)
          if (r.count > 0) {
            changedHere = true
            note(slideId, objectId, 'text', r)
          }
          out.push(...r.runs)
          k += g[1].length
          continue
        }
        const run = para.runs[k]!
        if ('math' in run) {
          const math = tex(slideId, objectId, run.math)
          if (math !== run.math) changedHere = true
          out.push(math === run.math ? run : { ...run, math })
        } else out.push(run)
        k++
      }
      return changedHere ? { ...para, runs: out } : para
    })
  const walk = (slideId: string, cs: readonly Component[]): Component[] =>
    cs.map((c) => {
      let next: Component = c
      if (!p.ids || p.ids.includes(c.id)) {
        const props = (c as { props?: Record<string, unknown> }).props
        if (props && Array.isArray(props['content'])) {
          const content = rich(slideId, c.id, props['content'] as RichText)
          if (content.some((x, i) => x !== (props['content'] as RichText)[i])) next = { ...next, props: { ...props, content } } as Component
        }
        if (next.type === 'table') {
          const t = next
          const rows = t.props.rows.map((row) => {
            const cells = row.cells.map((cell) => {
              const content = rich(slideId, c.id, cell.content)
              return content.some((x, i) => x !== cell.content[i]) ? { ...cell, content } : cell
            })
            return cells.some((x, i) => x !== row.cells[i]) ? { ...row, cells } : row
          })
          if (rows.some((x, i) => x !== t.props.rows[i])) next = { ...t, props: { ...t.props, rows } }
        }
        if (next.type === 'latex') {
          const latex = tex(slideId, c.id, next.props.latex)
          if (latex !== next.props.latex) next = { ...next, props: { ...next.props, latex } }
        }
      }
      if (next.type === 'group') {
        const children = walk(slideId, next.children)
        if (children.some((x, i) => x !== (next as { children: Component[] }).children[i])) next = { ...next, children }
      }
      return next
    })
  const slides = deck.slides.map((slide) => {
    if (p.slideIds && !p.slideIds.includes(slide.id)) return slide
    const components = walk(slide.id, slide.components)
    let notes = slide.notes
    if (!p.ids && notes) {
      const r = replaceInRuns([{ text: notes }], re(), p.replace)
      if (r.count > 0) {
        note(slide.id, null, 'notes', r)
        notes = r.after
      }
    }
    return components.some((x, i) => x !== slide.components[i]) || notes !== slide.notes ? { ...slide, components, notes } : slide
  })
  if (count === 0) return { ok: false, error: `Nothing was replaced: ${skipped.map((s) => `${s.objectId ?? 'notes'} on ${s.slideId}: ${s.why}`).join('; ')}` }
  return { ok: true, deck: { ...deck, slides }, count, changed, skipped }
}
