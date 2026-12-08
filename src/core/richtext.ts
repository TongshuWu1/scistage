import { z } from 'zod'
import { FontChoice } from './theme'
import { HtmlIdentity, SpanMark } from './html'

/**
 * Rich text in text boxes and shapes: a list of paragraphs, each a list of runs.
 * Kept small and readable on purpose, so it can be written by hand or by a coding agent.
 * A run without a mark inherits it from the box (font, size, colour, bold, italic).
 */

const marks = {
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  code: z.boolean().optional(),
  superscript: z.boolean().optional(),
  subscript: z.boolean().optional(),
  color: z.string().optional(),
  highlight: z.string().optional(),
  font: FontChoice.optional(),
  /** Font size in slide pixels. */
  size: z.number().positive().optional(),
  /** A web address, or "#slide-id" to jump to a slide. */
  link: z.string().optional()
}

export const TextRun = z.object({
  text: z.string(),
  ...marks,
  /** A styled span from an HTML deck (<span class="hl">). Never merged with a neighbour, even an equal one. */
  span: SpanMark.optional()
})
/** Inline math, written in LaTeX and drawn with KaTeX. */
export const MathRun = z.object({ math: z.string(), color: marks.color, size: marks.size })
export const Run = z.union([TextRun, MathRun])

export const Paragraph = z.object({
  type: z.literal('p').default('p'),
  list: z.enum(['bullet', 'number']).nullable().default(null),
  /** Indent level, 0 to 4. */
  level: z.number().int().min(0).max(4).default(0),
  /** Left out = use the box's alignment. */
  align: z.enum(['left', 'center', 'right']).optional(),
  /** Line height as a multiple of the font size. Left out = 1.3. */
  lineSpacing: z.number().positive().optional(),
  /** Extra space above and below, in slide pixels. */
  spaceBefore: z.number().min(0).optional(),
  spaceAfter: z.number().min(0).optional(),
  /** The element this paragraph was in an HTML deck, such as li.done. Its classes are kept. */
  html: HtmlIdentity.optional(),
  runs: z.array(Run).default([])
})

export const RichText = z.array(Paragraph)

export type TextRun = z.infer<typeof TextRun>
export type MathRun = z.infer<typeof MathRun>
export type Run = z.infer<typeof Run>
export type Paragraph = z.infer<typeof Paragraph>
export type RichText = z.infer<typeof RichText>
export type MarkKey = keyof typeof marks

export const isMath = (r: Run): r is MathRun => 'math' in r

const para = (runs: Run[]): Paragraph => ({ type: 'p', list: null, level: 0, runs })

/** Plain text to rich text: one paragraph per line, no formatting. Used to open older projects. */
export function fromPlain(text: string): RichText {
  return text.split('\n').map((line) => para(line === '' ? [] : [{ text: line }]))
}

/** The words only, one line per paragraph. Math shows as its LaTeX source. */
export function toPlain(content: RichText): string {
  return content.map((p) => p.runs.map((r) => (isMath(r) ? r.math : r.text)).join('')).join('\n')
}

export function isEmpty(content: RichText): boolean {
  return content.every((p) => p.runs.every((r) => !isMath(r) && r.text === ''))
}

/**
 * What an emptied box keeps (W18.2): nothing, or one empty paragraph that keeps the first paragraph's list, so a
 * bulleted part left empty is still bulleted when it is next typed in. Backspace on the empty bullet makes it plain.
 */
export function emptyContent(content: RichText): RichText {
  const list = content[0]?.list ?? null
  return list ? [{ type: 'p', list, level: 0, runs: [] }] : []
}

/** Every paragraph of the box made this kind of list, or plain (null); an empty box keeps one empty paragraph of it. */
export function setListAll(content: RichText, kind: 'bullet' | 'number' | null): RichText {
  if (isEmpty(content)) return emptyContent(kind ? [{ type: 'p', list: kind, level: 0, runs: [] }] : [])
  return content.map((p) => ({ ...p, list: kind, level: kind ? p.level : 0 }))
}

/**
 * Projects saved before rich text stored a plain string in props.text.
 * Turn it into props.content when a file is read. Applied to text boxes and shapes.
 */
export function migrateTextProps(props: unknown): unknown {
  if (typeof props !== 'object' || props === null) return props
  const { text, ...rest } = props as Record<string, unknown>
  if ('content' in rest || typeof text !== 'string') return rest
  return { ...rest, content: fromPlain(text) }
}

