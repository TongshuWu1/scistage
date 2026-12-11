/**
 * The shared components of SciStage's interface (spec V3). Build screens from these, so that
 * every button, field and menu looks and behaves the same, in the light and the dark theme.
 * Their looks are in ui.css; `?mode=gallery` shows all of them in every state.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import './ui.css'

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ')

/** Lucide icons at the interface's size and weight. Pass the icon component: <Icon of={Undo2} />. */
export function Icon({ of: Glyph, size = 16 }: { of: React.ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: boolean }>; size?: number }): React.JSX.Element {
  return <Glyph size={size} strokeWidth={1.75} aria-hidden />
}

// ---------------------------------------------------------------- Tooltip

let lastTooltipHidden = 0

/**
 * The one tooltip of the app (spec V8): the name of a control and, on the right, its shortcut.
 * It shows after the pointer has rested on the control for half a second, 8 px from it: below it,
 * or beside it (`side="left"`, used by the tab rail so the tip lands on the stage gutter, not on the panel it names). Moving on to a
 * neighbouring control shows the next one at once.
 */
export function Tooltip({ text, shortcut, side = 'bottom', children }: { text: string; shortcut?: string; side?: 'bottom' | 'left' | 'right'; children: React.JSX.Element }): React.JSX.Element {
  const [at, setAt] = useState<DOMRect | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const hide = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setAt((cur) => {
      if (cur) lastTooltipHidden = Date.now()
      return null
    })
  }
  const show = (): void => {
    if (timer.current) clearTimeout(timer.current)
    const open = (): void => {
      const r = (anchor.current?.firstElementChild ?? anchor.current)?.getBoundingClientRect()
      if (r) setAt(r)
    }
    if (Date.now() - lastTooltipHidden < 300) open()
    else timer.current = setTimeout(open, 500)
  }
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  // Place it 8 px from the control, kept inside the window.
  useLayoutEffect(() => {
    const el = tip.current
    if (!el || !at) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const gap = 8
    let x: number
    let y: number
    if (side === 'right' || side === 'left') {
      x = side === 'right' ? at.right + gap : at.left - gap - w
      y = at.top + at.height / 2 - h / 2
      if (side === 'right' && x + w > window.innerWidth - 6) x = at.left - gap - w
      if (side === 'left' && x < 6) x = at.right + gap
    } else {
      x = at.left + at.width / 2 - w / 2
      y = at.bottom + gap
      if (y + h > window.innerHeight - 6) y = at.top - gap - h
    }
    el.style.left = `${Math.max(6, Math.min(window.innerWidth - w - 6, x))}px`
    el.style.top = `${Math.max(6, Math.min(window.innerHeight - h - 6, y))}px`
  }, [at, side])
  return (
    <span ref={anchor} style={{ display: 'contents' }} onPointerEnter={show} onPointerLeave={hide} onPointerDown={hide} onFocus={show} onBlur={hide}>
      {children}
      {at &&
        createPortal(
          <div ref={tip} className={cx('ui-tooltip', side)} role="tooltip">
            <span>{text}</span>
            {shortcut && <kbd>{shortcut}</kbd>}
          </div>,
          document.body
        )}
    </span>
  )
}

// ---------------------------------------------------------------- Buttons

export type ButtonVariant = 'default' | 'primary' | 'outline' | 'danger'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  /** 28 px everywhere, 32 px in the top bars. */
  size?: 28 | 32
  icon?: ReactNode
  selected?: boolean
  /** Shown after half a second, with the shortcut. */
  tooltip?: string
  shortcut?: string
}

export function Button({ variant = 'default', size = 28, icon, selected, tooltip, shortcut, className, children, type = 'button', ...rest }: ButtonProps): React.JSX.Element {
  const button = (
    <button type={type} className={cx('ui-btn', variant !== 'default' && variant, size === 32 && 'size-32', selected && 'selected', className)} aria-pressed={selected === undefined ? undefined : selected} {...rest}>
      {icon}
      {children}
    </button>
  )
  return tooltip ? <Tooltip text={tooltip} shortcut={shortcut}>{button}</Tooltip> : button
}

/** A square button with only an icon. `label` names it for screen readers and for the tooltip. */
export function IconButton({ label, shortcut, icon, size = 28, selected, className, ...rest }: Omit<ButtonProps, 'children' | 'tooltip' | 'variant'> & { label: string }): React.JSX.Element {
  return <Button icon={icon} size={size} selected={selected} tooltip={label} shortcut={shortcut} aria-label={label} className={cx('icon-only', className)} {...rest} />
}

