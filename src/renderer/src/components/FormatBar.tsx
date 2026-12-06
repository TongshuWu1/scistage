import type { Component } from '@core/schema'
import { IconAlignCenter, IconAlignLeft, IconAlignRight } from './Icons'

const SIZES = [18, 20, 24, 28, 32, 36, 40, 48, 60, 72, 84, 96, 120]

type TextLike = Extract<Component, { type: 'text' | 'shape' }>
type Sized = Extract<Component, { type: 'text' | 'shape' | 'latex' }>

/** The value all objects share, or null when they differ (or there are none). */
function shared<T, V>(list: T[], get: (c: T) => V): V | null {
  if (list.length === 0) return null
  const first = get(list[0]!)
  return list.every((c) => get(c) === first) ? first : null
}

/**
 * Formatting controls for the selected objects, in the toolbar where PowerPoint
 * and Google Slides users look for them. A control is disabled when nothing selected
 * can use it; with several objects selected, a change applies to all that can.
 */
export function FormatBar(props: { comps: Component[]; onChange: (changed: Component[], key: string) => void }): React.JSX.Element {
  const { comps, onChange } = props
  // Font, bold, italic and alignment apply to text boxes and text in shapes; size and colour also to equations.
  const texts = comps.filter((c): c is TextLike => c.type === 'text' || c.type === 'shape')
  const sized = comps.filter((c): c is Sized => c.type === 'text' || c.type === 'shape' || c.type === 'latex')
  const noText = texts.length === 0
  const off = sized.length === 0
  const size = shared(sized, (c) => c.props.fontSize)
  const sizes = size !== null && !SIZES.includes(size) ? [...SIZES, size].sort((a, b) => a - b) : SIZES
  const bold = shared(texts, (c) => c.props.bold) ?? false
  const italic = shared(texts, (c) => c.props.italic) ?? false
  const alignNow = shared(texts, (c) => c.props.align)
  const color = shared(sized, (c) => c.props.color)

  const set = (list: Sized[], patch: Record<string, unknown>, key: string): void => {
    if (list.length > 0) onChange(list.map((c) => ({ ...c, props: { ...c.props, ...patch } }) as Component), `${list.map((c) => c.id).join(',')}:${key}`)
  }

  return (
    <div className="group format-bar" aria-label="Formatting">
      <select className="font-select" title="Font" aria-label="Font" disabled={noText} value={shared(texts, (c) => c.props.font) ?? ''} onChange={(e) => set(texts, { font: e.target.value }, 'font')}>
        <option value="" hidden />
        <option value="sans">Sans serif</option>
        <option value="serif">Serif</option>
        <option value="mono">Monospace</option>
      </select>
      <select className="size-select" title="Font size" aria-label="Font size" disabled={off} value={size ?? ''} onChange={(e) => set(sized, { fontSize: Number(e.target.value) }, 'size')}>
        <option value="" hidden />
        {sizes.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <button className={'icon-btn toggle' + (bold ? ' on' : '')} title="Bold (Ctrl+B)" aria-pressed={bold} disabled={noText} onClick={() => set(texts, { bold: !bold }, 'bold')}>
        <b>B</b>
      </button>
      <button className={'icon-btn toggle' + (italic ? ' on' : '')} title="Italic (Ctrl+I)" aria-pressed={italic} disabled={noText} onClick={() => set(texts, { italic: !italic }, 'italic')}>
        <i>I</i>
      </button>
      <label className={'color-btn' + (off ? ' disabled' : '')} title="Text color">
        <span className="color-a">A</span>
        <span className="color-swatch" style={{ background: color ?? '#1b1f24' }} />
        <input type="color" disabled={off} value={color ?? '#1b1f24'} onChange={(e) => set(sized, { color: e.target.value }, 'color')} />
      </label>
      <span className="mini-sep" />
      {(
        [
          ['left', IconAlignLeft, 'Align text left'],
          ['center', IconAlignCenter, 'Align text center'],
          ['right', IconAlignRight, 'Align text right']
        ] as const
      ).map(([value, Icon, label]) => (
        <button
          key={value}
          className={'icon-btn toggle' + (alignNow === value ? ' on' : '')}
          title={label}
          aria-label={label}
          aria-pressed={alignNow === value}
          disabled={noText}
          onClick={() => set(texts, { align: value }, 'align')}
        >
          <Icon />
        </button>
      ))}
    </div>
  )
}
