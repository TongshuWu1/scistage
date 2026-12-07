import { z } from 'zod'
import { align, distribute, type AlignMode } from './arrange'
import { addSlide, starterObject, duplicateSlide, groupItems, groupPath, idMaker, setSlideLayout, moveItemsTo, moveSlide, prefixOf, reId, removeItems, removeSlide, reorderItems, replaceAsset, replaceItems, scopeItems, setScopeItems, ungroupItems } from './edit'
import { boundsOf, moveBy } from './geometry'
import { getPath, pathProblem, setPath } from './paths'
import { allIds, Component, Deck, SLIDE_LAYOUTS, type Slide } from './schema'
import { ControlsPatch, FooterPatch, mergeControls } from './controls'
import { AssetRef, Background, Theme, themeRef } from './theme'
import { htmlCommands, isHtmlCommandError } from './htmlCommands'

/**
 * Deck commands: every change to a presentation, as a named, checked, pure function.
 *
 * Menus, shortcuts and the Properties panel change the deck only through these, and so will
 * anything else later (an AI assistant, a script). A command never looks at "the current selection":
 * it is told which slide and which objects, so that the same call means the same thing for everyone.
 *
 * `runCommand` checks the parameters, runs the command, and checks that the result is still a
 * valid presentation. If anything is wrong, nothing changes and the answer says why in plain words.
 */

/** A mistake in what was asked, with a message a person can act on. */
class CommandError extends Error {}
const fail = (message: string): never => {
  throw new CommandError(message)
}

interface CommandDef<P extends z.ZodType, R> {
  /** What the change is called in the undo history. */
  title: string
  params: P
  run(deck: Deck, params: z.output<P>): { deck: Deck; result: R }
}
const define = <P extends z.ZodType, R>(def: CommandDef<P, R>): CommandDef<P, R> => def

// ---- shared pieces ------------------------------------------------------------

const id = z.string().min(1)
const slideId = id.describe('The id of a slide.')
const groupId = id.optional().describe('Work inside this group on the slide instead of on the slide itself; it may be a group inside another group. Positions are then relative to that group.')
const ids = z.array(id).min(1).describe('The ids of the objects to change.')
const LAYOUT_HELP = 'title = Title slide (title, subtitle); content = Title and content (title, body); two = Two columns (title, body, body2); section = Section header (title, subtitle); titleOnly = Title only; blank = no boxes.'

function slideOf(deck: Deck, slideId: string): Slide {
  return deck.slides.find((s) => s.id === slideId) ?? fail(`There is no slide with the id "${slideId}".`)
}

/** The list a command works in: the slide's objects, or a group's children. */
function scopeOf(deck: Deck, slideId: string, groupId: string | undefined): { slide: Slide; items: Component[]; origin: { x: number; y: number } } {
  const slide = slideOf(deck, slideId)
  if (groupId === undefined) return { slide, items: slide.components, origin: { x: 0, y: 0 } }
  // The group may sit inside other groups: positions are relative to the innermost one.
  const path = groupPath(slide, groupId)
  if (path.length === 0) return fail(`There is no group with the id "${groupId}" on slide "${slideId}".`)
  const origin = path.reduce((o, g) => ({ x: o.x + g.layout.x, y: o.y + g.layout.y }), { x: 0, y: 0 })
  return { slide, items: path[path.length - 1]!.children, origin }
}

/** The objects with these ids, in the order they are stacked. Every id must be there. */
function pick(items: Component[], wanted: string[]): Component[] {
  const missing = wanted.filter((w) => !items.some((c) => c.id === w))
  if (missing.length > 0) fail(`No object with the id ${missing.map((m) => `"${m}"`).join(', ')} here.`)
  return items.filter((c) => wanted.includes(c.id))
}

const inScope = (deck: Deck, p: { slideId: string; groupId?: string | undefined }, items: Component[]): Deck => setScopeItems(deck, p.slideId, p.groupId ?? null, items)

/** Check one object against the format. The message names the object and the first thing wrong with it. */
function checked(raw: unknown, what: string): Component {
  const r = Component.safeParse(raw)
  if (r.success) return r.data
  const issue = r.error.issues[0]
  return fail(`${what} does not fit the format: ${issue ? `${issue.path.join('.') || '(object)'}: ${issue.message}` : 'unknown problem'}`)
}