// ---------------------------------------------------------------- Fields

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Shown inside the field on the left, in muted text. */
  label?: string
  /** Shown inside the field on the right, such as "px" or "%". */
  unit?: string
  /** A message makes the field invalid: red outline, and the message below. */
  invalid?: string
}

/** A text or number field. */
export function Field({ label, unit, invalid, disabled, className, ...rest }: FieldProps): React.JSX.Element {
  const id = useId()
  return (
    <div className={cx('ui-field-wrap', className)}>
      <label className={cx('ui-field', invalid && 'invalid', disabled && 'disabled')}>
        {label && <span className="ui-field-label">{label}</span>}
        <input disabled={disabled} aria-invalid={invalid ? true : undefined} aria-describedby={invalid ? id : undefined} {...rest} />
        {unit && <span className="ui-field-unit">{unit}</span>}
      </label>
      {invalid && (
        <span id={id} className="ui-field-message">
          {invalid}
        </span>
      )}
    </div>
  )
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>): React.JSX.Element {
  return (
    <select className={cx('ui-select', className)} {...rest}>
      {children}
    </select>
  )
}

/**
 * A row of radio buttons (role="radio" anywhere inside) with the keys a radio group promises (W11): one Tab stop,
 * on the chosen option or else the first one that can be chosen; the arrow keys move to the next or previous option
 * and choose it, going round at the ends; Home and End go to the first and last. Options that are disabled are skipped.
 * In a grid (columns > 1) Up and Down move a whole row.
 */
export function RadioGroup({ label, className, columns = 1, children }: { label: string; className?: string; columns?: number; children: ReactNode }): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const radios = (): HTMLButtonElement[] => [...(root.current?.querySelectorAll<HTMLButtonElement>('[role=radio]') ?? [])].filter((b) => !b.disabled)
  // After every render: the chosen option (or the first) is the group's one Tab stop.
  useLayoutEffect(() => {
    const all = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role=radio]') ?? [])]
    const usable = all.filter((b) => !b.disabled)
    const stop = usable.find((b) => b.getAttribute('aria-checked') === 'true') ?? usable[0]
    for (const b of all) b.tabIndex = b === stop ? 0 : -1
  })
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const step = { ArrowRight: 1, ArrowDown: columns, ArrowLeft: -1, ArrowUp: -columns }[e.key]
    const list = radios()
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0 || list.length === 0) return
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : step !== undefined ? (at + step + list.length) % list.length : -1
    if (to < 0) return
    e.preventDefault()
    // The arrows would otherwise also move the selected object on the slide.
    e.stopPropagation()
    const next = list[to]!
    next.focus()
    if (next.getAttribute('aria-checked') !== 'true') next.click()
  }
  return (
    <div ref={root} className={className} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {children}
    </div>
  )
}

/** A few choices side by side, one of them on. */
export function Segmented<T extends string>({ value, options, onChange, label, disabled }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean }): React.JSX.Element {
  return (
    <RadioGroup className="ui-segmented" label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} title={o.title} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </RadioGroup>
  )
}

export function Checkbox({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }): React.JSX.Element {
  return (
    <label className="ui-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="box">
        <Check size={12} strokeWidth={3} aria-hidden />
      </span>
      <span>{children}</span>
    </label>
  )
}

export function Toggle({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }): React.JSX.Element {
  return (
    <label className="ui-toggle">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span>{children}</span>
    </label>
  )
}