/** Remove one kind of mark from every run, so the box-wide setting shows everywhere. */
export function clearMark(content: RichText, key: MarkKey): RichText {
  return content.map((p) => ({
    ...p,
    runs: mergeRuns(
      p.runs.map((r) => {
        if (!(key in r)) return r
        const { [key]: _removed, ...rest } = r as Record<string, unknown>
        return rest as Run
      })
    )
  }))
}

/** Set a paragraph property on every paragraph; undefined removes it. */
export function setParagraphs(content: RichText, patch: Partial<Pick<Paragraph, 'align' | 'lineSpacing' | 'spaceBefore' | 'spaceAfter'>>): RichText {
  return content.map((p) => {
    const next: Paragraph = { ...p, ...patch }
    for (const k of Object.keys(patch) as (keyof typeof patch)[]) if (patch[k] === undefined) delete next[k]
    return next
  })
}

/**
 * The one rule for a text box's weight, wherever it is drawn (editor, thumbnails, show, PDF, export, a flow
 * layout): not bold = the weight, else regular (400); bold = at least 700, or the weight if it is heavier.
 * So `weight: 600` gives a semibold title, and Bold always reads as bold.
 */
export function boxWeight(box: { bold: boolean; weight?: number }): number {
  return box.bold ? Math.max(700, box.weight ?? 700) : (box.weight ?? 400)
}

/** True when every text run has the mark (and there is some text). Used to fold "all bold" into the box setting. */
export function everyRunHas(content: RichText, key: 'bold' | 'italic'): boolean {
  const texts = content.flatMap((p) => p.runs).filter((r): r is TextRun => !isMath(r) && r.text !== '')
  return texts.length > 0 && texts.every((r) => r[key] === true)
}

/** Put the mark on every text run. The opposite of folding: lets one word be un-bolded while editing. */
export function setOnEveryRun(content: RichText, key: 'bold' | 'italic'): RichText {
  return content.map((p) => ({ ...p, runs: p.runs.map((r) => (isMath(r) ? r : { ...r, [key]: true })) }))
}

const sameMarks = (a: Run, b: Run): boolean => {
  // Styled spans stay apart: the deck's CSS may draw each one as a box of its own.
  if ('span' in a || 'span' in b) return false
  const { text: _a, ...ma } = a as Record<string, unknown>
  const { text: _b, ...mb } = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ma), ...Object.keys(mb)])
  return [...keys].every((k) => ma[k] === mb[k])
}

/** Join neighbouring text runs that are formatted the same, and drop empty ones. */
export function mergeRuns(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    if (!isMath(r) && r.text === '') continue
    const last = out.at(-1)
    if (last && !isMath(last) && !isMath(r) && sameMarks(last, r)) out[out.length - 1] = { ...last, text: last.text + r.text }
    else out.push(r)
  }
  return out
}

/**
 * The number to show in front of each paragraph of a numbered list (null for the others).
 * Numbering continues across deeper levels, and restarts after a plain paragraph or a
 * bullet at the same or a higher level.
 */
export function listNumbers(content: Pick<Paragraph, 'list' | 'level'>[]): (number | null)[] {
  const counters = [0, 0, 0, 0, 0]
  return content.map((p) => {
    const from = p.list === 'number' ? p.level + 1 : p.list === 'bullet' ? p.level : 0
    for (let i = from; i < counters.length; i++) counters[i] = 0
    if (p.list !== 'number') return null
    counters[p.level] = counters[p.level]! + 1
    return counters[p.level]!
  })
}

// ---- conversion to and from the editor's document ------------------------------
// The in-box editor (TipTap/ProseMirror) has its own JSON. It is never saved: text is
// converted on the way in and on the way out, so the file format stays ours.

export interface PMMark {
  type: string
  attrs?: Record<string, unknown>
}
export interface PMNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PMNode[]
  text?: string
  marks?: PMMark[]
}

const SIMPLE = ['bold', 'italic', 'underline', 'strike', 'code', 'superscript', 'subscript'] as const

