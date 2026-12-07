import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { COLOR_LABELS, EXAMPLE_HEX, THEME_COLORS, colorLabel, resolveColor, themeColorName, themeRef } from '@core/theme'
import { Pipette } from 'lucide-react'
import { Tooltip } from '../ui'
import { useTheme } from './Theme'
import { ColorWheel } from './ColorWheel'

/** Chromium's eyedropper. It is asked for at run time, because not every system offers it. */
declare global {
  interface Window {
    EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> }
  }
}
const canPickFromScreen = typeof window !== 'undefined' && typeof window.EyeDropper === 'function'

// ---- recently used colours: remembered on this computer, not in the project -----

const RECENT_KEY = 'scistage.recentColors'
const MAX_RECENT = 8
const isHex = (v: string): boolean => /^#[0-9a-fA-F]{6}$/.test(v)

function readRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && isHex(v)).slice(0, MAX_RECENT) : []
  } catch {
    return []
  }
}
function addRecent(color: string): void {
  if (!isHex(color)) return
  const c = color.toLowerCase()
  const next = [c, ...readRecent().filter((x) => x !== c)].slice(0, MAX_RECENT)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // Not being able to remember recent colours is harmless.
  }
}

/**
 * The one colour picker of the app: theme colours first (they follow the theme),
 * then recently used colours, then any colour. `value` is a CSS colour or "theme:<name>".
 */
