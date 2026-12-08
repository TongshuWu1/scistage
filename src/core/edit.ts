import { allIds, Component as ComponentSchema, type ClipUse, type Component, type Deck, type GroupComponent, type LatexComponent, type Layout, type Slide, type TextComponent, type Trigger } from './schema'
import { groupChildren, makeGroup, refitGroup } from './arrange'
import { boundsOf, moveBy, setBounds } from './geometry'
import { applyLayout, layoutComponents, type SlideLayout } from './layouts'
import { themeRef } from './theme'
import { groupPath } from './groups'

export { groupPath }

/** Pure editing helpers: each returns a new deck and never mutates the input. */

function usedIds(deck: Deck): Set<string> {
  return new Set(deck.slides.flatMap((s) => [s.id, ...allIds(s.components)]))
}

/** Returns a function that hands out ids not used in the deck (and not handed out before). */
export function idMaker(deck: Deck): (prefix: string) => string {
  const used = usedIds(deck)
  return (prefix) => {
    let n = 1
    while (used.has(`${prefix}-${n}`)) n++
    const id = `${prefix}-${n}`
    used.add(id)
    return id
  }
}

export function newId(prefix: string, deck: Deck): string {
  return idMaker(deck)(prefix)
}

function mapSlide(deck: Deck, slideId: string, fn: (s: Slide) => Slide): Deck {
  return { ...deck, slides: deck.slides.map((s) => (s.id === slideId ? fn(s) : s)) }
}

const PREFIX: Record<Component['type'], string> = { text: 'text', latex: 'eq', image: 'image', video: 'video', shape: 'shape', line: 'line', group: 'group', html: 'html', vector: 'vector', table: 'table', canvas: 'canvas' }
export const prefixOf = (c: { type: Component['type'] }): string => PREFIX[c.type]

/** Move a position diagonally until it is not exactly on top of an existing object. */
function cascade(existing: Component[], x: number, y: number): { x: number; y: number } {
  while (existing.some((c) => boundsOf(c).x === x && boundsOf(c).y === y)) {
    x += 40
    y += 40
  }
  return { x, y }
}

export function updateComponent(deck: Deck, slideId: string, comp: Component): Deck {
  return mapSlide(deck, slideId, (s) => ({
    ...s,
    components: s.components.map((c) => (c.id === comp.id ? comp : c))
  }))
}

export function setLayout(deck: Deck, slideId: string, compId: string, layout: Layout): Deck {
  return mapSlide(deck, slideId, (s) => ({
    ...s,
    components: s.components.map((c) => (c.id === compId ? setBounds(c, layout) : c))
  }))
}

/** A new text box or equation as Insert makes it, without an id yet. */
export function starterObject(type: 'text' | 'latex'): Omit<TextComponent, 'id'> | Omit<LatexComponent, 'id'> {
  return type === 'latex'
    ? { type: 'latex', layout: { x: 460, y: 440, w: 1000, h: 200 }, rotation: 0, locked: false, hidden: false, props: { latex: 'E = mc^2', fontSize: 72, color: themeRef('text') } }
    : {
        type: 'text',
        layout: { x: 460, y: 480, w: 1000, h: 120 },
        rotation: 0,
        locked: false,
        hidden: false,
        props: { content: [], fontSize: 40, bold: false, italic: false, font: 'sans', color: themeRef('text'), align: 'left', valign: 'top', autofit: 'none', padding: { t: 0, r: 0, b: 0, l: 0 }, shadow: null, reveal: 'all' }
      }
}

export function addComponent(deck: Deck, slideId: string, type: 'text' | 'latex'): { deck: Deck; id: string } {
  const id = newId(type === 'latex' ? 'eq' : 'text', deck)
  const existing = deck.slides.find((s) => s.id === slideId)?.components ?? []
  const start = starterObject(type)
  const comp = { ...start, id, layout: { ...start.layout, ...cascade(existing, start.layout.x, start.layout.y) } } as Component
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, comp] })), id }
}

