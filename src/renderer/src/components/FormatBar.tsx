import { useState } from 'react'
import type { Component } from '@core/schema'
import { contentAfterBoxChange, isMath, toggleListAll, toggleMarkAll, type RichText } from '@core/richtext'
import { BUNDLED_FONTS, SYSTEM_FONTS, resolveColor } from '@core/theme'
import { keyOf } from '@core/shortcuts'
import { Tooltip } from '../ui'
import { ColorPicker } from './ColorPicker'
import { useTheme } from './Theme'
import { activeEditorState, toggleList, useActiveEditor } from './RichEditor'
import { IconAlignCenter, IconAlignLeft, IconAlignRight, IconBullets, IconLink, IconNumbers } from './Icons'

const SIZES = [18, 20, 24, 28, 32, 36, 40, 48, 60, 72, 84, 96, 120]

type TextLike = Extract<Component, { type: 'text' | 'shape' }>
type Sized = Extract<Component, { type: 'text' | 'shape' | 'latex' }>
type Simple = 'underline' | 'strike' | 'superscript' | 'subscript'

/** The value all objects share, or null when they differ (or there are none). */
function shared<T, V>(list: T[], get: (c: T) => V): V | null {
  if (list.length === 0) return null
  const first = get(list[0]!)
  return list.every((c) => get(c) === first) ? first : null
}

const everyRun = (content: RichText, key: Simple): boolean => {
  const runs = content.flatMap((p) => p.runs).filter((r) => !isMath(r) && r.text !== '')
  return runs.length > 0 && runs.every((r) => !isMath(r) && r[key] === true)
}

/**
 * Formatting controls, in the toolbar where PowerPoint and Google Slides users look for them.
 * While a text box is being edited they act on the selected text. Otherwise they act on the
 * whole of every selected box: the box setting changes and word-level settings of that kind go.
 */