const TYPES = ['text', 'latex', 'image', 'video', 'shape', 'line', 'group', 'html', 'vector', 'table', 'canvas'] as const
/** An object as it is written in the file. Its id may be left out: new objects always get new ids. */
const newObject = z.looseObject({ type: z.enum(TYPES) }).describe('An object as in the presentation file: type, layout, props. Ids are assigned by SciStage. Whatever is left out of layout and props gets what Insert gives a new object (text, equations and shapes even get a box); only the content itself is needed, such as a picture\'s src or a line\'s points.')
const wholeObject = z.looseObject({ id, type: z.enum(TYPES) }).describe('A whole object as in the presentation file, with the id of the object it replaces.')

/** Give an object from outside (and everything in its groups) placeholder ids, so that it can be checked before real ids are made. */
function withPlaceholderIds(raw: unknown, n: { next: number }): unknown {
  if (typeof raw !== 'object' || raw === null) return raw
  const o = raw as Record<string, unknown>
  const children = Array.isArray(o.children) ? { children: o.children.map((k) => withPlaceholderIds(k, n)) } : {}
  return { ...o, id: `new-${n.next++}`, ...children }
}

/**
 * What Insert gives a new object of each kind, for whatever an object from outside leaves out (spec M2, 2.1).
 * The content itself (a picture's file, an equation, a line's points…) is never made up: leaving it out is still an error.
 */
const CONTENT_KEYS = new Set(['latex', 'src', 'points', 'code', 'svg', 'rows'])
function insertDefaults(type: unknown): { layout?: { x: number; y: number; w: number; h: number }; props: Record<string, unknown> } | null {
  if (type === 'text' || type === 'latex') {
    const s = starterObject(type)
    return { layout: s.layout, props: s.props as Record<string, unknown> }
  }
  if (type === 'shape') return { layout: { x: 760, y: 440, w: 400, h: 200 }, props: { shape: 'roundRect', fill: themeRef('accent1'), color: themeRef('onAccent'), stroke: { color: themeRef('text'), width: 0 } } }
  if (type === 'line') return { props: { endCap: 'none', stroke: { color: themeRef('text') } } }
  return null
}

/** Fill in what a new object from outside leaves out, the way Insert makes it: missing props, missing fields in props, a missing box. */
function withDefaults(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw
  const o = raw as Record<string, unknown>
  const children = Array.isArray(o.children) ? { children: o.children.map(withDefaults) } : {}
  if (o.type === 'group') return { ...o, ...children }
  const given = typeof o.props === 'object' && o.props !== null && !Array.isArray(o.props) ? (o.props as Record<string, unknown>) : o.props === undefined ? {} : o.props
  const d = insertDefaults(o.type)
  if (!d || typeof given !== 'object' || given === null) return { ...o, props: given }
  const base = Object.fromEntries(Object.entries(d.props).filter(([k]) => !CONTENT_KEYS.has(k)))
  return { ...o, ...(o.layout === undefined && d.layout ? { layout: d.layout } : {}), props: { ...base, ...(given as Record<string, unknown>) } }
}

// ---- the commands ---------------------------------------------------------------