/** Add an image or video that is already in the asset store. Other properties get the format's defaults. */
export function addMedia(deck: Deck, slideId: string, kind: 'image' | 'video', src: string, layout: Layout): { deck: Deck; id: string } {
  const id = newId(kind, deck)
  const existing = deck.slides.find((s) => s.id === slideId)?.components ?? []
  const comp = ComponentSchema.parse({ id, type: kind, layout: { ...layout, ...cascade(existing, layout.x, layout.y) }, props: { src } })
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, comp] })), id }
}

/** Insert a copy of a component (used by duplicate and paste). */
export function pasteComponent(deck: Deck, slideId: string, source: Component): { deck: Deck; id: string } {
  const existing = deck.slides.find((s) => s.id === slideId)?.components ?? []
  const b = boundsOf(source)
  const pos = cascade(existing, b.x, b.y)
  const copy = reId(moveBy(source, pos.x - b.x, pos.y - b.y), idMaker(deck))
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, copy] })), id: copy.id }
}

/** A copy with fresh ids, including everything inside groups. */
export function reId(c: Component, make: (prefix: string) => string): Component {
  const id = make(prefixOf(c))
  return c.type === 'group' ? { ...c, id, children: c.children.map((k) => reId(k, make)) } : { ...c, id }
}

// ---- working on several objects at once ---------------------------------------
// "Scope" is the list the user is working in: the slide's objects, or the children of
// the group they double-clicked into. Coordinates are relative to that list's owner.

/** The objects in scope: the slide's, or those of a group on it (at any depth) when groupId is given. */
export function scopeItems(slide: Slide, groupId: string | null): Component[] {
  if (groupId === null) return slide.components
  const path = groupPath(slide, groupId)
  return path.length > 0 ? path[path.length - 1]!.children : []
}

/**
 * Replace the objects in scope. An edited group is refitted around its children, and removed if it is left empty;
 * the groups around it are refitted in turn (and removed if that leaves them empty).
 */
export function setScopeItems(deck: Deck, slideId: string, groupId: string | null, items: Component[]): Deck {
  return mapSlide(deck, slideId, (s) => {
    if (groupId === null) return { ...s, components: items }
    const ids = groupPath(s, groupId).map((g) => g.id)
    if (ids.length === 0) return s
    const inside = (list: Component[], depth: number): Component[] =>
      list.flatMap((c) => {
        if (c.id !== ids[depth] || c.type !== 'group') return [c]
        const children = depth === ids.length - 1 ? items : inside(c.children, depth + 1)
        return children.length === 0 ? [] : [refitGroup({ ...c, children })]
      })
    return { ...s, components: inside(s.components, 0) }
  })
}

/** Swap in changed versions of objects, matched by id. */
export function replaceItems(items: Component[], changed: Component[]): Component[] {
  const byId = new Map(changed.map((c) => [c.id, c]))
  return items.map((c) => byId.get(c.id) ?? c)
}

export function removeItems(items: Component[], ids: string[]): Component[] {
  return items.filter((c) => !ids.includes(c.id))
}

/** Move objects to a place in the stacking order: `index` counts from the back among the objects that stay, 0 = right at the back. */
export function moveItemsTo(items: Component[], ids: string[], index: number): Component[] {
  const picked = items.filter((c) => ids.includes(c.id))
  const rest = items.filter((c) => !ids.includes(c.id))
  const at = Math.max(0, Math.min(rest.length, Math.round(index)))
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)]
}

/** Change stacking order. Later in the list = drawn on top. The selected objects keep their order among themselves. */
export function reorderItems(items: Component[], ids: string[], to: 'front' | 'back' | 'forward' | 'backward'): Component[] {
  const picked = items.filter((c) => ids.includes(c.id))
  const rest = items.filter((c) => !ids.includes(c.id))
  if (to === 'front') return [...rest, ...picked]
  if (to === 'back') return [...picked, ...rest]
  const out = [...items]
  if (to === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) {
      if (ids.includes(out[i]!.id) && !ids.includes(out[i + 1]!.id)) [out[i], out[i + 1]] = [out[i + 1]!, out[i]!]
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (ids.includes(out[i]!.id) && !ids.includes(out[i - 1]!.id)) [out[i], out[i - 1]] = [out[i - 1]!, out[i]!]
    }
  }
  return out
}

