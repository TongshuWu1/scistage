import { z } from 'zod'
import { rewriteUnits, selectorReachesFrame, setRule, setVar } from './css'
import { DEFAULT_TAG, findInTree, isCssProperty, isKeptAttr, mapInTree, patchStyle, tidyIdentity, type HtmlIdentity } from './html'
import { resolveColor, type Theme } from './theme'
import { boxWeight } from './richtext'
import type { Component, Deck, Slide } from './schema'

/**
 * The commands of spec I section 5: editing objects of an imported HTML deck by their HTML identity, and the
 * deck's stylesheet. Kept here and merged into the command table in commands.ts, so undo, the AI connection
 * and the activity log treat them like every other command. Objects are found at any depth by id: imported
 * slides are trees of flow groups.
 */

class HtmlCommandError extends Error {}
export const isHtmlCommandError = (e: unknown): e is HtmlCommandError => e instanceof HtmlCommandError
const fail = (message: string): never => {
  throw new HtmlCommandError(message)
}

const id = z.string().min(1)
const slideId = id.describe('The id of a slide.')
const ids = z.array(id).min(1).describe('The ids of the objects to change. They may be anywhere on the slide, also deep inside flow groups.')
const cssValue = z.string().nullable()

function slideOf(deck: Deck, sid: string): Slide {
  return deck.slides.find((s) => s.id === sid) ?? fail(`There is no slide with the id "${sid}".`)
}

/** Change objects anywhere on a slide. Every id must be there. */
function changeObjects(deck: Deck, sid: string, wanted: string[], fn: (c: Component) => Component): Deck {
  const slide = slideOf(deck, sid)
  let components = slide.components
  for (const w of wanted) {
    if (!findInTree(components, w)) fail(`No object with the id "${w}" on slide "${sid}".`)
    components = mapInTree(components, w, (c) => [fn(c)])
  }
  return { ...deck, slides: deck.slides.map((s) => (s === slide ? { ...s, components } : s)) }
}

/** The identity of an object of an imported deck; objects SciStage made have none, and these commands do not apply to them. */
const identityOf = (c: Component): HtmlIdentity => c.html ?? fail(`"${c.id}" is not part of an imported HTML deck (it has no HTML identity), so it has no HTML style. Use objects.update for it.`)

const withIdentity = (c: Component, h: HtmlIdentity): Component => ({ ...c, html: tidyIdentity(h) }) as Component

const px = (n: number): string => `${Math.round(n * 10) / 10}px`

/** Where a free placement lives in the style. Putting an object into a flow removes it. */
const PLACEMENT = { position: null, left: null, top: null, margin: null } as const

/**
 * An object as it goes into a flow layout. One of the deck's own keeps its identity without a free
 * placement. One of SciStage's own gets an identity: a plain element of its kind, its box's width (and
 * height, except text, which grows with its words), and the look of its text as overrides, so it looks as
 * it did. Shapes and lines are drawn by SciStage above the slide and cannot go into a flow.
 */
function intoFlow(c: Component, theme: Theme): Component {
  if (c.html) return c.html.style?.['position'] === 'absolute' ? withIdentity(c, { ...c.html, style: patchStyle(c.html.style, PLACEMENT) }) : c
  if (c.type === 'shape' || c.type === 'line') return fail('Shapes and lines are drawn by SciStage on top of the slide, so they cannot go into a flow layout.')
  // Text fills the width the layout gives it and grows with its words; anything else keeps its box.
  const style: Record<string, string> = c.type === 'text' ? {} : { width: px(c.layout.w), height: px(c.layout.h), 'box-sizing': 'border-box' }
  if (c.type === 'text') {
    const t = c.props
    Object.assign(style, { 'font-size': px(t.fontSize), color: resolveColor(t.color, theme), 'text-align': t.align })
    if (boxWeight(t) !== 400) style['font-weight'] = String(boxWeight(t))
    if (t.italic) style['font-style'] = 'italic'
  }
  return { ...c, html: { tag: DEFAULT_TAG[c.type] ?? 'div', style } } as Component
}

function checkStyleKeys(set: Record<string, string | null>): void {
  for (const k of Object.keys(set)) if (!isCssProperty(k)) fail(`"${k}" is not a CSS property name. Use names such as "font-size" or "--accent".`)
}

/**
 * Values come in the deck author's units (2rem, 50vh) and are stored the way the import stored the rest of
 * the deck (spec I 3.3 rule 2), so they mean the same thing inside the editor. Values already rewritten pass
 * unchanged.
 */
function forward(set: Record<string, string | null>): Record<string, string | null> {
  return Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v === null ? null : rewriteUnits(v)]))
}

