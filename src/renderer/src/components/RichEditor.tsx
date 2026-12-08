import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Editor, InputRule, Mark, Node, mergeAttributes } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import katex from 'katex'
import {
  clearMark,
  everyRunHas,
  fromDoc,
  fromPastedDom,
  emptyContent,
  isEmpty,
  listNumbers,
  setOnEveryRun,
  toDoc,
  type Paragraph as P,
  type PMNode,
  type RichText
} from '@core/richtext'
import { CLEAN_LIGHT, FontChoice, type Theme } from '@core/theme'
import { editPoint } from './editPoint'
import { fitText, justifyOf, paddingCss, paragraphAttrs, rootStyle, runStyle, styleString, type TextBox } from './RichText'
import { quietHandlers } from '../html/sanitize'

// ---- the editor's document: our paragraphs and runs, nothing else ----------------

const attr = (name: string, parse: (v: string | null) => unknown) => ({
  default: null,
  parseHTML: (el: HTMLElement) => parse(el.getAttribute(`data-${name}`)),
  renderHTML: () => ({})
})
const numberOrNull = (v: string | null): number | null => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

/** Change the list level of every selected paragraph by delta. */
const shiftLevel = (editor: Editor, delta: number): boolean =>
  editor.commands.command(({ tr, state, dispatch }) => {
    const { from, to } = state.selection
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name !== 'paragraph') return
      const level = Math.min(4, Math.max(0, (node.attrs['level'] as number) + delta))
      if (dispatch) tr.setNodeMarkup(pos, undefined, { ...node.attrs, level })
    })
    return true
  })

/** Turn the selected paragraphs into a list of this kind, or back into plain paragraphs if they all are one already. */
export function toggleList(editor: Editor, kind: 'bullet' | 'number'): boolean {
  return editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const { from, to } = state.selection
      const paras: { pos: number; attrs: Record<string, unknown> }[] = []
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (node.type.name === 'paragraph') paras.push({ pos, attrs: node.attrs })
      })
      const all = paras.every((p) => p.attrs['list'] === kind)
      if (dispatch) for (const p of paras) tr.setNodeMarkup(p.pos, undefined, { ...p.attrs, list: all ? null : kind, level: all ? 0 : p.attrs['level'] })
      return true
    })
    .run()
}