/** Add copies of objects (paste, duplicate): new ids everywhere, all shifted together so they do not hide the originals. */
export function pasteItems(deck: Deck, items: Component[], sources: Component[]): { items: Component[]; ids: string[] } {
  const make = idMaker(deck)
  let offset = 0
  const taken = (d: number): boolean => sources.some((src) => items.some((c) => boundsOf(c).x === boundsOf(src).x + d && boundsOf(c).y === boundsOf(src).y + d))
  while (taken(offset)) offset += 40
  const copies = sources.map((c) => reId(moveBy(c, offset, offset), make))
  return { items: [...items, ...copies], ids: copies.map((c) => c.id) }
}

/** Group the given objects. The group takes the place of the topmost one. Needs at least two. */
export function groupItems(deck: Deck, items: Component[], ids: string[]): { items: Component[]; id: string | null } {
  const picked = items.filter((c) => ids.includes(c.id))
  if (picked.length < 2) return { items, id: null }
  const group = makeGroup(newId('group', deck), picked)
  const top = picked.at(-1)!.id
  return { items: items.flatMap((c) => (c.id === top ? [group] : ids.includes(c.id) ? [] : [c])), id: group.id }
}

/** Replace each selected group by its children, in place. */
export function ungroupItems(items: Component[], ids: string[]): { items: Component[]; ids: string[] } {
  const freed: string[] = []
  const out = items.flatMap((c) => {
    if (!ids.includes(c.id) || c.type !== 'group') return [c]
    const kids = groupChildren(c as GroupComponent)
    freed.push(...kids.map((k) => k.id))
    return kids
  })
  return { items: out, ids: freed }
}

export function removeComponent(deck: Deck, slideId: string, compId: string): Deck {
  return mapSlide(deck, slideId, (s) => ({ ...s, components: s.components.filter((c) => c.id !== compId) }))
}

/** Later components are drawn on top, so order in the array is the stacking order. */
export function reorderComponent(deck: Deck, slideId: string, compId: string, to: 'front' | 'back'): Deck {
  return mapSlide(deck, slideId, (s) => {
    const comp = s.components.find((c) => c.id === compId)
    if (!comp) return s
    const rest = s.components.filter((c) => c.id !== compId)
    return { ...s, components: to === 'front' ? [...rest, comp] : [comp, ...rest] }
  })
}

export function addSlide(deck: Deck, afterIndex: number, layout: SlideLayout = 'content'): { deck: Deck; index: number } {
  const make = idMaker(deck)
  // A title slide carries no footer, as in PowerPoint.
  const slide: Slide = { id: make('slide'), background: { kind: 'theme' }, notes: '', layout, showFooter: layout !== 'title', components: layoutComponents(layout, make, deck.canvas), beats: [] }
  const slides = [...deck.slides]
  slides.splice(afterIndex + 1, 0, slide)
  return { deck: { ...deck, slides }, index: afterIndex + 1 }
}

/** Change the layout of one slide (see applyLayout). */
export function setSlideLayout(deck: Deck, index: number, layout: SlideLayout): Deck {
  const make = idMaker(deck)
  return { ...deck, slides: deck.slides.map((s, i) => (i === index ? applyLayout(s, layout, make, deck.canvas) : s)) }
}

export function duplicateSlide(deck: Deck, index: number): { deck: Deck; index: number } {
  const source = deck.slides[index]
  if (!source) return { deck, index }
  const make = idMaker(deck)
  const { section: _section, ...rest } = source
  // Everything inside groups gets a new id too: an id may be used only once in a presentation.
  const components = source.components.map((c) => reId(c, make))
  // Old id -> new id, inside groups too (a trigger of an imported slide may name a nested object).
  const oldIds = allIds(source.components)
  const newIds = allIds(components)
  const renamed = new Map(oldIds.map((id, i) => [id, newIds[i]!]))
  const to = (id: string): string => renamed.get(id) ?? id
  const items = (list: ClipUse[]): ClipUse[] => list.map((i) => ({ ...i, target: to(i.target) }))
  const copy: Slide = {
    // The copy comes right after its source, in the same section: it does not start a second one.
    ...rest,
    id: make('slide'),
    components,
    // The clicks and triggers come along and animate the copies. Their own ids need to be different only within a slide.
    beats: source.beats.map((b) => ({ ...b, items: items(b.items) })),
    ...(source.triggers ? { triggers: source.triggers.map((t) => ({ ...t, ...('click' in t.on ? { on: { click: to(t.on.click) } } : {}), items: items(t.items) }) as Trigger) } : {}),
    // Animation modules fill their slots with the copies (their items are then written again for them).
    ...(source.uses ? { uses: source.uses.map((u) => ({ ...u, slots: Object.fromEntries(Object.entries(u.slots).map(([k, list]) => [k, list.map(to)])) })) } : {})
  }
  const slides = [...deck.slides]
  slides.splice(index + 1, 0, copy)
  return { deck: { ...deck, slides }, index: index + 1 }
}

