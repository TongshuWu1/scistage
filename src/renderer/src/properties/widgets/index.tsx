import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { evaluate, formatNumber, scrub, settle, stepBy, type NumberRules } from '@core/numberField'
import { bezierOf, easeName, EASES, type EaseId, type MotionLib } from '@core/clips'
import { CurveEditor } from './CurveEditor'
import { matchesQuery } from '@core/library'
import { colorLabel, resolveColor } from '@core/theme'
import { ColorPicker } from '../../components/ColorPicker'
import { useTheme } from '../../components/Theme'
import { ContextMenu, Icon, RadioGroup, Tooltip, type MenuItem } from '../../ui'
import { beginGesture, endGesture } from '../../gesture'

/**
 * The widgets of the Properties dock. Every panel is built from these, so every row has the same
 * height (28 px), the same corners, and starts at the same line. A value of `null` means the
 * selected objects differ: the widget shows "Mixed", and setting a value sets it on all of them.
 */

/** What the dock tells its rows: the search text, and whether anything may be changed. */
export const PropsUi = createContext<{ query: string; disabled: boolean }>({ query: '', disabled: false })
const useDisabled = (own?: boolean): boolean => useContext(PropsUi).disabled || own === true

/** A label on the fixed line at the left, and its controls. Hidden while the search text does not match the label. */
export function Row({ label, keywords, menu, children }: { label: string; keywords?: string; menu?: MenuItem[]; children: ReactNode }): React.JSX.Element | null {
  const { query } = useContext(PropsUi)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  if (query.trim() !== '' && !matchesQuery(`${label} ${keywords ?? ''}`, query)) return null
  return (
    <div
      className="prop-row"
      data-row={label}
      onContextMenu={(e) => {
        if (!menu || menu.length === 0) return
        e.preventDefault()
        setAt({ x: e.clientX, y: e.clientY })
      }}
    >
      <span className="prop-label" title={label}>
        {label}
      </span>
      <div className="prop-controls">{children}</div>
      {at && menu && <ContextMenu x={at.x} y={at.y} items={menu} onClose={() => setAt(null)} />}
    </div>
  )
}

/** A line of explanation inside a panel. It stays out of search results unless it matches. */
export function Hint({ children }: { children: ReactNode }): React.JSX.Element | null {
  const { query } = useContext(PropsUi)
  return query.trim() !== '' ? null : <p className="prop-hint">{children}</p>
}

/** Fills the right half of a row, so that a short field keeps the left half. */
export const Half = (): React.JSX.Element => <span className="prop-half" />

/**
 * A number. Click to type; sums such as 1920/2 or +40 work. Drag sideways to change it
 * (Shift: finer, Ctrl: steps of ten). Arrow keys step it, ten at a time with Shift.
 */