const Paragraph = Node.create({
  name: 'paragraph',
  priority: 1000,
  group: 'block',
  content: 'inline*',
  addAttributes() {
    return {
      list: attr('list', (v) => (v === 'bullet' || v === 'number' ? v : null)),
      level: { default: 0, parseHTML: (el: HTMLElement) => Math.min(4, Math.max(0, Number(el.getAttribute('data-level')) || 0)), renderHTML: () => ({}) },
      align: attr('align', (v) => (v === 'left' || v === 'center' || v === 'right' ? v : null)),
      lineSpacing: attr('line-spacing', numberOrNull),
      spaceBefore: attr('space-before', numberOrNull),
      spaceAfter: attr('space-after', numberOrNull)
    }
  },
  parseHTML() {
    return [{ tag: 'p' }]
  },
  renderHTML({ node }) {
    const a = node.attrs as Pick<P, 'list' | 'level' | 'lineSpacing' | 'spaceBefore' | 'spaceAfter'> & { align: P['align'] | null }
    const shared = paragraphAttrs({ ...a, align: a.align ?? undefined, lineSpacing: a.lineSpacing ?? undefined, spaceBefore: a.spaceBefore ?? undefined, spaceAfter: a.spaceAfter ?? undefined })
    // The data-* copies let a copy and paste inside the editor keep the paragraph settings.
    const data: Record<string, string> = { 'data-level': String(a.level) }
    if (a.align) data['data-align'] = a.align
    if (a.lineSpacing) data['data-line-spacing'] = String(a.lineSpacing)
    if (a.spaceBefore) data['data-space-before'] = String(a.spaceBefore)
    if (a.spaceAfter) data['data-space-after'] = String(a.spaceAfter)
    return ['p', { ...shared, ...data }, 0]
  },
  addKeyboardShortcuts() {
    const here = (): { empty: boolean; atStart: boolean; attrs: Record<string, unknown> } => {
      const { $from, empty } = this.editor.state.selection
      return { empty: $from.parent.content.size === 0, atStart: empty && $from.parentOffset === 0, attrs: $from.parent.attrs }
    }
    return {
      Tab: () => shiftLevel(this.editor, 1),
      'Shift-Tab': () => shiftLevel(this.editor, -1),
      'Mod-Shift-7': () => toggleList(this.editor, 'number'),
      'Mod-Shift-8': () => toggleList(this.editor, 'bullet'),
      // Enter on an empty list item ends the list, as in PowerPoint and Word.
      Enter: () => {
        const h = here()
        if (!h.empty || !h.attrs['list']) return false
        return (h.attrs['level'] as number) > 0 ? shiftLevel(this.editor, -1) : this.editor.commands.updateAttributes('paragraph', { list: null })
      },
      // Backspace at the start of a list item removes its bullet first.
      Backspace: () => {
        const h = here()
        if (!h.atStart || !h.attrs['list']) return false
        return this.editor.commands.updateAttributes('paragraph', { list: null, level: 0 })
      }
    }
  },
  addProseMirrorPlugins() {
    // Numbers of numbered lists are worked out the same way as in the display, and shown through data-n.
    return [
      new Plugin({
        // Select all, then Delete or Backspace, in a list keeps the first line's list, as PowerPoint does (W18 S1):
        // ProseMirror would leave a plain paragraph. Backspace on the one empty bullet still makes it plain.
        appendTransaction(trs, before, after) {
          if (!trs.some((t) => t.docChanged)) return null
          const now = after.doc.firstChild
          const was = before.doc.firstChild
          if (after.doc.childCount !== 1 || !now || now.content.size !== 0 || now.attrs['list']) return null
          if (!was?.attrs['list'] || (before.doc.childCount === 1 && was.content.size === 0)) return null
          return after.tr.setNodeMarkup(0, undefined, { ...now.attrs, list: was.attrs['list'], level: 0 })
        },
        props: {
          decorations(state) {
            const paras: { list: P['list']; level: number; pos: number; size: number }[] = []
            state.doc.forEach((node, pos) => paras.push({ list: node.attrs['list'] as P['list'], level: node.attrs['level'] as number, pos, size: node.nodeSize }))
            const numbers = listNumbers(paras)
            return DecorationSet.create(
              state.doc,
              paras.flatMap((p, i) => (numbers[i] === null ? [] : [Decoration.node(p.pos, p.pos + p.size, { 'data-n': String(numbers[i]) })]))
            )
          }
        }
      })
    ]
  }
})

/** Colour, size, font and highlight of a stretch of text. */
export const RtStyle = Mark.create<{ theme: Theme }>({
  name: 'rtStyle',
  priority: 50,
  // The theme of the deck being edited, so "theme:accent1" shows its real colour while typing.
  addOptions() {
    return { theme: CLEAN_LIGHT }
  },
  addAttributes() {
    const one = { default: null, renderHTML: () => ({}) }
    return { color: one, size: one, font: one, highlight: one }
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-rt]',
        getAttrs: (el) => {
          try {
            const a = JSON.parse((el as HTMLElement).getAttribute('data-rt') ?? '{}') as Record<string, unknown>
            return { color: a['color'] ?? null, size: a['size'] ?? null, font: a['font'] ?? null, highlight: a['highlight'] ?? null }
          } catch {
            return false
          }
        }
      }
    ]
  },
  renderHTML({ mark }) {
    return ['span', { style: runStyle(mark.attrs, this.options.theme), 'data-rt': JSON.stringify(mark.attrs) }, 0]
  }
})

/** Inline math. Type $...$ to make one; double-click one to get its LaTeX back for editing. */
export const MathNode = Node.create({
  name: 'math',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { latex: { default: '', parseHTML: (el: HTMLElement) => el.getAttribute('data-latex') ?? '' } }
  },
  parseHTML() {
    return [{ tag: 'span[data-latex]' }]
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'rt-math', 'data-latex': node.attrs['latex'] as string })]
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('span')
      dom.className = 'rt-math'
      dom.setAttribute('data-latex', node.attrs['latex'] as string)
      katex.render(node.attrs['latex'] as string, dom, { throwOnError: false, trust: false, output: 'html' })
      dom.addEventListener('dblclick', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const pos = getPos()
        if (typeof pos !== 'number') return
        // Back to "$latex" with the cursor at the end: typing the closing $ makes it math again.
        editor.chain().focus().insertContentAt({ from: pos, to: pos + node.nodeSize }, `$${node.attrs['latex'] as string}`).run()
      })
      return { dom }
    }
  },
  addInputRules() {
    return [
      new InputRule({
        find: /\$([^$\n]+)\$$/,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match[1] }))
        }
      })
    ]
  }
})

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Pasted HTML from outside: reduced to paragraphs, lists, bold, italic and links. */
export function cleanPastedHtml(html: string): string {
  // Handler attributes are renamed before any parse (W10.6): even an inert one logs them as refused by the page's policy.
  const quiet = quietHandlers(html)
  // A copy made inside this editor is already in our own form and keeps everything.
  if (quiet.includes('data-pm-slice')) return quiet
  const dom = new DOMParser().parseFromString(quiet, 'text/html')
  return fromPastedDom(dom.body)
    .map((p) => {
      const inner = p.runs
        .map((r) => {
          if (!('text' in r)) return ''
          let h = esc(r.text)
          if (r.link) h = `<a href="${esc(r.link)}">${h}</a>`
          if (r.italic) h = `<em>${h}</em>`
          if (r.bold) h = `<strong>${h}</strong>`
          return h
        })
        .join('')
      return `<p${p.list ? ` data-list="${p.list}"` : ''} data-level="${p.level}">${inner}</p>`
    })
    .join('')
}