export const commands = {
  'slides.add': define({
    title: 'Add slide',
    params: z.object({
      afterSlideId: id.optional().describe('The new slide goes after this one. Left out: at the end.'),
      layout: z.enum(SLIDE_LAYOUTS).default('content').describe(LAYOUT_HELP)
    }),
    run(deck, p) {
      const after = p.afterSlideId === undefined ? deck.slides.length - 1 : deck.slides.findIndex((s) => s.id === p.afterSlideId)
      if (after < 0) fail(`There is no slide with the id "${p.afterSlideId}".`)
      const r = addSlide(deck, after, p.layout)
      return { deck: r.deck, result: { slideId: r.deck.slides[r.index]!.id, index: r.index } }
    }
  }),

  'slides.setLayout': define({
    title: 'Change layout',
    params: z.object({
      slideId,
      layout: z.enum(SLIDE_LAYOUTS).describe(
        LAYOUT_HELP +
          ' ' +
          'Changes where the slide\'s title and text boxes go. Text boxes that came from a layout have a "role" (title, subtitle, body, body2): they move to their place in the new layout and keep their text and look. Missing ones are added empty. Boxes whose role the new layout lacks are removed only when empty. Objects without a role are never touched, and no text is ever deleted.'
      )
    }),
    run(deck, p) {
      const index = deck.slides.indexOf(slideOf(deck, p.slideId))
      return { deck: setSlideLayout(deck, index, p.layout), result: { index } }
    }
  }),

  'slides.delete': define({
    title: 'Delete slide',
    params: z.object({ slideId }),
    run(deck, p) {
      const index = deck.slides.indexOf(slideOf(deck, p.slideId))
      if (deck.slides.length <= 1) fail('A presentation needs at least one slide, so the last one cannot be deleted.')
      return { deck: removeSlide(deck, index), result: { index: Math.max(0, index - 1) } }
    }
  }),

  'slides.move': define({
    title: 'Move slide',
    params: z.object({ slideId, toIndex: z.number().int().min(0).describe('The new position, counted from 0.') }),
    run(deck, p) {
      const from = deck.slides.indexOf(slideOf(deck, p.slideId))
      if (p.toIndex >= deck.slides.length) fail(`There are only ${deck.slides.length} slides, so position ${p.toIndex} does not exist.`)
      const r = moveSlide(deck, from, p.toIndex)
      return { deck: r.deck, result: { index: r.index } }
    }
  }),

  'slides.duplicate': define({
    title: 'Duplicate slide',
    params: z.object({ slideId }),
    run(deck, p) {
      const r = duplicateSlide(deck, deck.slides.indexOf(slideOf(deck, p.slideId)))
      return { deck: r.deck, result: { slideId: r.deck.slides[r.index]!.id, index: r.index } }
    }
  }),

  'slides.set': define({
    title: 'Change slide',
    params: z.object({
      slideId,
      background: Background.optional(),
      notes: z.string().optional(),
      section: z.string().max(80).nullable().optional().describe('Start a section with this name at this slide. null or an empty name: the slide starts no section.'),
      showFooter: z.boolean().optional().describe("Draw the deck's footer on this slide."),
      backgroundOnAllSlides: z.boolean().default(false).describe('Give every slide this background (the one given, or else the one this slide has). Notes are never copied.')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      let next: Slide = { ...slide, ...(p.background !== undefined ? { background: p.background } : {}), ...(p.notes !== undefined ? { notes: p.notes } : {}), ...(p.showFooter !== undefined ? { showFooter: p.showFooter } : {}) }
      if (p.section !== undefined) {
        const { section: _old, ...rest } = next
        const name = p.section?.trim() ?? ''
        next = name === '' ? rest : { ...rest, section: name }
      }
      if (p.backgroundOnAllSlides) {
        const background = p.background ?? slide.background
        return { deck: { ...deck, slides: deck.slides.map((s) => (s === slide ? { ...next, background } : { ...s, background })) }, result: null }
      }
      return { deck: { ...deck, slides: deck.slides.map((s) => (s === slide ? next : s)) }, result: null }
    }
  }),

  'objects.add': define({
    title: 'Add objects',
    params: z.object({
      slideId,
      groupId,
      objects: z.array(newObject).min(1),
      avoidOverlap: z.boolean().default(true).describe('Shift the new objects together, diagonally, until none sits exactly on an object that is already there.')
    }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      const n = { next: 1 }
      let fresh = p.objects.map((o, i) => checked(withPlaceholderIds(withDefaults(o), n), `Object ${i + 1}`))
      if (p.avoidOverlap) {
        let d = 0
        const taken = (d: number): boolean => fresh.some((f) => items.some((c) => boundsOf(c).x === boundsOf(f).x + d && boundsOf(c).y === boundsOf(f).y + d))
        while (taken(d)) d += 40
        fresh = fresh.map((c) => moveBy(c, d, d))
      }
      const make = idMaker(deck)
      fresh = fresh.map((c) => reId(c, make))
      return { deck: inScope(deck, p, [...items, ...fresh]), result: { ids: fresh.map((c) => c.id) } }
    }
  }),

  'objects.update': define({
    title: 'Change objects',
    params: z.object({
      slideId,
      groupId,
      ids,
      patch: z
        .array(z.object({ path: z
            .string()
            .describe(
              'Such as "layout.x", "props.fill" or "props.stroke.width". Beside layout and props an object has: "rotation" (degrees, clockwise, around the centre of its box; the box itself stays upright; lines have none and are turned by moving an end), "locked" (the person locked this object to protect it: ask before moving, resizing or deleting it) and "hidden" (not drawn while editing only; it still shows in the slide show and in every export). "props.shadow" is null or { color, opacity 0-1, blur 0-200, x, y -200 to 200 } in slide pixels, on text, shapes, pictures, video and lines; set one part with "props.shadow.blur" and so on once there is a shadow. "props.padding.t|r|b|l" is the room between the box and its text, on text boxes and shapes.'
            ), value: z.unknown() }))
        .min(1)
        .describe('Properties to set, on every object listed.')
    }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      for (const { path } of p.patch) {
        const problem = pathProblem(path)
        if (problem) fail(problem)
      }
      const changed = pick(items, p.ids).map((c) => {
        let next = c
        for (const { path, value } of p.patch) next = setPath(next, path, value) ?? fail(`"${c.id}" (${c.type}) has no property "${path}", or ${JSON.stringify(value)} is not a value it can have.`)
        const ok = checked(next, `"${c.id}" with these changes`)
        // The format drops what it does not know, so a property that did not arrive was not a real one.
        for (const { path, value } of p.patch) {
          if (value !== undefined && getPath(ok, path) === undefined) fail(`"${c.id}" (${c.type}) has no property "${path}".`)
        }
        return ok
      })
      return { deck: inScope(deck, p, replaceItems(items, changed)), result: null }
    }
  }),

  'objects.replace': define({
    title: 'Change objects',
    params: z.object({ slideId, groupId, objects: z.array(wholeObject).min(1) }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      const changed = p.objects.map((o) => checked(o, `"${o.id}"`))
      const before = pick(items, changed.map((c) => c.id))
      for (const c of changed) {
        const old = before.find((b) => b.id === c.id)!
        if (old.type !== c.type) fail(`"${c.id}" is a ${old.type} and cannot become a ${c.type}.`)
      }
      return { deck: inScope(deck, p, replaceItems(items, changed)), result: null }
    }
  }),

  'objects.move': define({
    title: 'Move objects',
    params: z.object({ slideId, groupId, ids, dx: z.number(), dy: z.number() }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      return { deck: inScope(deck, p, replaceItems(items, pick(items, p.ids).map((c) => moveBy(c, p.dx, p.dy)))), result: null }
    }
  }),

  'objects.delete': define({
    title: 'Delete objects',
    params: z.object({ slideId, groupId, ids }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      pick(items, p.ids)
      return { deck: inScope(deck, p, removeItems(items, p.ids)), result: null }
    }
  }),

  'objects.reorder': define({
    title: 'Change stacking order',
    params: z
      .object({
        slideId,
        groupId,
        ids,
        to: z.enum(['front', 'back', 'forward', 'backward']).optional().describe('One step, or all the way.'),
        toIndex: z.number().int().min(0).optional().describe('Instead of "to": the place among the other objects, counted from the back. 0 = right at the back.')
      })
      .refine((p) => (p.to === undefined) !== (p.toIndex === undefined), 'Give either "to" or "toIndex".'),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      pick(items, p.ids)
      return { deck: inScope(deck, p, p.toIndex !== undefined ? moveItemsTo(items, p.ids, p.toIndex) : reorderItems(items, p.ids, p.to!)), result: null }
    }
  }),

  'objects.align': define({
    title: 'Align objects',
    params: z.object({ slideId, groupId, ids, mode: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']).describe('One object is aligned to the slide, several to each other.') }),
    run(deck, p) {
      const { items, origin } = scopeOf(deck, p.slideId, p.groupId)
      // In slide coordinates, so that a single object inside a group is aligned to the slide, not to the group.
      const onSlide = pick(items, p.ids).map((c) => moveBy(c, origin.x, origin.y))
      const moved = align(onSlide, p.mode satisfies AlignMode, deck.canvas).map((c) => moveBy(c, -origin.x, -origin.y))
      return { deck: inScope(deck, p, replaceItems(items, moved)), result: null }
    }
  }),

  'objects.distribute': define({
    title: 'Distribute objects',
    params: z.object({ slideId, groupId, ids: z.array(id).min(3).describe('At least three objects.'), axis: z.enum(['horizontal', 'vertical']) }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      return { deck: inScope(deck, p, replaceItems(items, distribute(pick(items, p.ids), p.axis))), result: null }
    }
  }),

  'objects.group': define({
    title: 'Group',
    params: z.object({ slideId, ids: z.array(id).min(2).describe('At least two objects on the slide.') }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      pick(slide.components, p.ids)
      const r = groupItems(deck, slide.components, p.ids)
      if (r.id === null) fail('Grouping needs at least two different objects.')
      return { deck: inScope(deck, p, r.items), result: { id: r.id! } }
    }
  }),

  'objects.ungroup': define({
    title: 'Ungroup',
    params: z.object({ slideId, ids }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      if (!pick(slide.components, p.ids).some((c) => c.type === 'group')) fail('None of these objects is a group.')
      const r = ungroupItems(slide.components, p.ids)
      return { deck: inScope(deck, p, r.items), result: { ids: r.ids } }
    }
  }),

  'deck.setTheme': define({
    title: 'Change theme',
    params: z.object({ theme: Theme.unwrap() }),
    run(deck, p) {
      return { deck: { ...deck, theme: p.theme }, result: null }
    }
  }),

  'deck.set': define({
    title: 'Change presentation settings',
    params: z.object({
      title: z.string().min(1).optional(),
      footer: FooterPatch.optional().describe('Any of text, number (show slide numbers) and color, merged into the footer.'),
      controls: ControlsPatch.optional().describe('Any part of the slide show controls, merged into what is there.')
    }),
    run(deck, p) {
      return {
        deck: {
          ...deck,
          ...(p.title !== undefined ? { title: p.title } : {}),
          ...(p.footer !== undefined ? { footer: { ...deck.footer, ...Object.fromEntries(Object.entries(p.footer).filter(([, v]) => v !== undefined)) } } : {}),
          ...(p.controls !== undefined ? { controls: mergeControls(deck.controls, p.controls) } : {})
        },
        result: null
      }
    }
  }),

  'assets.relink': define({
    title: 'Relink media',
    params: z.object({
      from: AssetRef.describe('The media file as the presentation names it now, such as "assets/1a2b3c4d-robot.png".'),
      to: AssetRef.describe('The file to use instead. It must already be in assets/.')
    }),
    run(deck, p) {
      const r = replaceAsset(deck, p.from, p.to)
      if (r.count === 0) fail(`Nothing in this presentation uses "${p.from}".`)
      return { deck: r.deck, result: { count: r.count } }
    }
  }),
  // Spec I section 5: objects of imported HTML decks and the deck stylesheet.
  ...htmlCommands
}

export type CommandId = keyof typeof commands
export type ParamsOf<K extends CommandId> = z.input<(typeof commands)[K]['params']>
export type ResultOf<K extends CommandId> = ReturnType<(typeof commands)[K]['run']>['result']
export type CommandOutcome<R> = { ok: true; deck: Deck; result: R; title: string } | { ok: false; error: string }

export const COMMAND_IDS = Object.keys(commands) as CommandId[]
export const isCommandId = (id: string): id is CommandId => Object.hasOwn(commands, id)

/** Is the deck still a presentation SciStage can save and open again? Returns what is wrong, or null. */
function deckProblem(deck: Deck): string | null {
  const r = Deck.safeParse(deck)
  if (!r.success) {
    const issue = r.error.issues[0]
    return issue ? `${issue.path.join('.') || '(presentation)'}: ${issue.message}` : 'unknown problem'
  }
  const seen = new Set<string>()
  for (const s of deck.slides) {
    for (const key of [s.id, ...allIds(s.components)]) {
      if (seen.has(key)) return `the id "${key}" would be used twice`
      seen.add(key)
    }
  }
  return null
}

/**
 * Run a command on a deck. Nothing is changed in place: the answer carries the new deck, or the
 * reason nothing was done. `id` and `params` may come from anywhere, so both are checked.
 */
export function runCommand<K extends CommandId>(deck: Deck, id: K, params: ParamsOf<K>): CommandOutcome<ResultOf<K>>
export function runCommand(deck: Deck, id: string, params: unknown): CommandOutcome<unknown>
export function runCommand(deck: Deck, id: string, params: unknown): CommandOutcome<unknown> {
  if (!isCommandId(id)) return { ok: false, error: `There is no command called "${id}".` }
  const def = commands[id] as CommandDef<z.ZodType, unknown>
  const parsed = def.params.safeParse(params)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: `${id}: ${issue ? `${issue.path.join('.') || 'parameters'}: ${issue.message}` : 'the parameters are not right'}` }
  }
  try {
    const out = def.run(deck, parsed.data)
    const problem = deckProblem(out.deck)
    if (problem) return { ok: false, error: `${id} would break the presentation (${problem}), so nothing was changed.` }
    return { ok: true, deck: out.deck, result: out.result, title: def.title }
  } catch (e) {
    if (e instanceof CommandError || isHtmlCommandError(e)) return { ok: false, error: e.message }
    return { ok: false, error: `${id} failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** Every command with its title and the JSON Schema of its parameters, for documentation and tools. */
export function describeCommands(): { id: CommandId; title: string; params: unknown }[] {
  return COMMAND_IDS.map((id) => ({ id, title: commands[id].title, params: z.toJSONSchema(commands[id].params, { io: 'input' }) }))
}