export function toDoc(content: RichText): PMNode {
  return {
    type: 'doc',
    content: (content.length > 0 ? content : [para([])]).map((p) => ({
      type: 'paragraph',
      attrs: {
        list: p.list,
        level: p.level,
        align: p.align ?? null,
        lineSpacing: p.lineSpacing ?? null,
        spaceBefore: p.spaceBefore ?? null,
        spaceAfter: p.spaceAfter ?? null,
        html: p.html ?? null
      },
      content: mergeRuns(p.runs).map((r, j): PMNode => {
        const style = { color: r.color ?? null, size: r.size ?? null, font: (!isMath(r) && r.font) || null, highlight: (!isMath(r) && r.highlight) || null }
        const styled = Object.values(style).some((v) => v !== null)
        const styleMark: PMMark[] = styled ? [{ type: 'rtStyle', attrs: style }] : []
        if (isMath(r)) return { type: 'math', attrs: { latex: r.math }, marks: styleMark }
        const m: PMMark[] = SIMPLE.filter((k) => r[k]).map((k) => ({ type: k }))
        if (r.link) m.push({ type: 'link', attrs: { href: r.link } })
        // The key keeps two equal spans side by side apart in the editor, which would otherwise join them.
        if (r.span) m.push({ type: 'htmlSpan', attrs: { span: r.span, key: j } })
        return { type: 'text', text: r.text, marks: [...m, ...styleMark] }
      })
    }))
  }
}

export function fromDoc(doc: PMNode): RichText {
  return (doc.content ?? []).map((node) => {
    const a = node.attrs ?? {}
    const p: Paragraph = {
      type: 'p',
      list: a['list'] === 'bullet' || a['list'] === 'number' ? a['list'] : null,
      level: typeof a['level'] === 'number' ? Math.min(4, Math.max(0, Math.round(a['level']))) : 0,
      runs: []
    }
    if (a['align'] === 'left' || a['align'] === 'center' || a['align'] === 'right') p.align = a['align']
    for (const k of ['lineSpacing', 'spaceBefore', 'spaceAfter'] as const) {
      const v = a[k]
      if (typeof v === 'number') p[k] = v
    }
    const html = HtmlIdentity.safeParse(a['html'])
    if (a['html'] && html.success) p.html = html.data
    const runs = (node.content ?? []).flatMap((n): Run[] => {
      const style = n.marks?.find((m) => m.type === 'rtStyle')?.attrs ?? {}
      const color = typeof style['color'] === 'string' ? { color: style['color'] } : {}
      const size = typeof style['size'] === 'number' ? { size: style['size'] } : {}
      if (n.type === 'math') return [{ math: String(n.attrs?.['latex'] ?? ''), ...color, ...size }]
      if (n.type !== 'text' || typeof n.text !== 'string') return []
      const run: TextRun = { text: n.text, ...color, ...size }
      for (const k of SIMPLE) if (n.marks?.some((m) => m.type === k)) run[k] = true
      const href = n.marks?.find((m) => m.type === 'link')?.attrs?.['href']
      if (typeof href === 'string' && href !== '') run.link = href
      const font = FontChoice.safeParse(style['font'])
      if (font.success) run.font = font.data
      if (typeof style['highlight'] === 'string') run.highlight = style['highlight']
      const span = SpanMark.safeParse(n.marks?.find((m) => m.type === 'htmlSpan')?.attrs?.['span'])
      if (span.success) run.span = span.data
      return [run]
    })
    p.runs = mergeRuns(runs)
    return p
  })
}

/**
 * Clean up HTML pasted from Word or a browser: keep paragraphs, lists, bold, italic and
 * links, and drop everything else (fonts, colours, sizes, images, tables, scripts).
 * Works on a parsed DOM tree handed in by the caller, so this file stays free of DOM globals.
 */
export interface DomLike {
  nodeType: number
  nodeName: string
  textContent: string | null
  childNodes: ArrayLike<DomLike>
  getAttribute?: (name: string) => string | null
  style?: { fontWeight?: string; fontStyle?: string }
}