export const starterKit = (): ReturnType<typeof StarterKit.configure> =>
  StarterKit.configure({
    paragraph: false,
    heading: false,
    bulletList: false,
    orderedList: false,
    listItem: false,
    listKeymap: false,
    blockquote: false,
    codeBlock: false,
    horizontalRule: false,
    hardBreak: false,
    dropcursor: false,
    gapcursor: false,
    trailingNode: false,
    link: { openOnClick: false, autolink: false, HTMLAttributes: { rel: null, target: null } }
  })

const extensionsFor = (theme: Theme) => [
  starterKit(),
  Paragraph,
  Subscript,
  Superscript,
  RtStyle.configure({ theme }),
  MathNode
]

// ---- the one editor that can be open, shared with the toolbar ---------------------

let current: Editor | null = null
let commitCurrent: (() => void) | null = null
let peekCurrent: (() => Committed | null) | null = null
let version = 0
const listeners = new Set<() => void>()
const notify = (): void => {
  version++
  listeners.forEach((l) => l())
}

/**
 * Make an editor the open one, for the toolbar, autosave and "save before acting on the slide".
 * The HTML text editor uses this; the call it returns undoes it.
 */
export function registerActiveEditor(editor: Editor, commit: () => void, peek: () => Committed | null): () => void {
  current = editor
  commitCurrent = commit
  peekCurrent = peek
  notify()
  return () => {
    if (current === editor) {
      current = null
      commitCurrent = null
      peekCurrent = null
    }
    notify()
  }
}
export const notifyEditorChange = (): void => notify()

/** The open text editor, if any. */
export const activeEditor = (): Editor | null => current
/** Save and close the open text editor, if any. Call before anything that acts on the whole slide. */
export const commitActiveEditor = (): void => commitCurrent?.()
/** The text in the open editor as it would be stored, without closing it. Autosave uses it, so text being typed is on disk too. */
export const peekActiveEditor = (): Committed | null => peekCurrent?.() ?? null
/** Calls back whenever the open editor's text or selection changes, or it opens or closes. */
export const onEditorChange = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** Re-renders the caller whenever the editor opens, closes, or its selection or content changes. */
export function useActiveEditor(): Editor | null {
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version
  )
  return current
}

/** What the toolbar shows for the current text selection. null = not set on the selection (the box setting applies). */
export function activeEditorState(ed: Editor): {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  superscript: boolean
  subscript: boolean
  link: string | null
  list: 'bullet' | 'number' | null
  align: 'left' | 'center' | 'right' | null
  size: number | null
  font: FontChoice | null
  color: string | null
  highlight: string | null
} {
  const st = ed.getAttributes('rtStyle') as Record<string, unknown>
  const para = ed.getAttributes('paragraph') as Record<string, unknown>
  const href = ed.getAttributes('link')['href'] as unknown
  return {
    bold: ed.isActive('bold'),
    italic: ed.isActive('italic'),
    underline: ed.isActive('underline'),
    strike: ed.isActive('strike'),
    superscript: ed.isActive('superscript'),
    subscript: ed.isActive('subscript'),
    link: typeof href === 'string' ? href : null,
    list: para['list'] === 'bullet' || para['list'] === 'number' ? para['list'] : null,
    align: para['align'] === 'left' || para['align'] === 'center' || para['align'] === 'right' ? para['align'] : null,
    size: typeof st['size'] === 'number' ? st['size'] : null,
    font: FontChoice.safeParse(st['font']).data ?? null,
    color: typeof st['color'] === 'string' ? st['color'] : null,
    highlight: typeof st['highlight'] === 'string' ? st['highlight'] : null
  }
}