/** A slider drawn as a bar that fills up, with its name and value inside. */
export function Slider({ label, value, min = 0, max = 100, step = 1, unit = '', disabled, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; unit?: string; disabled?: boolean; onChange: (v: number) => void }): React.JSX.Element {
  const part = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0
  return (
    <div className={cx('ui-slider', disabled && 'disabled')}>
      <span className="fill" style={{ width: `${part * 100}%` }} />
      <span className="ui-slider-label">{label}</span>
      <span className="ui-slider-value">
        {value}
        {unit}
      </span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}

// ---------------------------------------------------------------- Tabs and panels

export interface TabItem<T extends string> {
  id: T
  label: string
  icon?: ReactNode
  disabled?: boolean
}

/** Workspace tabs: pills in the top bar. */
export function Tabs<T extends string>({ value, tabs, onChange, label }: { value: T; tabs: TabItem<T>[]; onChange: (v: T) => void; label: string }): React.JSX.Element {
  return (
    <div className="ui-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} disabled={t.disabled} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** The vertical rail of icon tabs, as on the side of the Properties dock. */
export function TabRail<T extends string>({ value, tabs, onChange, label }: { value: T; tabs: TabItem<T>[]; onChange: (v: T) => void; label: string }): React.JSX.Element {
  return (
    <div className="ui-tabrail" role="tablist" aria-orientation="vertical" aria-label={label}>
      {tabs.map((t) => (
        <Tooltip key={t.id} text={t.label} side="left">
          <button type="button" role="tab" aria-label={t.label} aria-selected={t.id === value} disabled={t.disabled} onClick={() => onChange(t.id)}>
            {t.icon}
          </button>
        </Tooltip>
      ))}
    </div>
  )
}

/** A section that folds away: chevron, title, and an optional menu button on the right. */
export function Panel({ title, defaultOpen = true, menu, children }: { title: string; defaultOpen?: boolean; menu?: ReactNode; children: ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className={cx('ui-panel', !open && 'closed')}>
      <div className="ui-panel-head">
        <button type="button" className="ui-panel-title" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
          {title}
        </button>
        {menu}
      </div>
      {open && <div className="ui-panel-body">{children}</div>}
    </section>
  )
}

// ---------------------------------------------------------------- Menu

export interface MenuItem {
  label: string
  icon?: ReactNode
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  separatorBefore?: boolean
  /** A tooltip: for a disabled row, why it is off. */
  title?: string
  /** Left out for a row that only opens a submenu. */
  onClick?: () => void
  /** More commands that open beside this row, on hover or with the Right arrow. */
  submenu?: MenuItem[]
}

/** A button of the quick row at the top of a menu: an icon with a tooltip. */
export interface QuickItem {
  label: string
  icon: ReactNode
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  onClick: () => void
}

/**
 * A list of commands. Arrow keys move, Home and End jump, Enter or Space runs, and typing a
 * letter jumps to the next command that starts with it. A row with a submenu opens it on hover,
 * Right arrow or Enter; Left arrow or Escape closes it again. `quick` is a row of icon buttons
 * above the list (Up from the first row reaches it). Closing is up to the caller: onClose is
 * called after a command ran, and on Escape.
 */
/** What had the keyboard before each open menu, so a dialog opened from a menu item can give it back there. */
const menuOpeners = new WeakMap<Element, HTMLElement>()

export function Menu({ items, quick, footer, onClose, onBack, className, style, autoFocus = true, startAt = -1 }: { items: MenuItem[]; quick?: QuickItem[]; footer?: ReactNode; onClose: () => void; /** A submenu was left with the Left arrow or Escape. */ onBack?: () => void; className?: string; style?: React.CSSProperties; autoFocus?: boolean; startAt?: number }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(startAt)
  /** The row whose submenu is open, and whether the keyboard opened it (then its first row is marked). */
  const [open, setOpen] = useState<{ i: number; keys: boolean } | null>(null)
  const [flip, setFlip] = useState(false)
  const sub = useRef<HTMLDivElement>(null)
  const anyIcon = items.some((i) => i.icon)
  // What has the keyboard when the menu opens (read while rendering, before the menu takes it).
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null))
  useEffect(() => {
    if (!autoFocus) return
    if (ref.current && opener && !onBack) menuOpeners.set(ref.current, opener)
    ref.current?.focus({ preventScroll: true })
    // A menu (not a submenu: its parent takes the keyboard back) gives the keyboard back to what opened it when it closes,
    // unless the chosen item has put it somewhere else (a text field, a dialog).
    return () => {
      if (onBack || !opener?.isConnected) return
      const now = document.activeElement
      if (!now || now === document.body || !now.isConnected) opener.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus])
  // A submenu opens to the right, or to the left when the window ends there.
  useLayoutEffect(() => {
    setFlip(false)
    const el = sub.current
    if (el && el.getBoundingClientRect().right > window.innerWidth - 4) setFlip(true)
  }, [open?.i])
  const move = (from: number, dir: 1 | -1): void => {
    for (let n = 1; n <= items.length; n++) {
      const i = (((from + dir * n) % items.length) + items.length) % items.length
      if (!items[i]!.disabled) return (setActive(i), setOpen(null))
    }
  }
  const run = (it: MenuItem, i: number, keys: boolean): void => {
    if (it.submenu) return setOpen({ i, keys })
    onClose()
    it.onClick?.()
  }
  const quickButtons = (): HTMLButtonElement[] => [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > .ui-menu-quick button:not(:disabled)') ?? [])]
  const firstRow = items.findIndex((i) => !i.disabled)
  return (
    <div
      ref={ref}
      className={cx('ui-menu', className)}
      role="menu"
      tabIndex={-1}
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        const inQuick = e.target instanceof HTMLElement && e.target.closest('.ui-menu-quick') !== null && e.target.closest('.ui-menu') === ref.current
        if (inQuick) {
          const all = quickButtons()
          const at = all.indexOf(e.target as HTMLButtonElement)
          if (e.key === 'ArrowRight') all[(at + 1) % all.length]?.focus()
          else if (e.key === 'ArrowLeft') all[(at - 1 + all.length) % all.length]?.focus()
          else if (e.key === 'ArrowDown') (ref.current?.focus(), move(-1, 1))
          else if (e.key === 'Escape') onClose()
          // Enter and Space press the button itself. They must not reach the editor behind the menu, where Enter opens a text box.
          else return void ((e.key === 'Enter' || e.key === ' ') && e.stopPropagation())
        } else if (e.key === 'ArrowDown') move(active, 1)
        else if (e.key === 'ArrowUp') {
          // Up from the first row goes to the quick row.
          if (quick && quickButtons().length > 0 && active <= firstRow) (setActive(-1), setOpen(null), quickButtons()[0]!.focus())
          else move(active < 0 ? 0 : active, -1)
        } else if (e.key === 'Home') move(-1, 1)
        else if (e.key === 'End') move(items.length, -1)
        else if (e.key === 'Escape') (onBack ?? onClose)()
        else if (e.key === 'ArrowLeft' && onBack) onBack()
        else if (e.key === 'ArrowRight' && active >= 0 && items[active]!.submenu && !items[active]!.disabled) setOpen({ i: active, keys: true })
        else if ((e.key === 'Enter' || e.key === ' ') && active >= 0 && !items[active]!.disabled) run(items[active]!, active, true)
        else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
          const k = e.key.toLowerCase()
          for (let n = 1; n <= items.length; n++) {
            const i = (Math.max(active, -1) + n) % items.length
            if (!items[i]!.disabled && items[i]!.label.toLowerCase().startsWith(k)) {
              setActive(i)
              setOpen(null)
              break
            }
          }
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {quick && quick.length > 0 && (
        <div className="ui-menu-quick" role="group" aria-label="Quick actions">
          {quick.map((q) => (
            <Tooltip key={q.label} text={q.label} shortcut={q.shortcut}>
              <button
                type="button"
                className={cx(q.danger && 'danger')}
                aria-label={q.label}
                disabled={q.disabled}
                onClick={() => {
                  onClose()
                  q.onClick()
                }}
              >
                {q.icon}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
      {items.map((it, i) => (
        <div key={it.label} role="none" className="ui-menu-row">
          {it.separatorBefore && <div className="menu-sep" role="separator" />}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-haspopup={it.submenu ? 'menu' : undefined}
            aria-expanded={it.submenu ? open?.i === i : undefined}
            className={cx(it.danger && 'danger', (i === active || open?.i === i) && 'active')}
            disabled={it.disabled}
            title={it.title}
            onPointerMove={() => {
              if (it.disabled) return
              if (active !== i) setActive(i)
              if (it.submenu ? open?.i !== i : open !== null) setOpen(it.submenu ? { i, keys: false } : null)
            }}
            onClick={() => run(it, i, false)}
          >
            {anyIcon && <span className="ui-menu-icon">{it.icon}</span>}
            <span className="ui-menu-label">{it.label}</span>
            {it.shortcut && <kbd>{it.shortcut}</kbd>}
            {it.submenu && <ChevronRight className="ui-menu-more" size={14} strokeWidth={1.75} aria-hidden />}
          </button>
          {it.submenu && open?.i === i && (
            <div ref={sub} className={cx('ui-submenu', flip && 'flip')}>
              <Menu
                items={it.submenu}
                startAt={open.keys ? it.submenu.findIndex((x) => !x.disabled) : -1}
                onClose={onClose}
                onBack={() => {
                  setOpen(null)
                  ref.current?.focus({ preventScroll: true })
                }}
              />
            </div>
          )}
        </div>
      ))}
      {footer && <div className="ui-menu-footer">{footer}</div>}
    </div>
  )
}

/** A menu at a point of the window (right-click, or under a toolbar button). Closes on a click elsewhere, Escape, or when the window loses focus. */
export function ContextMenu({ x, y, items, quick, footer, onClose }: { x: number; y: number; items: MenuItem[]; quick?: QuickItem[]; footer?: ReactNode; onClose: () => void }): React.JSX.Element {
  const [pos, setPos] = useState({ left: x, top: y })
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Listen before anything else can swallow the press: objects and the slide stop presses
    // from travelling further, which used to leave the menu open after a click on the slide.
    const close = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest('.context-menu')) return
      onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // Esc closes only the menu, not the selection behind it (as the colour picker does).
      e.stopPropagation()
      e.preventDefault()
      onClose()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('keydown', key, true)
    }
  }, [onClose])
  // Keep the menu inside the window: flip left or up near the edges.
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const { offsetWidth: w, offsetHeight: h } = el
    setPos({ left: Math.max(4, x + w > window.innerWidth - 4 ? window.innerWidth - w - 4 : x), top: Math.max(4, y + h > window.innerHeight - 4 ? window.innerHeight - h - 4 : y) })
  }, [x, y, items.length])
  return (
    <div ref={wrap} className="context-menu" style={pos}>
      <Menu items={items} quick={quick} footer={footer} onClose={onClose} />
    </div>
  )
}

// ---------------------------------------------------------------- Dialog, toast, banner

/** The controls Tab can reach inside `box`, in page order (disabled, hidden and tabindex=-1 ones left out). A summary opens its details ("Details" in the Not saved box). */
function tabStops(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]')].filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest('[inert], [hidden]') && el.getClientRects().length > 0
  )
}

