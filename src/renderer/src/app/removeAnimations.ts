import { moduleItemRefusal } from '@core/rules'
import type { AppCtx } from './useApp'

/**
 * Delete or Backspace on timeline blocks (design, Dec 10): the selected animations go, as one undo step, and never
 * the object. An animation a module makes is not removed by hand: the status line says which module sets it.
 * `trigger`: the trigger the drawer shows, or null for the click's animations.
 */
export function removeAnimations(c: Pick<AppCtx, 'deck' | 'execute' | 'setStatus'>, slideId: string, trigger: string | null, itemIds: string[]): void {
  if (itemIds.length === 0) return
  const refused = moduleItemRefusal(c.deck, slideId, itemIds)
  if (refused) return c.setStatus({ kind: 'error', text: refused })
  const label = itemIds.length === 1 ? 'Remove animation' : 'Remove animations'
  const key = `remove-animations:${Date.now()}`
  let n = 0
  for (const itemId of itemIds) {
    const r = trigger ? c.execute('triggers.removeItem', { slideId, trigger, itemId }, { key, label }) : c.execute('motion.remove', { slideId, itemId }, { key, label })
    if (!r.ok) break
    n++
  }
  if (n > 0) c.setStatus({ kind: 'info', text: `Removed ${n === 1 ? 'the animation' : `${n} animations`}. Ctrl+Z brings ${n === 1 ? 'it' : 'them'} back.` })
}