export function ColorPicker(props: {
  value: string | null
  onChange: (value: string) => void
  /** What the button is for, e.g. "Fill color". */
  title: string
  disabled?: boolean
  /** Only plain colours, no theme references. Used when editing the theme itself. */
  plainOnly?: boolean
  /** A plain colour offered before the theme colours, e.g. Black for shadows. */
  first?: { label: string; value: string }
  /** Adds a "None" button, e.g. to remove a highlight. */
  onClear?: () => void
  /** Custom button content (toolbar). Without it the button shows a swatch and the colour's name. */
  children?: React.ReactNode
  className?: string
}): React.JSX.Element {
  const { value, onChange, title, disabled = false, plainOnly = false, first, onClear, children, className } = props
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const [hexText, setHexText] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  /** Last colour chosen from "any colour" while open; it becomes a recent colour when the picker closes. */
  const custom = useRef<string | null>(null)

  const shown = value === null ? null : resolveColor(value, theme)
  const name = value === null ? null : themeColorName(value)

  const close = (): void => {
    if (custom.current) addRecent(custom.current)
    custom.current = null
    setOpen(false)
  }
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent): void => {
      const t = e.target as Node
      if (!popover.current?.contains(t) && !button.current?.contains(t)) closeRef.current()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // Esc closes only the pop-up, not the text editor or the selection behind it.
      e.stopPropagation()
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [open])

  // Keep the pop-up inside the window, below the button when there is room.
  useLayoutEffect(() => {
    if (!open || !button.current || !popover.current) return
    const b = button.current.getBoundingClientRect()
    const p = popover.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(b.left, window.innerWidth - p.width - 8))
    const top = b.bottom + 4 + p.height > window.innerHeight - 8 ? Math.max(8, b.top - p.height - 4) : b.bottom + 4
    setPos((old) => (old.left === left && old.top === top ? old : { left, top }))
  }, [open])

  const pick = (v: string): void => {
    onChange(v)
    close()
  }
  const pickCustom = (v: string): void => {
    custom.current = v
    onChange(v)
  }
  /** The eyedropper: click anywhere on the screen to take that colour. Cancelling it changes nothing. */
  const fromScreen = async (): Promise<void> => {
    try {
      const picked = (await new window.EyeDropper!().open()).sRGBHex.toLowerCase()
      if (!isHex(picked)) return
      setHexText(picked)
      pickCustom(picked)
    } catch {
      // Esc was pressed, or the system has no eyedropper after all.
    }
  }
  // Buttons must not take the keyboard focus away from text being edited.
  const keep = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() }
  const recent = open ? readRecent() : []

  return (
    <>
      <Tooltip text={title}>
        <button
          ref={button}
          type="button"
          className={className ?? 'color-field'}
          aria-label={title}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          {...keep}
          onClick={() => {
            if (open) return close()
            setHexText(shown && isHex(shown) ? shown : '')
            setOpen(true)
          }}
        >
          {children ?? (
            <>
              <span className="swatch" style={{ background: shown ?? 'transparent' }} />
              <span className={'color-name' + (name === 'unknown' ? ' warn' : '')}>{value === null ? 'Mixed' : colorLabel(value)}</span>
            </>
          )}
        </button>
      </Tooltip>
      {open && (
        <div ref={popover} className="color-popover" role="dialog" aria-label={title} style={{ left: pos.left, top: pos.top }}>
          {!plainOnly && (
            <>
              <div className="color-heading">Theme colors</div>
              <div className="swatches">
                {first && <button type="button" className={'swatch-btn' + (value === first.value ? ' on' : '')} title={first.label} aria-label={first.label} style={{ background: first.value }} {...keep} onClick={() => pick(first.value)} />}
                {THEME_COLORS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={'swatch-btn' + (name === n ? ' on' : '')}
                    title={COLOR_LABELS[n]}
                    aria-label={COLOR_LABELS[n]}
                    data-theme-color={n}
                    style={{ background: theme.colors[n] }}
                    {...keep}
                    onClick={() => pick(themeRef(n))}
                  />
                ))}
              </div>
            </>
          )}
          {recent.length > 0 && (
            <>
              <div className="color-heading">Recent</div>
              <div className="swatches">
                {recent.map((c) => (
                  <button key={c} type="button" className={'swatch-btn' + (value === c ? ' on' : '')} title={c} aria-label={c} style={{ background: c }} {...keep} onClick={() => pick(c)} />
                ))}
              </div>
            </>
          )}
          <div className="color-heading">Any color</div>
          <ColorWheel
            value={shown && isHex(shown) ? shown : null}
            onChange={(hex) => {
              setHexText(hex)
              pickCustom(hex)
            }}
          />
          <div className="color-custom">
            <span className="swatch" style={{ background: shown ?? 'transparent' }} />
            <input
              type="text"
              aria-label="Color code"
              placeholder={EXAMPLE_HEX}
              spellCheck={false}
              maxLength={7}
              value={hexText}
              onChange={(e) => {
                const v = e.target.value.trim()
                setHexText(v)
                const full = v.startsWith('#') ? v : '#' + v
                if (isHex(full)) pickCustom(full.toLowerCase())
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') close()
              }}
            />
            {canPickFromScreen && (
              <button type="button" className="color-eyedropper" title="Pick a color from the screen" aria-label="Pick a color from the screen" {...keep} onClick={() => void fromScreen()}>
                <Pipette size={15} strokeWidth={1.75} aria-hidden />
              </button>
            )}
            {onClear && (
              <button
                type="button"
                {...keep}
                onClick={() => {
                  onClear()
                  close()
                }}
              >
                None
              </button>
            )}
          </div>
          {name === 'unknown' && <p className="color-warning">This object uses a theme color that does not exist, so it is shown in the text color. Pick a color to fix it.</p>}
        </div>
      )}
    </>
  )
}

/** A labelled colour picker for the Properties panel. */
export function ColorField(props: { label: string; value: string | null; onChange: (value: string) => void; plainOnly?: boolean }): React.JSX.Element {
  const theme = useTheme()
  const unknown = props.value !== null && themeColorName(props.value) === 'unknown'
  return (
    <div className="field">
      <span>{props.label}</span>
      <ColorPicker title={props.label} value={props.value} onChange={props.onChange} plainOnly={props.plainOnly} />
      {unknown && <span className="warn">Unknown theme color, shown as {theme.colors.text}</span>}
    </div>
  )
}