export const htmlCommands = {
  'html.setStyle': {
    title: 'Change style',
    params: z.object({
      slideId,
      ids,
      set: z.record(z.string(), cssValue).describe('CSS properties to set on the objects as overrides, such as { "font-size": "48px" }, in the units a deck author writes (px, rem, vh, vw). null removes the override, so the class style shows again.')
    }),
    run(deck: Deck, p: { slideId: string; ids: string[]; set: Record<string, string | null> }) {
      checkStyleKeys(p.set)
      return { deck: changeObjects(deck, p.slideId, p.ids, (c) => withIdentity(c, { ...identityOf(c), style: patchStyle(identityOf(c).style, forward(p.set)) })), result: null }
    }
  },

  'html.setClasses': {
    title: 'Change classes',
    params: z.object({
      slideId,
      ids,
      add: z.array(z.string().regex(/^[^\s"'<>]+$/)).optional().describe('Classes to add (at the end).'),
      remove: z.array(z.string()).optional().describe('Classes to take away.')
    }),
    run(deck: Deck, p: { slideId: string; ids: string[]; add?: string[] | undefined; remove?: string[] | undefined }) {
      return {
        deck: changeObjects(deck, p.slideId, p.ids, (c) => {
          const h = identityOf(c)
          const kept = (h.classes ?? []).filter((k) => !(p.remove ?? []).includes(k))
          const classes = [...kept, ...(p.add ?? []).filter((k) => !kept.includes(k))]
          return withIdentity(c, { ...h, classes })
        }),
        result: null
      }
    }
  },

  'html.setAttrs': {
    title: 'Change attributes',
    params: z.object({
      slideId,
      ids,
      set: z.record(z.string(), z.string().nullable()).describe('Attributes to set (null removes one). Only data-*, aria-* and plain ones such as title, alt or role; never on… handlers or style.')
    }),
    run(deck: Deck, p: { slideId: string; ids: string[]; set: Record<string, string | null> }) {
      for (const k of Object.keys(p.set)) if (!isKeptAttr(k)) fail(`The attribute "${k}" cannot be set: only data-*, aria-* and plain attributes such as title, alt or role. Event handlers (on…) never, and style has html.setStyle.`)
      return {
        deck: changeObjects(deck, p.slideId, p.ids, (c) => {
          const h = identityOf(c)
          const attrs: Record<string, string> = { ...(h.attrs ?? {}) }
          for (const [k, v] of Object.entries(p.set)) {
            if (v === null) delete attrs[k]
            else attrs[k] = v
          }
          return withIdentity(c, { ...h, attrs })
        }),
        result: null
      }
    }
  },

  'css.setRule': {
    title: 'Change class style',
    params: z.object({
      selector: z.string().min(1).describe('The selector of the rule, as in the deck stylesheet, such as ".title" or "li.done". The last top-level rule with exactly this selector is changed; if there is none, one is added at the end.'),
      set: z.record(z.string(), cssValue).describe('Properties to set; null removes one from the rule.')
    }),
    run(deck: Deck, p: { selector: string; set: Record<string, string | null> }) {
      const styles = deck.styles ?? fail('This presentation has no deck stylesheet (it was not imported from HTML).')
      checkStyleKeys(p.set)
      if (/[{};]/.test(p.selector)) fail('A selector cannot contain { } or ;.')
      const frames = (deck.frames ?? []).flatMap((f) => f.chain)
      if (selectorReachesFrame(p.selector, frames)) fail(`"${p.selector}" would style the frame around the slides (the page, its body and the elements around the slides), which carries no content. Choose a selector for the slide's own elements.`)
      return { deck: { ...deck, styles: { ...styles, css: setRule(styles.css, p.selector, forward(p.set)) } }, result: null }
    }
  },

  'css.setVar': {
    title: 'Change colour variable',
    params: z.object({
      name: z.string().regex(/^--[A-Za-z0-9_-]+$/).describe('The variable, such as "--accent".'),
      value: z.string().nullable().describe('Its new value; null removes it from the stylesheet.')
    }),
    run(deck: Deck, p: { name: string; value: string | null }) {
      if (p.value !== null && /[;{}]/.test(p.value.replace(/"[^"]*"|'[^']*'/g, ''))) fail('A value cannot contain ; { or }.')
      // A variable that is a theme colour changes there: the theme is written after the stylesheet and wins.
      const extra = deck.theme.extra ?? []
      const entry = extra.find((e) => e.cssVar === p.name)
      if (entry) {
        if (p.value === null) fail(`${p.name} is the theme colour "${entry.label}" and cannot be removed, only changed.`)
        return { deck: { ...deck, theme: { ...deck.theme, extra: extra.map((e) => (e === entry ? { ...e, value: p.value! } : e)) } }, result: null }
      }
      const styles = deck.styles ?? fail('This presentation has no deck stylesheet (it was not imported from HTML).')
      return { deck: { ...deck, styles: { ...styles, css: setVar(styles.css, p.name, p.value === null ? null : rewriteUnits(p.value)) } }, result: null }
    }
  },

  'objects.moveInFlow': {
    title: 'Move in layout',
    params: z.object({
      slideId,
      id: id.describe('The object to move.'),
      parent: id.nullable().describe('The flow group to put it in, or null for the slide itself (when the slide is a flow slide).'),
      index: z.number().int().min(0).describe('Its place among the objects there, counted from 0 (the first in reading order), as they are after it was taken out.')
    }).describe('Also puts a free object into the flow: one placed freely loses its left/top, and one of SciStage\'s own (a text box, picture or equation, not a shape or line) gets an element of its kind with its width and text look.'),
    run(deck: Deck, p: { slideId: string; id: string; parent: string | null; index: number }) {
      const slide = slideOf(deck, p.slideId)
      const found = findInTree(slide.components, p.id) ?? fail(`No object with the id "${p.id}" on slide "${p.slideId}".`)
      if (p.parent === p.id || (p.parent !== null && findInTree([found.node], p.parent))) fail('An object cannot be moved into itself.')
      if (p.parent !== null) {
        const target = findInTree(slide.components, p.parent)?.node ?? fail(`No group with the id "${p.parent}" on slide "${p.slideId}".`)
        if (target.type !== 'group' || target.props?.arrange !== 'flow') fail(`"${p.parent}" is not a flow group.`)
      } else if (slide.root?.arrange !== 'flow') fail('This slide is not a flow slide, so objects on it are placed by position, not by order.')
      // Take it out (a group left empty goes too), then put it in at its place.
      const prune = (list: Component[]): Component[] => list.flatMap((c): Component[] => (c.type === 'group' ? (c.children.length === 0 ? [] : [{ ...c, children: prune(c.children) }]) : [c]))
      const node = intoFlow(found.node, deck.theme)
      let components = prune(mapInTree(slide.components, p.id, () => []))
      const insert = (list: Component[]): Component[] => {
        const at = Math.min(p.index, list.length)
        return [...list.slice(0, at), node, ...list.slice(at)]
      }
      if (p.parent === null) components = insert(components)
      else {
        if (!findInTree(components, p.parent)) fail('The group it was to go into would be empty without it.')
        components = mapInTree(components, p.parent, (g) => [{ ...g, children: insert((g as Extract<Component, { type: 'group' }>).children) } as Component])
      }
      return { deck: { ...deck, slides: deck.slides.map((s) => (s === slide ? { ...s, components } : s)) }, result: null }
    }
  },

  'objects.setArrange': {
    title: 'Place freely',
    params: z.object({
      slideId,
      id: id.describe('An object inside a flow group or on a flow slide.'),
      arrange: z.enum(['free', 'flow']).describe('free: take it out of the flow at the place it shows now (position: absolute with left and top); flow: put it back.'),
      at: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).optional().describe('For free: where it is to show, relative to the element its left/top count from (its nearest positioned ancestor: the slide, or a group that is positioned), in slide pixels, the size counting border and padding. Left out: its stored layout.')
    }),
    run(deck: Deck, p: { slideId: string; id: string; arrange: 'free' | 'flow'; at?: { x: number; y: number; w: number; h: number } | undefined }) {
      return {
        deck: changeObjects(deck, p.slideId, [p.id], (c) => {
          const h = identityOf(c)
          if (c.type === 'line') return fail('A line has no place in a flow.')
          if (p.arrange === 'flow') return withIdentity(c, { ...h, style: patchStyle(h.style, { ...PLACEMENT, width: null, height: null, 'box-sizing': null }) })
          const box = p.at ?? c.layout
          const placed = withIdentity(c, { ...h, style: patchStyle(h.style, { position: 'absolute', left: px(box.x), top: px(box.y), width: px(box.w), height: px(box.h), margin: '0', 'box-sizing': 'border-box', translate: null }) })
          return { ...placed, layout: { ...box } } as Component
        }),
        result: null
      }
    }
  },

  'html.setCode': {
    title: 'Change code',
    params: z.object({
      slideId,
      id: id.describe('An html block or a vector graphic.'),
      html: z.string().optional().describe('The new inner HTML of an html block.'),
      svg: z.string().optional().describe('The new <svg>…</svg> of a vector graphic.')
    }),
    run(deck: Deck, p: { slideId: string; id: string; html?: string | undefined; svg?: string | undefined }) {
      return {
        deck: changeObjects(deck, p.slideId, [p.id], (c) => {
          if (c.type === 'html') return p.html !== undefined ? { ...c, props: { ...c.props, code: p.html } } : fail('Give "html" for an html block.')
          if (c.type === 'vector') {
            if (p.svg === undefined) return fail('Give "svg" for a vector graphic.')
            if (!/^\s*<svg[\s>]/i.test(p.svg) || !/<\/svg>\s*$/i.test(p.svg)) return fail('"svg" must be one whole <svg>…</svg> element.')
            return { ...c, props: { ...c.props, svg: p.svg } }
          }
          return fail(`"${c.id}" is a ${c.type}, not an html block or a vector graphic.`)
        }),
        result: null
      }
    }
  }
}
