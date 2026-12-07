import { useEffect, useRef } from 'react'
import { WHEEL_HOLD_MS, WHEEL_HOLD_RING_MS, WHEEL_OPENS_KEY, WHEEL_HINT } from './shared'
import type { MenusCtx } from './useMenus'

/** The right mouse button on the slide: a click opens the list, a hold or drag opens the quick wheel. */
export function useRightPress(c: MenusCtx) {
  const { croppingId, editingId, preview, selectedIds, setHoldRing, setMenu, setSelectedIds, setToast, setWheel, show, tool, view } = c
  // ---- the right mouse button on the slide: click for the list, hold or drag for the quick wheel ----
  const rightPress = useRef<{ x: number; y: number; onObject: boolean; wheel: boolean } | null>(null)
  const holdTimers = useRef<number[]>([])
  const rightLive = useRef({ selectedIds, canWheel: false })
  rightLive.current = { selectedIds, canWheel: view === 'editor' && !show && !preview && editingId === null && croppingId === null && tool === null }
  useEffect(() => {
    const stopHold = (): void => {
      holdTimers.current.forEach((t) => window.clearTimeout(t))
      holdTimers.current = []
      setHoldRing(null)
    }
    const open = (p: { x: number; y: number; wheel: boolean }, held: boolean): void => {
      stopHold()
      p.wheel = true
      setMenu(null)
      setWheel({ x: p.x, y: p.y, held })
      const opens = Number(localStorage.getItem(WHEEL_OPENS_KEY)) || 0
      if (opens < 3) {
        localStorage.setItem(WHEEL_OPENS_KEY, String(opens + 1))
        setToast(WHEEL_HINT)
      }
    }
    const down = (e: PointerEvent): void => {
      rightPress.current = null
      stopHold()
      if (e.button !== 2 || !(e.target instanceof Element) || !e.target.closest('main.canvas .stage-outer')) return
      // Inside a text box that is being typed in, the right button belongs to the text.
      if (e.target.closest('[contenteditable=true]')) return
      // The way an object takes on a click has a right-click list of its own (Straighten, Turn along path).
      if (e.target.closest('.motion-paths')) return
      const id = e.target.closest<HTMLElement>('.comp.editable')?.dataset['id'] ?? null
      if (id && !rightLive.current.selectedIds.includes(id)) setSelectedIds([id])
      // On an imported slide the objects are in a shadow root: its editing layer selects the one pressed.
      const onHtml = e.target.closest('.html-host') !== null && e.composedPath().some((n) => n instanceof Element && n.hasAttribute('data-ss-id'))
      const p = { x: e.clientX, y: e.clientY, onObject: id !== null || onHtml, wheel: false }
      rightPress.current = p
      // Holding still opens the wheel too: a drag is hard to discover. A plain click is over long before.
      if (p.onObject && rightLive.current.canWheel) {
        holdTimers.current = [
          window.setTimeout(() => rightPress.current === p && setHoldRing({ x: p.x, y: p.y }), WHEEL_HOLD_RING_MS),
          window.setTimeout(() => rightPress.current === p && !p.wheel && rightLive.current.canWheel && open(p, true), WHEEL_HOLD_MS)
        ]
      }
    }
    const move = (e: PointerEvent): void => {
      const p = rightPress.current
      if (!p || p.wheel || !p.onObject || !rightLive.current.canWheel || Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 8) return
      open(p, false)
    }
    const up = (e: PointerEvent): void => {
      const p = rightPress.current
      if (e.button !== 2 || !p) return
      rightPress.current = null
      stopHold()
      // The wheel handles its own release.
      if (!p.wheel) setMenu({ x: e.clientX, y: e.clientY, kind: p.onObject ? 'object' : 'canvas' })
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      stopHold()
    }
  }, [])

  return { rightPress, holdTimers, rightLive }
}

export type RightCtx = MenusCtx & ReturnType<typeof useRightPress>