export function FormatBar(props: { comps: Component[]; slides: string[]; onChange: (changed: Component[], key: string) => void }): React.JSX.Element {
  const { comps, slides, onChange } = props
  const ed = useActiveEditor()
  const theme = useTheme()
  const [linkAt, setLinkAt] = useState<{ x: number; y: number; href: string } | null>(null)
  const texts = comps.filter((c): c is TextLike => c.type === 'text' || c.type === 'shape')
  const sized = comps.filter((c): c is Sized => c.type === 'text' || c.type === 'shape' || c.type === 'latex')
  const e = ed ? activeEditorState(ed) : null
  const box = texts[0]?.props
  const noText = !ed && texts.length === 0
  const off = !ed && sized.length === 0

  // What the controls show: the text selection while editing, else what the selected boxes share.
  const size = e ? (e.size ?? box?.fontSize ?? null) : shared(sized, (c) => c.props.fontSize)
  const font = e ? (e.font ?? box?.font ?? null) : shared(texts, (c) => c.props.font)
  const color = e ? (e.color ?? box?.color ?? null) : shared(sized, (c) => c.props.color)
  const bold = e ? e.bold : (shared(texts, (c) => c.props.bold) ?? false)
  const italic = e ? e.italic : (shared(texts, (c) => c.props.italic) ?? false)
  const alignNow = e ? (e.align ?? box?.align ?? null) : shared(texts, (c) => c.props.align)
  const simple = (k: Simple): boolean => (e ? e[k] : texts.length > 0 && texts.every((c) => everyRun(c.props.content, k)))
  const list = e ? e.list : (shared(texts, (c) => shared(c.props.content, (p) => p.list)) ?? null)
  const sizes = size !== null && !SIZES.includes(size) ? [...SIZES, size].sort((a, b) => a - b) : SIZES

  const ids = comps.map((c) => c.id).join(',')
  /** Change a box-wide setting on the selected boxes, removing the word-level marks it replaces. */
  const setBox = (list: Sized[], patch: Record<string, unknown>, key: string): void => {
    if (list.length === 0) return
    onChange(
      list.map((c) => {
        let next = { ...c, props: { ...c.props, ...patch } } as Component
        if (next.type === 'text' || next.type === 'shape') {
          next = { ...next, props: { ...next.props, content: contentAfterBoxChange(next.props.content, Object.keys(patch)) } } as Component
        }
        return next
      }),
      `${ids}:${key}`
    )
  }
  const setContent = (fn: (c: RichText) => RichText, key: string): void =>
    onChange(texts.map((c) => ({ ...c, props: { ...c.props, content: fn(c.props.content) } }) as Component), `${ids}:${key}`)

  const style = (attrs: Record<string, unknown>): void => void ed?.chain().focus().setMark('rtStyle', attrs).run()
  const toggle = (k: 'bold' | 'italic'): void => {
    if (ed) ed.chain().focus().toggleMark(k).run()
    else setBox(texts, { [k]: !(k === 'bold' ? bold : italic) }, k)
  }
  const toggleSimple = (k: Simple): void => {
    if (ed) ed.chain().focus().toggleMark(k).run()
    else setContent((c) => toggleMarkAll(c, k), k)
  }
  const setList = (kind: 'bullet' | 'number'): void => {
    if (ed) toggleList(ed, kind)
    else setContent((c) => toggleListAll(c, kind), 'list')
  }
  // Buttons must not take the keyboard focus away from the text being edited.
  const keep = { onMouseDown: (ev: React.MouseEvent) => ev.preventDefault() }
  const btn = (on: boolean): string => 'icon-btn toggle' + (on ? ' on' : '')

  return (
    <div className="group format-bar" aria-label="Formatting">
      <Tooltip text="Font">
        <select
          className="font-select"
          aria-label="Font"
          disabled={noText}
          value={font ?? ''}
          onChange={(ev) => (ed ? style({ font: ev.target.value }) : setBox(texts, { font: ev.target.value }, 'font'))}
        >
          <option value="" hidden />
          <optgroup label="Follows the theme">
            <option value="sans">Body ({theme.fonts.sans})</option>
            <option value="heading">Heading ({theme.fonts[theme.headingFont]})</option>
            <option value="serif">Serif ({theme.fonts.serif})</option>
            <option value="mono">Code ({theme.fonts.mono})</option>
          </optgroup>
          <optgroup label="Included with SciStage">
            {BUNDLED_FONTS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </optgroup>
          <optgroup label="Windows fonts">
            {SYSTEM_FONTS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </optgroup>
        </select>
      </Tooltip>
      <Tooltip text="Font size">
        <select
          className="size-select"
          aria-label="Font size"
          disabled={off}
          value={size ?? ''}
          onChange={(ev) => (ed ? style({ size: Number(ev.target.value) }) : setBox(sized, { fontSize: Number(ev.target.value) }, 'size'))}
        >
          <option value="" hidden />
          {sizes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </Tooltip>
      <Tooltip text="Bold" shortcut={keyOf('bold')}>
        <button aria-label="Bold" className={btn(bold)} aria-pressed={bold} disabled={noText} {...keep} onClick={() => toggle('bold')}>
          <b>B</b>
        </button>
      </Tooltip>
      <Tooltip text="Italic" shortcut={keyOf('italic')}>
        <button aria-label="Italic" className={btn(italic)} aria-pressed={italic} disabled={noText} {...keep} onClick={() => toggle('italic')}>
          <i>I</i>
        </button>
      </Tooltip>
      <Tooltip text="Underline" shortcut={keyOf('underline')}>
        <button aria-label="Underline" className={btn(simple('underline'))} aria-pressed={simple('underline')} disabled={noText} {...keep} onClick={() => toggleSimple('underline')}>
          <u>U</u>
        </button>
      </Tooltip>
      <Tooltip text="Strikethrough">
        <button aria-label="Strikethrough" className={btn(simple('strike'))} aria-pressed={simple('strike')} disabled={noText} {...keep} onClick={() => toggleSimple('strike')}>
          <s>S</s>
        </button>
      </Tooltip>
      <Tooltip text="Superscript">
        <button aria-label="Superscript" className={btn(simple('superscript'))} aria-pressed={simple('superscript')} disabled={noText} {...keep} onClick={() => toggleSimple('superscript')}>
          <span>
            x<sup>2</sup>
          </span>
        </button>
      </Tooltip>
      <Tooltip text="Subscript">
        <button aria-label="Subscript" className={btn(simple('subscript'))} aria-pressed={simple('subscript')} disabled={noText} {...keep} onClick={() => toggleSimple('subscript')}>
          <span>
            x<sub>2</sub>
          </span>
        </button>
      </Tooltip>
      <ColorPicker
        className="color-btn"
        title="Text color"
        disabled={off}
        value={color}
        onChange={(v) => (ed ? style({ color: v }) : setBox(sized, { color: v }, 'color'))}
      >
        <span className="color-a">A</span>
        <span className="color-swatch" style={{ background: color ? resolveColor(color, theme) : theme.colors.text }} />
      </ColorPicker>
      <ColorPicker
        className="color-btn"
        title={ed ? 'Highlight color' : 'Highlight: select some text while editing first'}
        disabled={!ed}
        value={e?.highlight ?? null}
        onChange={(v) => style({ highlight: v })}
        onClear={() => style({ highlight: null })}
      >
        <span className="color-a highlight-sample" style={e?.highlight ? { background: resolveColor(e.highlight, theme) } : undefined}>
          ab
        </span>
      </ColorPicker>
      <span className="mini-sep" />
      <Tooltip text="Bulleted list" shortcut={keyOf('bulletList')}>
        <button className={btn(list === 'bullet')} aria-label="Bulleted list" aria-pressed={list === 'bullet'} disabled={noText} {...keep} onClick={() => setList('bullet')}>
          <IconBullets />
        </button>
      </Tooltip>
      <Tooltip text="Numbered list" shortcut={keyOf('numberList')}>
        <button className={btn(list === 'number')} aria-label="Numbered list" aria-pressed={list === 'number'} disabled={noText} {...keep} onClick={() => setList('number')}>
          <IconNumbers />
        </button>
      </Tooltip>
      {(
        [
          ['left', IconAlignLeft, 'Align text left'],
          ['center', IconAlignCenter, 'Align text center'],
          ['right', IconAlignRight, 'Align text right']
        ] as const
      ).map(([value, Icon, label]) => (
        <Tooltip key={value} text={label}>
          <button
            className={btn(alignNow === value)}
            aria-label={label}
            aria-pressed={alignNow === value}
            disabled={noText}
            {...keep}
            onClick={() => (ed ? void ed.chain().focus().updateAttributes('paragraph', { align: value }).run() : setBox(texts, { align: value }, 'align'))}
          >
            <Icon />
          </button>
        </Tooltip>
      ))}
      <Tooltip text={ed ? 'Link' : 'Link: select some text while editing first'}>
        <button
          className={btn(Boolean(e?.link))}
          aria-label="Link"
          disabled={!ed}
          {...keep}
          onClick={(ev) => {
            const r = ev.currentTarget.getBoundingClientRect()
            setLinkAt({ x: Math.min(r.left, window.innerWidth - 470), y: r.bottom + 4, href: e?.link ?? '' })
          }}
        >
          <IconLink />
        </button>
      </Tooltip>
      {linkAt && ed && (
        <div className="link-popover" style={{ left: linkAt.x, top: linkAt.y }}>
          <input
            type="text"
            autoFocus
            placeholder="https://… or pick a slide"
            aria-label="Link address"
            value={linkAt.href}
            onChange={(ev) => setLinkAt({ ...linkAt, href: ev.target.value })}
            onKeyDown={(ev) => {
              ev.stopPropagation()
              if (ev.key === 'Escape') setLinkAt(null)
              if (ev.key === 'Enter') {
                applyLink(linkAt.href)
                setLinkAt(null)
              }
            }}
          />
          <select aria-label="Link to a slide" value="" onChange={(ev) => setLinkAt({ ...linkAt, href: `#${ev.target.value}` })}>
            <option value="" hidden>
              Slide…
            </option>
            {slides.map((id, i) => (
              <option key={id} value={id}>
                Slide {i + 1}
              </option>
            ))}
          </select>
          <button onClick={() => (applyLink(linkAt.href), setLinkAt(null))}>Apply</button>
          <button onClick={() => (applyLink(''), setLinkAt(null))}>Remove</button>
        </div>
      )}
    </div>
  )

  function applyLink(href: string): void {
    const h = href.trim()
    // Only web, mail and in-deck links; anything else is not a link we can follow safely.
    const ok = /^(https?:\/\/|mailto:|#)/i.test(h)
    const fixed = ok ? h : /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(h) ? `https://${h}` : ''
    if (fixed) ed?.chain().focus().extendMarkRange('link').setMark('link', { href: fixed }).run()
    else ed?.chain().focus().extendMarkRange('link').unsetMark('link').run()
  }
}