export function moveSlide(deck: Deck, from: number, to: number): { deck: Deck; index: number } {
  if (from === to || from < 0 || to < 0 || from >= deck.slides.length || to >= deck.slides.length) return { deck, index: from }
  const slides = [...deck.slides]
  const [s] = slides.splice(from, 1)
  slides.splice(to, 0, s!)
  return { deck: { ...deck, slides }, index: to }
}

export function removeSlide(deck: Deck, index: number): Deck {
  if (deck.slides.length <= 1) return deck
  const gone = deck.slides[index]
  const after = deck.slides[index + 1]
  // Deleting the first slide of a section keeps the section: the slide after it starts it now.
  const handOver = gone?.section !== undefined && after !== undefined && after.section === undefined
  return { ...deck, slides: deck.slides.flatMap((s, i) => (i === index ? [] : handOver && i === index + 1 ? [{ ...s, section: gone.section }] : [s])) }
}

/**
 * Point every use of one media file at another: pictures, videos, video posters, and slide and theme backgrounds.
 * Used by Relink… on a missing file. `count` is how many places changed.
 */
export function replaceAsset(deck: Deck, from: string, to: string): { deck: Deck; count: number } {
  let count = 0
  const swap = (src: string): string => (src === from ? (count++, to) : src)
  const walk = (c: Component): Component => {
    if (c.type === 'image') return c.props.src === from ? { ...c, props: { ...c.props, src: swap(c.props.src) } } : c
    if (c.type === 'html') return c.props.poster === from ? { ...c, props: { ...c.props, poster: swap(c.props.poster) } } : c
    if (c.type === 'canvas') return c.props.poster === from ? { ...c, props: { ...c.props, poster: swap(c.props.poster) } } : c
    if (c.type === 'video') {
      if (c.props.src !== from && c.props.poster !== from) return c
      return { ...c, props: { ...c.props, src: swap(c.props.src), ...(c.props.poster !== undefined ? { poster: swap(c.props.poster) } : {}) } }
    }
    if (c.type === 'group') return { ...c, children: c.children.map(walk) }
    return c
  }
  const bg = <B extends { kind: string; src?: string }>(b: B): B => (b.kind === 'image' && b.src === from ? { ...b, src: swap(b.src) } : b)
  const next: Deck = {
    ...deck,
    theme: { ...deck.theme, background: bg(deck.theme.background) },
    slides: deck.slides.map((s) => ({ ...s, background: bg(s.background), components: s.components.map(walk) }))
  }
  return { deck: count > 0 ? next : deck, count }
}

/** The slides that use any of these media files (as a picture, video, poster or background), in order. */
export function slidesUsing(deck: Deck, srcs: string[]): number[] {
  const wanted = new Set(srcs)
  const uses = (c: Component): boolean =>
    c.type === 'image' ? wanted.has(c.props.src) : c.type === 'video' ? wanted.has(c.props.src) || (c.props.poster !== undefined && wanted.has(c.props.poster)) : c.type === 'html' || c.type === 'canvas' ? c.props.poster !== undefined && wanted.has(c.props.poster) : c.type === 'group' ? c.children.some(uses) : false
  const bgUses = (b: { kind: string; src?: string }): boolean => b.kind === 'image' && b.src !== undefined && wanted.has(b.src)
  return deck.slides.flatMap((s, i) => (bgUses(s.background) || s.components.some(uses) || (bgUses(deck.theme.background) && s.background.kind === 'theme') ? [i] : []))
}