export function NumberField(props: {
  /** null: the selected objects differ. undefined: no value (shown as the placeholder). */
  value: number | null | undefined
  onChange: (v: number) => void
  /** Called when the field is emptied, for values that may be "none". */
  onEmpty?: () => void
  label: string
  /** A letter inside the field (X, Y, W, H): the handle to drag. */
  inner?: string
  unit?: string
  rules?: NumberRules
  placeholder?: string
  disabled?: boolean
}): React.JSX.Element {
  const { value, onChange, onEmpty, label, inner, unit, rules = {}, placeholder } = props
  const disabled = useDisabled(props.disabled)
  /** The text while typing; null when the field just shows the value. */
  const [text, setText] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null)
  const shown = typeof value === 'number' ? formatNumber(value) : ''
  const current = typeof value === 'number' ? value : null

  const commit = (raw: string): boolean => {
    if (raw.trim() === '') {
      if (onEmpty && value !== undefined) onEmpty()
      return true
    }
    const v = evaluate(raw, current)
    if (v === null) return false
    const next = settle(v, rules)
    if (next !== current) onChange(next)
    return true
  }
  const finish = (): void => {
    if (text !== null && text !== shown && !commit(text)) {
      // Not a number: the old value comes back, with a short red flash.
      setBad(true)
      setTimeout(() => setBad(false), 600)
    }
    setText(null)
  }

  return (
    <label
      title={shown === '' ? undefined : `${label}: ${shown}${unit ?? ''}`}
      className={'prop-field prop-number' + (disabled ? ' disabled' : '') + (bad ? ' invalid' : '') + (text === null ? ' scrubbable' : '')}
      onPointerDown={(e) => {
        // While typing, the mouse edits text as usual. Otherwise a press may become a drag.
        if (disabled || e.button !== 0 || text !== null || current === null) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, start: current, moved: false }
        beginGesture()
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const dx = e.clientX - d.x
        if (!d.moved && Math.abs(dx) < 3) return
        d.moved = true
        const next = scrub(d.start, dx, rules, { fine: e.shiftKey, snap: e.ctrlKey })
        if (next !== current) onChange(next)
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        endGesture()
        if (!d) return
        e.currentTarget.releasePointerCapture(e.pointerId)
        // A press without a drag is a click: start typing.
        if (!d.moved) input.current?.focus()
      }}
      onPointerCancel={() => ((drag.current = null), endGesture())}
      onClick={(e) => {
        // The label would pass a click on to the input; pressing is handled above.
        if (text === null && current !== null) e.preventDefault()
      }}
    >
      {inner && (
        <span className="prop-inner" aria-hidden>
          {inner}
        </span>
      )}
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        spellCheck={false}
        aria-label={label}
        disabled={disabled}
        placeholder={value === null ? 'Mixed' : placeholder}
        className={value === null ? 'mixed' : undefined}
        value={text ?? shown}
        onFocus={(e) => {
          setText(shown)
          e.currentTarget.select()
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            // Leaving the field takes what was typed (onBlur), once. Taking it here too would take it twice.
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            setText(null)
            // Blur without committing what was typed.
            const el = e.currentTarget
            setTimeout(() => el.blur(), 0)
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const base = evaluate(text ?? shown, current) ?? current
            if (base === null) return
            const next = stepBy(base, e.key === 'ArrowUp' ? 1 : -1, rules, e.shiftKey)
            setText(formatNumber(next))
            if (next !== current) onChange(next)
          }
        }}
      />
      {unit && <span className="prop-unit">{unit}</span>}
    </label>
  )
}