const BLOCKS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TR', 'PRE', 'SECTION', 'ARTICLE'])
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'META', 'LINK', 'TITLE', 'IMG', 'SVG', 'OBJECT', 'IFRAME', 'VIDEO', 'AUDIO'])
const safeLink = (href: string | null | undefined): string | undefined => (href && /^(https?:|mailto:|#)/i.test(href.trim()) ? href.trim() : undefined)

export function fromPastedDom(root: DomLike): RichText {
  const out: Paragraph[] = []
  let cur: Paragraph | null = null
  const open = (list: Paragraph['list'], level: number): Paragraph => {
    cur = { type: 'p', list, level: Math.min(4, Math.max(0, level)), runs: [] }
    out.push(cur)
    return cur
  }
  const walk = (node: DomLike, m: { bold?: true; italic?: true; link?: string }, list: Paragraph['list'], depth: number): void => {
    if (node.nodeType === 3) {
      // Only HTML's own white space folds: no-break, en and em spaces stay.
      const text = (node.textContent ?? '').replace(/[ \t\n\r\f]+/g, ' ')
      if (text === '' || (text === ' ' && (!cur || cur.runs.length === 0))) return
      ;(cur ?? open(null, 0)).runs.push({ text, ...m })
      return
    }
    if (node.nodeType !== 1) return
    const tag = node.nodeName.toUpperCase()
    if (SKIP.has(tag)) return
    if (tag === 'BR') {
      cur = null
      return
    }
    const next = { ...m }
    const weight = node.style?.fontWeight ?? ''
    if (tag === 'B' || tag === 'STRONG' || /^H[1-6]$/.test(tag) || weight === 'bold' || Number(weight) >= 600) next.bold = true
    if (tag === 'I' || tag === 'EM' || node.style?.fontStyle === 'italic') next.italic = true
    if (tag === 'A') {
      const href = safeLink(node.getAttribute?.('href'))
      if (href) next.link = href
    }
    const isList = tag === 'UL' || tag === 'OL'
    const kids = Array.from(node.childNodes)
    if (isList) {
      for (const k of kids) walk(k, next, tag === 'OL' ? 'number' : 'bullet', depth + 1)
      cur = null
      return
    }
    if (BLOCKS.has(tag)) {
      // A <p> directly inside an <li> continues that list item instead of starting a plain paragraph.
      if (tag === 'LI') open(list ?? 'bullet', depth - 1)
      else if (!(cur && cur.runs.length === 0)) cur = null
      for (const k of kids) walk(k, next, tag === 'LI' ? list : null, depth)
      cur = null
      return
    }
    for (const k of kids) walk(k, next, list, depth)
  }
  walk(root, {}, null, 0)
  return out
    .map((p) => {
      const runs = mergeRuns(p.runs)
      const first = runs[0]
      const last = runs.at(-1)
      if (first && !isMath(first)) runs[0] = { ...first, text: first.text.replace(/^ +/, '') }
      if (last && !isMath(last)) runs[runs.length - 1] = { ...(runs.at(-1) as TextRun), text: (runs.at(-1) as TextRun).text.replace(/ +$/, '') }
      return { ...p, runs: mergeRuns(runs) }
    })
    .filter((p) => p.runs.length > 0)
}

/** Toggle a simple mark on the whole text: off if every text run has it, otherwise on everywhere. */
export function toggleMarkAll(content: RichText, key: 'underline' | 'strike' | 'superscript' | 'subscript' | 'code'): RichText {
  const texts = content.flatMap((p) => p.runs).filter((r): r is TextRun => !isMath(r) && r.text !== '')
  const on = !(texts.length > 0 && texts.every((r) => r[key] === true))
  if (!on) return clearMark(content, key)
  return content.map((p) => ({ ...p, runs: mergeRuns(p.runs.map((r) => (isMath(r) ? r : { ...r, [key]: true }))) }))
}

/** Make every paragraph a list of this kind, or plain again if they all are one already. */
export function toggleListAll(content: RichText, kind: 'bullet' | 'number'): RichText {
  const all = content.length > 0 && content.every((p) => p.list === kind)
  return content.map((p) => ({ ...p, list: all ? null : kind, level: all ? 0 : p.level }))
}

/** Box-wide text settings and the word-level mark each one replaces. */
const BOX_MARKS: Record<string, MarkKey> = { fontSize: 'size', font: 'font', color: 'color', bold: 'bold', italic: 'italic' }

/**
 * The text after a box-wide setting changed (font, size, colour, bold, italic, alignment): word-level
 * settings of the same kind are removed, so that the whole box really takes the new value, as in PowerPoint.
 * DELIBERATE (design, Dec 8, after the by-hand trial): a box colour replaces word colours too. With a box
 * selected, PowerPoint applies a font colour to all its text, and colour must behave like size, font, bold
 * and italic. The change shows at once and one undo brings the word colours back.
 */
export function contentAfterBoxChange(content: RichText, changedProps: string[]): RichText {
  let next = content
  for (const k of changedProps) {
    const mark = BOX_MARKS[k]
    if (mark) next = clearMark(next, mark)
    if (k === 'align') next = setParagraphs(next, { align: undefined })
  }
  return next
}

/** The value every paragraph has for a setting, `fallback` where it is not set, or null when they differ. */
export function sharedParagraph<K extends 'lineSpacing' | 'spaceAfter' | 'spaceBefore'>(content: RichText, key: K, fallback: number): number | null {
  const values = content.map((p) => p[key] ?? fallback)
  if (values.length === 0) return fallback
  return values.every((v) => v === values[0]) ? values[0]! : null
}
