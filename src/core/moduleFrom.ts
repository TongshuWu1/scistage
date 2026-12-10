import { clipKind } from './clips'
import { clipLabel, findObject } from './motion'
import { moduleDef, type ModuleLib } from './modules'
import { objectName } from './names'
import type { ClipUse, Deck, ModuleDef, ModulePart, ModuleUse, Slide } from './schema'
import { triggersOf } from './triggers'

// Spec A4c PR 3: New module "From the selected animations". The selected animations of one click or one trigger
// become a module of the presentation's own, and a use of it takes their place. The use expands to the same
// animations (same clip, start, length, curve, knobs and values), so the slide looks and plays as before.

/** A module has room for this many objects: one slot each (the format's limit on slots). */
export const MAX_OBJECTS = 8

/** "New module", "New module 2", …: a name no module of the presentation has. */
export function newModuleName(deck: Pick<Deck, 'moduleDefs'>): string {
  const taken = new Set((deck.moduleDefs ?? []).map((m) => m.name))
  if (!taken.has('New module')) return 'New module'
  for (let n = 2; ; n++) if (!taken.has(`New module ${n}`)) return `New module ${n}`
}

export type FromItems =
  | { error: string }
  | { def: Pick<ModuleDef, 'category' | 'description' | 'slots' | 'knobs' | 'start' | 'parts'>; slots: Record<string, string[]>; at: ModuleUse['at']; items: ClipUse[] }

type Holder = { kind: 'beat'; id: string; n: number; items: ClipUse[] } | { kind: 'open'; id: string; loop: boolean | number; items: ClipUse[] } | { kind: 'click'; id: string; on: string; mode: 'toggle' | 'replay'; items: ClipUse[] }

const CATEGORY = { enter: 'enter', exit: 'exit', emphasis: 'attention', change: 'change' } as const

/** The module and the use that would replace these animations, or why they cannot. */
export function moduleFromItems(deck: Deck, slide: Slide, itemIds: string[]): FromItems {
  if (itemIds.length === 0) return { error: 'Pick at least one animation.' }
  const holders: Holder[] = [
    ...slide.beats.map((b, i): Holder => ({ kind: 'beat', id: b.id, n: i + 1, items: b.items })),
    ...triggersOf(slide).map((t): Holder => ('loop' in t ? { kind: 'open', id: t.id, loop: t.loop, items: t.items } : { kind: 'click', id: t.id, on: t.on.click, mode: t.mode, items: t.items }))
  ]
  const nameOf = (id: string): string => {
    const c = findObject(slide.components, id)
    return c ? objectName(c) : 'An object that is gone'
  }
  const words = (i: ClipUse): string => `${nameOf(i.target)}'s ${clipLabel(i, deck)}`
  const when = (h: Holder): string => (h.kind === 'beat' ? `on click ${h.n}` : h.kind === 'open' ? 'when the slide opens' : `when ${nameOf(h.on)} is clicked`)
  const found: { item: ClipUse; holder: Holder }[] = []
  for (const id of itemIds) {
    const holder = holders.find((h) => h.items.some((i) => i.id === id))
    if (!holder) return { error: `This slide has no animation with the id "${id}".` }
    found.push({ item: holder.items.find((i) => i.id === id)!, holder })
  }
  const first = found[0]!.holder
  const odd = found.find((f) => f.holder !== first)
  if (odd) return { error: `${words(odd.item)} is ${when(odd.holder)}, the others are ${when(first)}. Pick animations from one ${first.kind === 'beat' && odd.holder.kind === 'beat' ? 'click' : 'click or trigger'}.` }
  for (const { item } of found) {
    if (item.use !== undefined) {
      const use = (slide.uses ?? []).find((u) => u.id === item.use)
      const def = use ? moduleDef(use.module, deck as ModuleLib) : undefined
      return { error: `${words(item)} is part of ${def ? `the module ${def.name}` : 'a module'}. Pick animations that are not in a module.` }
    }
    if (item.path) return { error: `${words(item)} moves along a curved path. A module can't hold a curved path yet. Leave that animation out.` }
  }
  // In the order the click or trigger lists them, whatever order they were picked in.
  const picked = new Set(itemIds)
  const items = first.items.filter((i) => picked.has(i.id))
  // One slot per object; the clicked object first, with no effects of its own when none of the picked animations is on it.
  const objects = [...new Set([...(first.kind === 'click' ? [first.on] : []), ...items.map((i) => i.target)])]
  if (objects.length > MAX_OBJECTS) return { error: `A module has room for ${MAX_OBJECTS} objects. These animations use ${objects.length}.` }
  const labels = new Map<string, number>()
  const slotOf = new Map<string, string>()
  const slots: ModuleDef['slots'] = objects.map((o, i) => {
    const base = nameOf(o).slice(0, 56)
    const n = (labels.get(base) ?? 0) + 1
    labels.set(base, n)
    const name = first.kind === 'click' && i === 0 ? 'clicked' : `slot-${i + 1}`
    slotOf.set(o, name)
    return { name, label: n === 1 ? base : `${base} ${n}`, many: false, optional: false }
  })
  const parts: ModulePart[] = items.map((i) => ({
    slot: slotOf.get(i.target)!,
    clip: i.clip,
    at: i.at,
    ...(i.ms !== undefined ? { ms: i.ms } : {}),
    ...(i.ease !== undefined ? { ease: i.ease } : {}),
    ...(i.params ? { params: { ...i.params } } : {}),
    ...(i.set ? { set: { ...i.set } } : {})
  }))
  const kinds = [...new Set(items.map((i) => clipKind(i.clip)).filter((k) => k !== null))]
  const category = first.kind === 'click' ? 'interaction' : CATEGORY[kinds[0] ?? 'emphasis']
  const start: ModuleDef['start'] = first.kind === 'beat' ? { kind: 'step' } : first.kind === 'open' ? { kind: 'open', loop: first.loop } : { kind: 'clicked', slot: 'clicked', mode: first.mode }
  return {
    def: { category, description: '', slots, knobs: [], start, parts },
    slots: Object.fromEntries(objects.map((o) => [slotOf.get(o)!, [o]])),
    at: first.kind === 'beat' ? { beat: first.id } : { trigger: first.id },
    items
  }
}
