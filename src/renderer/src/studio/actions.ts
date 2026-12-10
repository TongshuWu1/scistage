import { clipDef } from '@core/clips'
import { appearsOn, findObject } from '@core/motion'
import { moduleDef, usesOf } from '@core/modules'
import type { Deck, Slide } from '@core/schema'
import type { AppCtx } from '../app/useApp'
import { applyParams, emptySlots, newDraft, preview, type Block, type DropDraft } from './draft'
import { objectName } from '../components/ObjectsList'
import { kindOf } from '../properties/Properties'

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
  const before = slide.beats.length
  const clicks: number[] = []
  let swapped = 0
  for (const id of ids) {
    const mine = slide.beats.flatMap((b) => b.items).find((i) => i.target === id && i.use === undefined && clipDef(i.clip, deck)?.kind === def.kind)
    // One entrance and one exit per object: a second one changes the effect of the first.
    if (mine && (def.kind === 'enter' || def.kind === 'exit') && at.click === null) {
      const r = execute('motion.update', { slideId: slide.id, itemId: mine.id, patch: { clip: def.id, params: null, ms: null, ease: null } }, { key, label })
      if (!r.ok) return
      clicks.push(slide.beats.findIndex((b) => b.items.some((i) => i.id === mine.id)) + 1)
      swapped++
    } else {
      const r = execute('motion.add', { slideId: slide.id, click: click(id), item: { target: id, clip: def.id } }, { key, label })
      if (!r.ok) return
      clicks.push(r.result.click)
    }
  }
  // Audit F2: every add says what went where, and the Animate tab shows it, ready to be changed.
  const name = ids.length === 1 ? nameOf(slide, ids[0]!) : `${ids.length} objects`
  // A swap of an object's entrance or exit is not an add: say what it does now (design, after PR 120).
  const one = ids.length === 1
  const now = def.kind === 'enter' ? (one ? 'comes in' : 'come in') : one ? 'leaves' : 'leave'
  const text = swapped === ids.length ? `${name} now ${now} with ${def.name} ${clicksWords(clicks, before)}.` : `${def.name} added to ${name} ${clicksWords(clicks, before)}.`
  setStatus({ kind: 'info', text })
  showAnimateTab(c)
}

/** "on click 2", "on a new click 3", "on clicks 2 and 3": where adds went (clicks above `before` are new). */
function clicksWords(clicks: number[], before: number): string {
  const set = [...new Set(clicks)].sort((a, b) => a - b)
  if (set.length === 1) return `on ${set[0]! > before ? 'a new click' : 'click'} ${set[0]}`
  return `on clicks ${set.slice(0, -1).join(', ')} and ${set.at(-1)}`
}

/** The Properties panel opens on the Animate tab (for the selected object, or the click). */
function showAnimateTab(c: AppCtx): void {
  c.setDockOpen(true)
  c.setDockTab('properties')
  c.setShowPage((p) => ({ tab: 'animation', token: p.token + 1 }))
}

/** Apply of the drop card: the refusal in words (null when it went in), and the click the module now plays on. */
export function applyDraft(c: AppCtx, d: DropDraft): { error: string | null; click?: number } {
  const def = moduleDef(d.module, c.deck)
  if (!def) return { error: 'This module is gone.' }
  const missing = emptySlots(def, d)
  if (missing.length > 0) return { error: `Pick ${missing.join(' and ')} first.` }
  if (!d.editing) {
    // Audit F3: a Focus that would dim nothing is refused, not added as a click that does nothing.
    if (def.id === 'focus') {
      const p = preview(c.deck, d)
      if (p.use && p.dims.length === 0) return { error: `Nothing else on this slide to dim, so a Focus would do nothing here.` }
    }
    const slide = c.deck.slides.find((s) => s.id === d.slideId)
    const before = slide?.beats.length ?? 0
    const r = c.execute('modules.apply', applyParams(d), { label: `Add ${def.name}` })
    if (!r.ok) return { error: r.error }
    // Audit F2: say what went where, and show it on the Animate tab of its object.
    const n = r.result.click
    const first = def.slots[0] ? d.slots[def.slots[0].name]?.[0] : undefined
    const where = n !== undefined
      ? `on ${n > before ? 'a new click' : 'click'} ${n}`
      : def.start.kind === 'clicked'
        ? `to play when ${slide && d.slots[def.start.slot]?.[0] ? nameOf(slide, d.slots[def.start.slot]![0]!) : 'its object'} is clicked`
        : 'to play when the slide opens'
    c.setStatus({ kind: 'info', text: `${def.name} added ${where}.` })
    if (first) c.setSelectedIds([first])
    showAnimateTab(c)
    return { error: null, ...(n !== undefined ? { click: n } : {}) }
  }
  const key = `module:${d.editing}:${Date.now()}`
  const r = c.execute('modules.setSlots', { slideId: d.slideId, use: d.editing, slots: d.slots, except: d.except }, { key, label: `Change ${def.name}` })
  if (!r.ok) return { error: r.error }
  const k = c.execute('modules.setKnobs', { slideId: d.slideId, use: d.editing, knobs: d.knobs }, { key, label: `Change ${def.name}` })
  return k.ok ? { error: null, ...(typeof d.click === 'number' ? { click: d.click } : {}) } : { error: k.error }
}

/** An object of a slide in words, as the Objects list names it (audit F1), for the card and the notes. */
export function nameOf(slide: Slide, id: string): string {
  const c = findObject(slide.components, id)
  return c ? objectName(c, kindOf(c).label) : 'an object that is gone'
}

/** The use chips of a click: modules that play on it, in the order they were put there. */
export function usesOnClick(slide: Slide, n: number, deck: Pick<Deck, 'moduleDefs'>): { id: string; name: string; module: string }[] {
  const beat = slide.beats[n - 1]
  if (!beat) return []
  return usesOf(slide)
    .filter((u) => 'beat' in u.at && u.at.beat === beat.id)
    .map((u) => ({ id: u.id, module: u.module, name: moduleDef(u.module, deck)?.name ?? u.module }))
}

/**
 * New module "From the selected animations" (A4c PR 3): the picked animations of one click or trigger become a
 * module of the presentation's own and a use of it takes their place. The view stays on the slide; the Animate
 * tab shows the use (its "Edit in Studio" opens the module) with its first object selected.
 */
export function makeModule(c: AppCtx, slideId: string, itemIds: string[]): void {
  const r = c.execute('modules.fromItems', { slideId, itemIds }, { label: 'Make module from animations' })
  if (!r.ok) return
  const def = (r.deck.moduleDefs ?? []).find((m) => m.id === r.result.moduleId)
  const use = (r.deck.slides.find((s) => s.id === slideId)?.uses ?? []).find((u) => u.id === r.result.useId)
  c.setStatus({ kind: 'info', text: `Made the module ${def?.name ?? 'New module'} from ${itemIds.length} animation${itemIds.length === 1 ? '' : 's'}.` })
  const first = use ? Object.values(use.slots)[0]?.[0] : undefined
  if (first) c.setSelectedIds([first])
  showAnimateTab(c)
}