/**
 * Where the keyboard goes when a dialog opens: the first text field (something to type in), else the main button
 * (the last action), else the first control, else the dialog box itself. Switches and check boxes never take it, and
 * nothing disabled does: focusing a disabled control does nothing, and the keyboard stayed on the page behind.
 */
function dialogStart(box: HTMLElement): HTMLElement {
  const stops = tabStops(box)
  const typing = stops.find((el) => (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type)) || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
  const actions = stops.filter((el) => el.closest('.ui-dialog-actions'))
  return typing ?? actions[actions.length - 1] ?? stops[0] ?? box
}

/** What has the keyboard now, read while rendering; inside a menu, what had it before the menu opened. */
function focusBefore(): HTMLElement | null {
  const now = document.activeElement
  if (now?.closest('.ui-menu')) {
    for (let m = now.closest('.ui-menu'); m; m = m.parentElement?.closest('.ui-menu') ?? null) if (menuOpeners.has(m)) return menuOpeners.get(m)!
    return null
  }
  return now instanceof HTMLElement && now !== document.body ? now : null
}

/**
 * For a popup that takes the keyboard when it opens (UI audit E4): when it closes, the keyboard goes back to what had
 * it before, unless the popup's choice has put it somewhere else.
 */
export function useReturnFocus(): void {
  const [before] = useState(focusBefore)
  useEffect(
    () => () => {
      const now = document.activeElement
      if (before?.isConnected && (!now || now === document.body || !now.isConnected)) before.focus({ preventScroll: true })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
}

/**
 * The keyboard rules of a modal box (UI audit K1), for <Dialog> and the other modal boxes: the keyboard goes inside
 * when it opens and back to what had it when it closes; it never falls to the page behind; Tab and Shift+Tab go
 * round inside. Put the returned handler in the box's onKeyDown. The box needs tabIndex={-1}.
 */
export function useModalFocus(ref: React.RefObject<HTMLElement | null>): (e: React.KeyboardEvent) => void {
  // Read while rendering: by the time an effect runs, a field with autoFocus inside the box has the keyboard already.
  const [before] = useState(focusBefore)
  useEffect(() => {
    const box = ref.current
    if (box && !box.contains(document.activeElement)) dialogStart(box).focus()
    // If the focused control goes away (a button that hides itself, a row that closes), the keyboard would fall to the
    // page behind, where Tab and Esc no longer reach the box: catch it and put it back on the box.
    let check = 0
    const out = (e: FocusEvent): void => {
      if (e.relatedTarget) return
      cancelAnimationFrame(check)
      check = requestAnimationFrame(() => {
        if (box && box.isConnected && (document.activeElement === document.body || document.activeElement === null)) box.focus()
      })
    }
    box?.addEventListener('focusout', out)
    return () => {
      cancelAnimationFrame(check)
      box?.removeEventListener('focusout', out)
      if (before?.isConnected) before.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (e) => {
    const box = ref.current
    if (e.key !== 'Tab' || !box) return
    const stops = tabStops(box)
    const first = stops[0]
    const last = stops[stops.length - 1]
    if (!first || !last) return e.preventDefault()
    const now = document.activeElement
    if (now === box) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
      return
    }
    const at = stops.indexOf(now as HTMLElement)
    if (at === -1) {
      // Inside something the list cannot see into, such as the shadow root of a preview: Tab moves on as usual, and
      // if that takes it out of the box, it goes round to the other end instead.
      const back = e.shiftKey
      setTimeout(() => {
        if (box.isConnected && !box.contains(document.activeElement)) (back ? last : first).focus()
      })
      return
    }
    if (e.shiftKey && at === 0) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && at === stops.length - 1) {
      e.preventDefault()
      first.focus()
    }
  }
}

/** A question or a form in the middle of the window. Buttons go in `actions`, the main one last. Escape calls onClose. */
export function Dialog({ title, children, actions, onClose, wide, className }: { title: string; children: ReactNode; actions: ReactNode; onClose: () => void; wide?: boolean; className?: string }): React.JSX.Element {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const keys = useModalFocus(ref)
  return createPortal(
    // A press beside the box must not move the keyboard: a question it opens (such as "Discard your changes?")
    // keeps the focus it chose, Keep editing (audit S4).
    <div className="ui-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()} onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      <div
        ref={ref}
        className={cx('ui-dialog', wide && 'wide', className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') onClose()
          keys(e)
        }}
      >
        <h2 id={id} className="ui-dialog-title">
          {title}
        </h2>
        <div className="ui-dialog-body">{children}</div>
        <div className="ui-dialog-actions">{actions}</div>
      </div>
    </div>,
    document.body
  )
}

export type Tone = 'info' | 'success' | 'warning' | 'danger'

/** A short confirmation at the bottom left. Put toasts inside one <Toasts>, which is the part screen readers read. */
export function Toast({ tone = 'info', icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <div className={cx('ui-toast', tone)}>
      {icon}
      <span>{children}</span>
    </div>
  )
}
export function Toasts({ children }: { children: ReactNode }): React.JSX.Element {
  // Keep <Toasts> on the page and put or take away the toast inside it: a screen reader reads what is added to a
  // status region that is already there, and often says nothing for one that appears with its text (UI audit K6).
  return (
    <div className="ui-toasts" role="status">
      {children}
    </div>
  )
}

/** A bar under the toolbar for errors, updates and recovery. Buttons go in `actions`. */
export function Banner({ tone = 'info', icon, children, actions, alert }: { tone?: Tone; icon?: ReactNode; children: ReactNode; actions?: ReactNode; /** Say it at once to a screen reader, whatever the tone: for what cannot wait (work that is not being saved). */ alert?: boolean }): React.JSX.Element {
  return (
    <div className={cx('ui-banner', tone)} role={alert || tone === 'danger' ? 'alert' : 'status'}>
      {icon}
      <span className="ui-banner-text">{children}</span>
      {actions}
    </div>
  )
}

// ---------------------------------------------------------------- Small pieces

/** A pill with an icon and a few words, for a state such as "Saved". */
export function Chip({ tone = 'info', icon, children, title }: { tone?: Tone; icon?: ReactNode; children: ReactNode; title?: string }): React.JSX.Element {
  return (
    <span className={cx('ui-chip', tone)} title={title}>
      {icon}
      {children}
    </span>
  )
}

/** A square of colour to pick. `color` is deck content (any CSS colour), not an interface colour. */
export function ColorSwatch({ color, label, selected, disabled, onClick }: { color: string; label: string; selected?: boolean; disabled?: boolean; onClick?: () => void }): React.JSX.Element {
  return <button type="button" className={cx('ui-swatch', selected && 'selected')} style={{ background: color }} title={label} aria-label={label} aria-pressed={selected} disabled={disabled} onClick={onClick} />
}

/** A round button for one click step ("Start", "1", "2"…). */
export function StepPill({ selected, disabled, onClick, children }: { selected?: boolean; disabled?: boolean; onClick?: () => void; children: ReactNode }): React.JSX.Element {
  return (
    <button type="button" className={cx('ui-steppill', selected && 'selected')} aria-pressed={selected} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}

/** A numbered slide thumbnail. The slide itself (a Stage) goes in as children. */
export function Thumbnail({ number, selected, className, children, ...rest }: { number: number; selected?: boolean; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div className={cx('ui-thumb', selected && 'selected', className)} role="option" aria-selected={!!selected} aria-label={`Slide ${number}`} {...rest}>
      <span className="num">{number}</span>
      <div className="thumb-frame">{children}</div>
    </div>
  )
}
