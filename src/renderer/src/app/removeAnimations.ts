import { madeBy } from '@core/modules'
import { moduleItemRefusal, staysWords } from '@core/rules'
import type { AppCtx } from './useApp'

/**
 * Delete or Backspace on timeline blocks (design, Dec 10): the selected animations go, as one undo step, and never
 * the object. An animation a module makes is not removed by hand: the status line says which module sets it.
 * `trigger`: the trigger the drawer shows, or null for the click's animations.
 */
export function removeAnimations(c: Pick<AppCtx, 'deck' | 'execute' | 'setStatus'>, slideId: string, trigger: string | null, itemIds: string[]): void {
  if (itemIds.length === 0) return
  const slide = c.deck.slides.find((s) => s.id === slideId)
  if (!slide) return
  // A mixed selection: the hand animations go, a module's stay and the status line says which module sets them.
  const all = [...slide.beats.flatMap((b) => b.items), ...(slide.triggers ?? []).flatMap((t) => t.items)]
  const held = itemIds.flatMap((id) => { const i = all.find((x) => x.id === id); const m = i ? madeBy(slide, i, c.deck) : null; return m ? [{ id, name: m.name }] : [] })
  const free = itemIds.filter((id) => !held.some((h) => h.id === id))
  if (free.length === 0) {
    const refused = moduleItemRefusal(c.deck, slideId, itemIds)
    if (refused) c.setStatus({ kind: 'error', text: refused })
    return
  }
  const label = free.length === 1 ? 'Remove animation' : 'Remove animations'
  const key = `remove-animations:${Date.now()}`
  let n = 0
  for (const itemId of free) {
    const r = trigger ? c.execute('triggers.removeItem', { slideId, trigger, itemId }, { key, label }) : c.execute('motion.remove', { slideId, itemId }, { key, label })
    if (!r.ok) break
    n++
  }
  if (n === 0) return
  if (held.length > 0) c.setStatus({ kind: 'info', text: staysWords('Removed', n, held.map((h) => h.name)) })
  else c.setStatus({ kind: 'info', text: `Removed ${n === 1 ? 'the animation' : `${n} animations`}. Ctrl+Z brings ${n === 1 ? 'it' : 'them'} back.` })
}