/** A share from 0 to 1, drawn as a bar that fills up and shown in percent. Drag it, or use the arrow keys. */
export function SliderField({ value, onChange, label, disabled: off }: { value: number | null; onChange: (v: number) => void; label: string; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  const pct = value === null ? null : Math.round(value * 100)
  return (
    <div className={'prop-field prop-slider' + (disabled ? ' disabled' : '')}>
      <span className="fill" style={{ width: `${pct ?? 0}%` }} />
      <span className={'prop-slider-value' + (pct === null ? ' mixed' : '')}>{pct === null ? 'Mixed' : `${pct}%`}</span>
      <input type="range" aria-label={label} min={0} max={100} step={1} value={pct ?? 0} disabled={disabled} onChange={(e) => onChange(Number(e.target.value) / 100)} onKeyDown={(e) => e.stopPropagation()} />
    </div>
  )
}

/** Two to four choices side by side, as icons with tooltips. */
export function SegmentedField<T extends string>({ value, options, onChange, label, disabled: off }: { value: T | null; options: { value: T; icon: LucideIcon; title: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  return (
    <RadioGroup className="prop-seg" label={label}>
      {options.map((o) => (
        <Tooltip key={o.value} text={o.title}>
          <button type="button" role="radio" aria-label={o.title} aria-checked={o.value === value} disabled={disabled} onClick={() => o.value !== value && onChange(o.value)}>
            <Icon of={o.icon} size={15} />
          </button>
        </Tooltip>
      ))}
    </RadioGroup>
  )
}

/** Buttons side by side that each do something (bring forward, align left), in the same well as a segmented row. */
export function ActionsField({ actions, label }: { actions: { icon: LucideIcon; title: string; shortcut?: string; onClick: () => void; disabled?: boolean; on?: boolean }[]; label: string }): React.JSX.Element {
  const disabled = useDisabled()
  return (
    <div className="prop-seg actions" role="group" aria-label={label}>
      {actions.map((a) => (
        <Tooltip key={a.title} text={a.title} shortcut={a.shortcut}>
          <button type="button" aria-label={a.title} aria-pressed={a.on} disabled={disabled || a.disabled} onClick={a.onClick}>
            <Icon of={a.icon} size={15} />
          </button>
        </Tooltip>
      ))}
    </div>
  )
}

/** One choice out of a longer list. */
export function SelectField({ value, options, onChange, label, disabled: off }: { value: string | null; options: { value: string; label: string; group?: string }[]; onChange: (v: string) => void; label: string; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  const groups = [...new Set(options.map((o) => o.group ?? ''))]
  const known = value === null || options.some((o) => o.value === value)
  return (
    <select className={'prop-field prop-select' + (value === null ? ' mixed' : '')} aria-label={label} title={options.find((o) => o.value === value)?.label} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.stopPropagation()}>
      {value === null && (
        <option value="" hidden>
          Mixed
        </option>
      )}
      {!known && <option value={value}>{value}</option>}
      {groups.map((g) =>
        g === '' ? (
          options.filter((o) => !o.group).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))
        ) : (
          <optgroup key={g} label={g}>
            {options.filter((o) => o.group === g).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </optgroup>
        )
      )}
    </select>
  )
}

/** On or off. */
/**
 * An on/off switch. `text` says what ON does and stays the same in both states (W4), so the words never contradict the
 * switch; `example` is a muted sample after it (such as "2 / 3"). Without `text` the old on/off words show.
 */
export function SwitchField({ value, onChange, label, text, example, on = 'On', off = 'Off', disabled: no }: { value: boolean | null; onChange: (v: boolean) => void; label: string; text?: string; example?: string; on?: string; off?: string; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(no)
  return (
    <label className={'prop-switch' + (disabled ? ' disabled' : '')}>
      <input type="checkbox" role="switch" aria-label={label} checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span className={'prop-switch-text' + (value === null ? ' mixed' : '')}>
        {value === null ? 'Mixed' : (text ?? (value ? on : off))}
        {example !== undefined && value !== null && <span className="prop-switch-example"> {example}</span>}
      </span>
    </label>
  )
}

/** A colour: swatch and name, opening the app's colour picker. `none` adds a "None" choice. */
export function ColorField({ value, onChange, label, none, first, plainOnly, disabled: off }: { value: string | null; onChange: (v: string) => void; label: string; none?: { value: string; back: string }; first?: { label: string; value: string }; plainOnly?: boolean; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  const theme = useTheme()
  const isNone = none !== undefined && value === none.value
  const name = value === null ? 'Mixed' : isNone ? 'None' : first && value === first.value ? first.label : colorLabel(value)
  return (
    <ColorPicker className={'prop-field prop-color' + (disabled ? ' disabled' : '')} title={label} value={isNone ? null : value} disabled={disabled} plainOnly={plainOnly} first={first} onChange={onChange} onClear={none && !isNone ? () => onChange(none.value) : undefined}>
      <span className={'prop-swatch' + (isNone || value === null ? ' none' : '')} style={isNone || value === null ? undefined : { background: resolveColor(value, theme) }} />
      <span className={'prop-color-name' + (value === null ? ' mixed' : '')} title={name}>
        {name}
      </span>
    </ColorPicker>
  )
}

/** A line of text. Changes go out as they are typed; the caller merges them into one undo step. */
export function TextField({ value, onChange, label, placeholder, lead, disabled: off, code }: { value: string | null; onChange: (v: string) => void; label: string; placeholder?: string; lead?: ReactNode; disabled?: boolean; /** The value is code (class names): shown in the code font. */ code?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  return (
    <label className={'prop-field prop-text' + (code ? ' code' : '') + (disabled ? ' disabled' : '')}>
      {lead}
      <input type="text" aria-label={label} title={value ?? undefined} disabled={disabled} placeholder={value === null ? 'Mixed' : placeholder} className={value === null ? 'mixed' : undefined} value={value ?? ''} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
    </label>
  )
}

/** Several lines of code, such as LaTeX. `focusToken` moves the keyboard here when it changes. */
/** The last focus request a code field acted on (see CodeField). */
let usedFocusToken = 0

export function CodeField({ value, onChange, onLeave, label, rows = 5, focusToken = 0, disabled: off }: { value: string; onChange: (v: string) => void; /** The field lost the keyboard. */ onLeave?: (value: string) => void; label: string; rows?: number; focusToken?: number; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  const ref = useRef<HTMLTextAreaElement>(null)
  /** The slide, when it sent the focus here (Enter or F2 on an equation): Esc goes back to it (W11, K2). */
  const back = useRef<HTMLElement | null>(null)
  useEffect(() => {
    // Each request to focus is used once: the field drawn again later (an undo brings its object back) keeps out of the way.
    if (focusToken > usedFocusToken) {
      usedFocusToken = focusToken
      const from = document.activeElement
      back.current = from instanceof HTMLElement && from.matches('.stage-outer') ? from : null
      ref.current?.focus()
      ref.current?.select()
    }
  }, [focusToken])
  return (
    <textarea
      ref={ref}
      className="prop-code"
      aria-label={label}
      rows={rows}
      spellCheck={false}
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => {
        back.current = null
        // A blur also comes when the whole window loses focus (Alt+Tab to copy something): that is not leaving the
        // field, which gets the focus back by itself. Only a real leave counts (audit on PR 111).
        if (document.hasFocus()) onLeave?.(e.currentTarget.value)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        const to = back.current
        if (e.key !== 'Escape' || !to?.isConnected) return
        e.preventDefault()
        to.focus()
      }}
    />
  )
}

/** A button that fills the row, or shares it with others. */
export function RowButton({ icon, children, onClick, title, on, disabled: off }: { icon?: LucideIcon; children: ReactNode; onClick: () => void; title?: string; on?: boolean; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  return (
    <button type="button" className={'prop-button' + (on ? ' on' : '')} title={title} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {icon && <Icon of={icon} size={15} />}
      <span>{children}</span>
    </button>
  )
}

/** A small on/off icon button for the header of a panel (lock). */
export function IconToggle({ icon, on, title, shortcut, onClick, disabled }: { icon: LucideIcon; on: boolean; title: string; shortcut?: string; onClick: () => void; disabled?: boolean }): React.JSX.Element {
  return (
    <Tooltip text={title} shortcut={shortcut}>
      <button type="button" className="prop-head-toggle" aria-label={title} aria-pressed={on} disabled={disabled} onClick={onClick}>
        <Icon of={icon} size={15} />
      </button>
    </Tooltip>
  )
}

/** Two or three short choices side by side, as words. A choice can be unavailable, with a tooltip saying why. */
export function ChoiceField<T extends string>({ value, options, onChange, label, disabled: off }: { value: T | null; options: { value: T; label: string; title?: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  return (
    <RadioGroup className="prop-seg words" label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} title={o.title} disabled={disabled || o.disabled} onClick={() => o.value !== value && onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </RadioGroup>
  )
}

/** How each curve is drawn in the picker: time runs to the right, the amount of change goes up. */
export const CURVE_PATHS: Record<EaseId, string> = {
  smooth: 'M2 16 C 9.2 16, 5.6 2, 20 2',
  slowDown: 'M2 16 C 2 16, 5.6 2, 20 2',
  speedUp: 'M2 16 C 9.2 16, 20 2, 20 2',
  linear: 'M2 16 L 20 2',
  // Drawn with its end a little lower than the others, so that going past the end shows.
  overshoot: 'M2 16 C 7 -6, 12 0, 20 5',
  bounce: 'M2 16 Q 5.5 16, 8.5 2 Q 11.5 9, 14 2 Q 16 5.5, 17.5 2 Q 18.8 3.6, 20 2',
  hold: 'M2 16 H 20 V 2'
}

/** What can be done with the presentation's own curves (My curves) from a curve picker. */
export interface MyCurves {
  /** Keep a curve under a name. Gives the saved curve's id, or null when it could not be saved. */
  save: (name: string, bezier: [number, number, number, number]) => string | null
  /** Give a saved curve another name. False when it could not be done (the name is taken). */
  rename: (id: string, name: string) => boolean
  remove: (id: string) => void
  /** How many animations use a saved curve: one that is used cannot be deleted. */
  uses: (id: string) => number
}

/**
 * The curve an animation follows through its time: seven small drawings, then the presentation's own
 * curves, one of them picked, with its name beside them. "Edit curve…" opens the curve editor under the
 * row. A saved curve is renamed or deleted from its right-click list, or from "…" for the one picked.
 */
export function CurveField({ value, onChange, label, lib, mine, disabled: off }: { value: string; onChange: (v: string) => void; label: string; lib: MotionLib; /** Without it there is no editor, and saved curves can only be picked. */ mine?: MyCurves; disabled?: boolean }): React.JSX.Element {
  const disabled = useDisabled(off)
  const [editing, setEditing] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const saved = (id: string): { id: string; name: string } | undefined => lib.eases.find((e) => e.id === id)
  // A curve of one's own that is not saved under a name is shown as the last drawing, so that something is always picked.
  const loose = !(value in EASES) && !saved(value) ? bezierOf(value) : null
  const drawn = (b: readonly number[]): string => `M2 16 C ${2 + b[0]! * 18} ${16 - b[1]! * 14}, ${2 + b[2]! * 18} ${16 - b[3]! * 14}, 20 2`
  const one = (id: string, name: string, d: string, own: boolean): React.JSX.Element => (
    <Tooltip key={id} text={name}>
      <button
        type="button"
        role="radio"
        aria-checked={value === id}
        aria-label={name}
        className={'prop-curve' + (own ? ' mine' : '') + (value === id ? ' on' : '')}
        disabled={disabled}
        onClick={() => onChange(id)}
        onContextMenu={(e) => {
          if (!mine || !saved(id)) return
          e.preventDefault()
          e.stopPropagation()
          setMenu({ id, x: e.clientX, y: e.clientY })
        }}
      >
        <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true">
          <path d={d} />
        </svg>
      </button>
    </Tooltip>
  )
  const items = (id: string): MenuItem[] => [
    { label: 'Rename…', onClick: () => (setRefused(null), setNaming({ id, name: saved(id)?.name ?? '' })) },
    {
      label: 'Delete',
      danger: true,
      onClick: () => {
        const n = mine!.uses(id)
        if (n > 0) return setRefused(`Used by ${n === 1 ? '1 animation' : `${n} animations`}. Give ${n === 1 ? 'it' : 'them'} another curve first, then "${saved(id)?.name}" can be deleted.`)
        setRefused(null)
        mine!.remove(id)
      }
    }
  ]
  const taken = naming !== null && lib.eases.some((e) => e.id !== naming.id && e.name === naming.name.trim())
  return (
    <div className="prop-curves">
      <RadioGroup className="prop-curve-row" label={label}>
        {(Object.keys(EASES) as EaseId[]).map((id) => one(id, EASES[id].name, CURVE_PATHS[id], false))}
        {lib.eases.map((e) => one(e.id, e.name, drawn(e.bezier), true))}
        {loose && one(value, 'Custom curve', drawn(loose), true)}
        <span className="prop-curve-name">{easeName(value, lib)}</span>
        {mine && saved(value) && (
          <button
            type="button"
            className="prop-curve-more"
            aria-label={`More for the curve ${saved(value)!.name}`}
            aria-haspopup="menu"
            disabled={disabled}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ id: value, x: r.left, y: r.bottom + 2 })
            }}
          >
            …
          </button>
        )}
        {mine && (
          <button type="button" className="prop-curve-edit" aria-expanded={editing} disabled={disabled} onClick={() => setEditing(!editing)}>
            {editing ? 'Close' : 'Edit curve…'}
          </button>
        )}
      </RadioGroup>
      {naming && mine && (
        <form
          className="curve-actions"
          onSubmit={(e) => {
            e.preventDefault()
            if (naming.name.trim() === '' || taken) return
            if (mine.rename(naming.id, naming.name.trim())) setNaming(null)
          }}
        >
          <input className="curve-text" aria-label="New name of the curve" autoFocus maxLength={80} value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} onKeyDown={(e) => (e.key === 'Escape' ? setNaming(null) : undefined, e.stopPropagation())} />
          <button type="submit" className="curve-btn primary" disabled={naming.name.trim() === '' || taken}>
            Rename
          </button>
        </form>
      )}
      {naming && taken && <div className="curve-problem">Another curve is already called that.</div>}
      {refused && (
        <div className="curve-note" role="status">
          {refused}
        </div>
      )}
      {editing && mine && !disabled && <CurveEditor value={value} lib={lib} label={`${label}: editor`} onChange={onChange} onSave={mine.save} onClose={() => setEditing(false)} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  )
}
