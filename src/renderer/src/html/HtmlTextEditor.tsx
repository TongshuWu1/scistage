import { useLayoutEffect, useRef } from 'react'
import { Editor, Mark, Node } from '@tiptap/core'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { HtmlIdentity, SpanMark } from '@core/html'
import { fromDoc, isEmpty, toDoc, type PMNode } from '@core/richtext'
import type { TextComponent } from '@core/schema'
import type { Theme } from '@core/theme'
import { cleanPastedHtml, MathNode, notifyEditorChange, registerActiveEditor, RtStyle, starterKit, type Committed } from '../components/RichEditor'

/**
 * Editing the words of a text object of an imported HTML deck (spec I). The editor is mounted inside the
 * object's own element in the shadow root, so the deck's CSS applies while typing and nothing jumps when
 * it opens or closes. Paragraphs keep their element (li.done), and styled spans stay what they were.
 */

const cssText = (style: Record<string, string> | undefined): string =>
  Object.entries(style ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ')

/** A paragraph: an li in a list, otherwise its own element (p.lead) or a plain block. */
const paragraphFor = (listItems: boolean) =>
  Node.create({
    name: 'paragraph',
    priority: 1000,
    group: 'block',
    content: 'inline*',
    addAttributes() {
      const keep = { default: null, renderHTML: () => ({}) }
      return { list: keep, level: { default: 0, renderHTML: () => ({}) }, align: keep, lineSpacing: keep, spaceBefore: keep, spaceAfter: keep, html: keep }
    },
    parseHTML() {
      return [{ tag: 'p' }, { tag: 'li' }, { tag: 'div' }]
    },
    renderHTML({ node }) {
      const h = HtmlIdentity.safeParse(node.attrs['html']).data
      const tag = listItems ? 'li' : (h?.tag ?? 'div')
      const attrs: Record<string, string> = {}
      if (h?.classes?.length) attrs['class'] = h.classes.join(' ')
      if (h?.id) attrs['id'] = h.id
      const style = cssText(h?.style)
      if (style) attrs['style'] = style
      for (const [k, v] of Object.entries(h?.attrs ?? {})) attrs[k] = v
      return [tag, attrs, 0]
    }
  })

/** A styled span from the deck. Its key keeps two equal spans side by side apart. */
const HtmlSpan = Mark.create({
  name: 'htmlSpan',
  priority: 40,
  addAttributes() {
    return { span: { default: null, renderHTML: () => ({}) }, key: { default: null, renderHTML: () => ({}) } }
  },
  parseHTML() {
    return [
      {
        tag: '[data-ss-span]',
        getAttrs: (el) => {
          try {
            return { span: SpanMark.parse(JSON.parse((el as HTMLElement).getAttribute('data-ss-span') ?? '')), key: null }
          } catch {
            return false
          }
        }
      }
    ]
  },
  renderHTML({ mark }) {
    const s = SpanMark.safeParse(mark.attrs['span']).data
    if (!s) return ['span', {}, 0]
    const attrs: Record<string, string> = { 'data-ss-span': JSON.stringify(s) }
    if (s.classes?.length) attrs['class'] = s.classes.join(' ')
    if (s.id) attrs['id'] = s.id
    const style = cssText(s.style)
    if (style) attrs['style'] = style
    return [s.tag, attrs, 0]
  }
})

export function HtmlTextEditor(props: { c: TextComponent; el: HTMLElement; theme: Theme; seed: string; onCommit: (c: Committed) => void }): null {
  const latest = useRef(props)
  latest.current = props
  useLayoutEffect(() => {
    const { c, el, theme, seed } = latest.current
    const tag = el.localName
    const editor = new Editor({
      element: el,
      // ProseMirror's own stylesheet goes to the document, which the shadow root does not see: the few rules it needs are inline.
      injectCSS: false,
      extensions: [starterKit(), paragraphFor(tag === 'ul' || tag === 'ol'), Subscript, Superscript, RtStyle.configure({ theme }), MathNode, HtmlSpan],
      content: toDoc(c.props.content),
      editorProps: {
        attributes: { class: 'ss-text-editor', style: `outline: none; white-space: ${tag === 'pre' ? 'pre' : 'pre-wrap'}; overflow-wrap: break-word; font-variant-ligatures: none`, spellcheck: 'false' },
        transformPastedHTML: cleanPastedHtml
      }
    })
    let done = false
    const read = (): Committed => {
      const out = fromDoc(editor.getJSON() as PMNode)
      return { content: isEmpty(out) && out.every((p) => !p.html) ? [] : out, bold: false, italic: false, height: 0 }
    }
    const commit = (): void => {
      if (done) return
      done = true
      latest.current.onCommit(read())
    }
    editor.commands.focus('end')
    if (seed) editor.commands.insertContent(seed)
    const unregister = registerActiveEditor(editor, commit, () => (done ? null : read()))
    editor.on('transaction', notifyEditorChange)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        commit()
      }
    }
    // A press anywhere except the text itself and the formatting controls means "done". Inside a shadow root the
    // event's target is the host, so the real target is the first entry of its path.
    const onDown = (e: PointerEvent): void => {
      const t = e.composedPath()[0]
      if (t instanceof globalThis.Node && (el.contains(t) || (t instanceof Element && t.closest('.format-bar, .link-popover')))) return
      commit()
    }
    const dom = editor.view.dom
    dom.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      dom.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown, true)
      unregister()
      editor.destroy()
    }
  }, [])
  return null
}
