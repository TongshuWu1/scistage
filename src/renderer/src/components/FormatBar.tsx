import type { Component } from '@core/schema'
import { IconAlignCenter, IconAlignLeft, IconAlignRight } from './Icons'

const SIZES = [18, 20, 24, 28, 32, 36, 40, 48, 60, 72, 84, 96, 120]

/**
 * Formatting controls for the selected object, in the toolbar where PowerPoint
 * and Google Slides users look for them. Disabled when nothing is selected.
 */
export function FormatBar(props: { comp: Component | null; onChange: (c: Component, key: string) => void }): React.JSX.Element {
  const { comp, onChange } = props
  const text = comp?.type === 'text' ? comp : null
  // Font size and colour apply to text and equations; pictures and video are formatted in the Format panel.
  const sized = comp?.type === 'text' || comp?.type === 'latex' ? comp : null
  const off = sized === null
  const sizes = sized && !SIZES.includes(sized.props.fontSize) ? [...SIZES, sized.props.fontSize].sort((a, b) => a - b) : SIZES

  const setProps = (patch: Record<string, unknown>, key: string): void => {
    if (comp) onChange({ ...comp, props: { ...comp.props, ...patch } } as Component, `${comp.id}:${key}`)
  }

  return (
    <div className="group format-bar" aria-label="Formatting">
      <select
        className="font-select"
        title="Font"
        aria-label="Font"
        disabled={!text}
        value={text?.props.font ?? 'sans'}
        onChange={(e) => setProps({ font: e.target.value }, 'font')}
      >
        <option value="sans">Sans serif</option>
        <option value="serif">Serif</option>
        <option value="mono">Monospace</option>
      </select>
      <select
        className="size-select"
        title="Font size"
        aria-label="Font size"
        disabled={off}
        value={sized?.props.fontSize ?? 40}
        onChange={(e) => setProps({ fontSize: Number(e.target.value) }, 'size')}
      >
        {sizes.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <button
        className={'icon-btn toggle' + (text?.props.bold ? ' on' : '')}
        title="Bold (Ctrl+B)"
        aria-pressed={text?.props.bold ?? false}
        disabled={!text}
        onClick={() => setProps({ bold: !text!.props.bold }, 'bold')}
      >
        <b>B</b>
      </button>
      <button
        className={'icon-btn toggle' + (text?.props.italic ? ' on' : '')}
        title="Italic (Ctrl+I)"
        aria-pressed={text?.props.italic ?? false}
        disabled={!text}
        onClick={() => setProps({ italic: !text!.props.italic }, 'italic')}
      >
        <i>I</i>
      </button>
      <label className={'color-btn' + (off ? ' disabled' : '')} title="Text color">
        <span className="color-a">A</span>
        <span className="color-swatch" style={{ background: sized?.props.color ?? '#1b1f24' }} />
        <input type="color" disabled={off} value={sized?.props.color ?? '#1b1f24'} onChange={(e) => setProps({ color: e.target.value }, 'color')} />
      </label>
      <span className="mini-sep" />
      {(
        [
          ['left', IconAlignLeft, 'Align left'],
          ['center', IconAlignCenter, 'Align center'],
          ['right', IconAlignRight, 'Align right']
        ] as const
      ).map(([value, Icon, label]) => (
        <button
          key={value}
          className={'icon-btn toggle' + (text?.props.align === value ? ' on' : '')}
          title={label}
          aria-label={label}
          aria-pressed={text?.props.align === value}
          disabled={!text}
          onClick={() => setProps({ align: value }, 'align')}
        >
          <Icon />
        </button>
      ))}
    </div>
  )
}
