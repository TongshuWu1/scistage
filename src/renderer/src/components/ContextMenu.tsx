import { useEffect } from 'react'

export interface MenuItem {
  label: string
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  separatorBefore?: boolean
  onClick: () => void
}

/** Right-click menu. Closes on any click, Escape, scroll or window blur. */
export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }): React.JSX.Element {
  const { x, y, items, onClose } = props
  useEffect(() => {
    // Listen before anything else can swallow the press: objects and the slide stop presses
    // from travelling further, which used to leave the menu open after a click on the slide.
    const close = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest('.context-menu')) return
      onClose()
    }
    const blur = (): void => onClose()
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('blur', blur)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])

  // Keep the menu on screen.
  const left = Math.min(x, window.innerWidth - 230)
  const top = Math.min(y, window.innerHeight - items.length * 30 - 16)

  return (
    <div className="context-menu" role="menu" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      {items.map((it) => (
        <div key={it.label}>
          {it.separatorBefore && <div className="menu-sep" />}
          <button
            role="menuitem"
            className={it.danger ? 'danger' : ''}
            disabled={it.disabled}
            onClick={() => {
              onClose()
              it.onClick()
            }}
          >
            <span>{it.label}</span>
            {it.shortcut && <kbd>{it.shortcut}</kbd>}
          </button>
        </div>
      ))}
    </div>
  )
}