export interface Committed {
  content: RichText
  bold: boolean
  italic: boolean
  /** Height the text needs, in slide pixels (for "resize box to fit text"). */
  height: number
}

/**
 * The in-box editor. Mounted only while a text box or shape is being edited, in the same
 * place and with the same styles as the display, so starting and stopping does not move the text.
 */
export function RichEditor(props: {
  content: RichText
  box: TextBox
  theme: Theme
  seed: string
  shrink: boolean
  onCommit: (c: Committed) => void
  /** Told the text's height after every change, for a box whose height follows its text (W10.1). */
  onHeight?: (h: number) => void
}): React.JSX.Element {
  const { box } = props
  const boxRef = useRef<HTMLDivElement>(null)
  const mount = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props

  useLayoutEffect(() => {
    const p = latest.current
    // "Whole box bold" becomes bold on every word while editing, so that single words can be un-bolded.
    let content = p.content
    if (p.box.bold) content = setOnEveryRun(content, 'bold')
    if (p.box.italic) content = setOnEveryRun(content, 'italic')
    const editingBox = { ...p.box, bold: false, italic: false }
    const editor = new Editor({
      element: mount.current!,
      extensions: extensionsFor(p.theme),
      content: toDoc(content),
      editorProps: {
        attributes: { class: 'rt', style: styleString(rootStyle(editingBox, p.theme)), spellcheck: 'true' },
        transformPastedHTML: cleanPastedHtml
      }
    })
    const fit = (): void => fitText(boxRef.current, latest.current.shrink)
    let done = false
    /** What the box holds right now, in the form it is stored in. */
    const read = (): Committed => {
      let out = fromDoc(editor.getJSON() as PMNode)
      const empty = isEmpty(out)
      const bold = empty ? latest.current.box.bold : everyRunHas(out, 'bold')
      const italic = empty ? latest.current.box.italic : everyRunHas(out, 'italic')
      if (bold) out = clearMark(out, 'bold')
      if (italic) out = clearMark(out, 'italic')
      const rt = boxRef.current?.querySelector<HTMLElement>('.rt')
      return { content: empty ? emptyContent(out) : out, bold, italic, height: rt ? rt.scrollHeight : 0 }
    }
    const commit = (): void => {
      if (done) return
      done = true
      latest.current.onCommit(read())
    }
    // A double-click opened the box: the caret goes where the person clicked (by-hand trial).
    // Typing on a selected shape, or Enter, opens it at the end: those first characters are text too.
    const clicked = p.seed ? null : editPoint()
    if (clicked) fit()
    const at = clicked ? editor.view.posAtCoords({ left: clicked.x, top: clicked.y }) : null
    if (at) editor.commands.focus(at.pos)
    else editor.commands.focus('end')
    // An empty box has no words to carry "whole box bold", so the first words typed must be told:
    // otherwise a new slide's title would come out plain although its hint is bold.
    if (isEmpty(p.content)) {
      if (p.box.bold) editor.commands.setBold()
      if (p.box.italic) editor.commands.setItalic()
    }
    if (p.seed) editor.commands.insertContent(p.seed)
    const measure = (): void => {
      const rt = boxRef.current?.querySelector<HTMLElement>('.rt')
      if (rt && latest.current.onHeight) latest.current.onHeight(rt.scrollHeight)
    }
    editor.on('transaction', () => {
      fit()
      measure()
      notify()
    })
    fit()
    measure()
    current = editor
    commitCurrent = commit
    peekCurrent = () => (done ? null : read())
    notify()

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        commit()
      }
    }
    // A press anywhere except the text itself and the formatting controls means "done".
    const onDown = (e: PointerEvent): void => {
      const t = e.target
      if (t instanceof Element && (mount.current?.contains(t) || t.closest('.format-bar, .link-popover'))) return
      commit()
    }
    const dom = editor.view.dom
    dom.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      dom.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown, true)
      if (current === editor) {
        current = null
        commitCurrent = null
        peekCurrent = null
      }
      editor.destroy()
      notify()
    }
  }, [])

  return (
    <div className="rt-box" ref={boxRef} style={{ justifyContent: justifyOf(box.valign), padding: paddingCss(box) }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="rt-mount" ref={mount} />
    </div>
  )
}
