import { clipDef } from '@core/clips'
import { appearsOn, findObject } from '@core/motion'
import { moduleDef, usesOf } from '@core/modules'
import type { Deck, Slide } from '@core/schema'
import type { AppCtx } from '../app/useApp'
import { applyParams, emptySlots, newDraft, type Block, type DropDraft } from './draft'

/** Where a gallery card was put: on an object of the slide (or the selection), and/or on a click chip. */
export interface PutAt {
  object: string | null
  click: number | 'new' | null
}

/** The data a gallery card carries while it is dragged. */
export const BLOCK_MIME = 'application/x-scistage-block'

/**
 * A card of the Animations tab was clicked or dropped (spec A4b). An effect goes straight on the object (one undo
 * step, as the Animation tab would put it). A module opens the drop card: nothing is written until Apply.
 */
export function putBlock(c: AppCtx, block: Pick<Block, 'kind' | 'id'>, at: PutAt): void {
  const { deck, realSlide: slide, editStep, execute, setStatus } = c
  if (block.kind === 'module') {
    const d = newDraft(deck, slide, block.id, { object: at.object, click: typeof at.click === 'number' ? at.click : null, editStep })
    if (!d) return
    if (at.click === 'new' && d.click !== null) d.click = 'new'
    if (c.selectedIds.length > 0 && at.object === null && d.slots && Object.keys(d.slots).length === 0) {
      // Dropped on a click chip with objects selected: they fill the first slot.
      const first = moduleDef(block.id, deck)?.slots[0]
      if (first) d.slots = { [first.name]: first.many ? [...c.selectedIds] : [c.selectedIds[0]!] }
    }
    c.setDrop({ ...d, anchor: at.object ?? c.selectedIds[0] ?? null })
    return
  }
  const ids = at.object ? [at.object] : c.selectedIds
  if (ids.length === 0) {
    setStatus({ kind: 'info', text: 'Select an object first, or drag the animation onto one.' })
    return
  }
  const def = clipDef(block.id, deck)
  if (!def) return
  const key = `gallery:${Date.now()}`
  const label = `Add ${def.name}`
  const click = (id: string): number | 'new' => {
    if (at.click !== null) return at.click
    if (editStep > 0) return editStep
    // An entrance with nothing chosen: on the click the object already comes in on, else a new click.
    if (def.kind === 'enter' && appearsOn(slide, id) > 0) return appearsOn(slide, id)
    return 'new'
  }
  for (const id of ids) {
    const mine = slide.beats.flatMap((b) => b.items).find((i) => i.target === id && i.use === undefined && clipDef(i.clip, deck)?.kind === def.kind)
    // One entrance and one exit per object: a second one changes the effect of the first.
    const r = mine && (def.kind === 'enter' || def.kind === 'exit') && at.click === null
      ? execute('motion.update', { slideId: slide.id, itemId: mine.id, patch: { clip: def.id, params: null, ms: null, ease: null } }, { key, label })
      : execute('motion.add', { slideId: slide.id, click: click(id), item: { target: id, clip: def.id } }, { key, label })
    if (!r.ok) return
  }
  const name = ids.length === 1 ? (findObject(slide.components, ids[0]!)?.name ?? 'the object') : `${ids.length} objects`
  setStatus({ kind: 'info', text: `${def.name} on ${name}.` })
}

/** Apply of the drop card: the refusal in words (null when it went in), and the click the module now plays on. */
export function applyDraft(c: AppCtx, d: DropDraft): { error: string | null; click?: number } {
  const def = moduleDef(d.module, c.deck)
  if (!def) return { error: 'This module is gone.' }
  const missing = emptySlots(def, d)
  if (missing.length > 0) return { error: `Pick ${missing.join(' and ')} first.` }
  if (!d.editing) {
    const r = c.execute('modules.apply', applyParams(d), { label: `Add ${def.name}` })
    return r.ok ? { error: null, ...(r.result.click !== undefined ? { click: r.result.click } : {}) } : { error: r.error }
  }
  const key = `module:${d.editing}:${Date.now()}`
  const r = c.execute('modules.setSlots', { slideId: d.slideId, use: d.editing, slots: d.slots, except: d.except }, { key, label: `Change ${def.name}` })
  if (!r.ok) return { error: r.error }
  const k = c.execute('modules.setKnobs', { slideId: d.slideId, use: d.editing, knobs: d.knobs }, { key, label: `Change ${def.name}` })
  return k.ok ? { error: null, ...(typeof d.click === 'number' ? { click: d.click } : {}) } : { error: k.error }
}

/** The objects of a slide by name, for the card's lists. */
export function nameOf(slide: Slide, id: string): string {
  return findObject(slide.components, id)?.name ?? id
}

/** The use chips of a click: modules that play on it, in the order they were put there. */
export function usesOnClick(slide: Slide, n: number, deck: Pick<Deck, 'moduleDefs'>): { id: string; name: string; module: string }[] {
  const beat = slide.beats[n - 1]
  if (!beat) return []
  return usesOf(slide)
    .filter((u) => 'beat' in u.at && u.at.beat === beat.id)
    .map((u) => ({ id: u.id, module: u.module, name: moduleDef(u.module, deck)?.name ?? u.module }))
}
