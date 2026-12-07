import { authorCss } from './css'
import { contentHash, stripBetween } from './htmlOut'
import { HASH_META, canonicalAssets } from './playerDoc'
import { MADE_BY_CODE } from './htmlImport'
import type { Component, Deck, Slide } from './schema'

/**
 * Re-import of a page SciStage exported (spec I 9).
 *
 * - Unchanged (the page hash still matches): the embedded deck JSON is the deck, with no loss.
 * - Edited by a person or an AI: the page goes through the generic importer, with each element's data-ss-id as
 *   its object id. Then this merge keeps, for every object whose id survived, what the HTML cannot say:
 *   an object whose markup is still what SciStage wrote (its hash in ss-hashes) comes back as the exact old
 *   object; an edited one keeps its id, name and lock, and the slide keeps its clicks and triggers for every
 *   object still there. New elements are new objects; removed ones are gone, with their animations.
 */

export interface ExportedPage {
  /** The deck as SciStage wrote it (ss-deck). */
  deckJson: string
  /** Per data-ss-id, the hash of the element's markup as written (ss-hashes); null for pages exported before it. */
  hashes: Record<string, string> | null
  /** The deck stylesheet block (ss-deck-css) and the theme block (ss-theme) as they are in the page now. */
  deckCss: string | null
  themeCss: string | null
}

/** Text inside a script or style element, as SciStage wrote it (it escapes only a closing tag). */
const unRaw = (s: string): string => s.replace(/<\\\/(script|style)/gi, '</$1')

const block = (page: string, tag: 'script' | 'style', id: string): string | null => {
  const m = new RegExp(`<${tag}\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</${tag}>`).exec(page)
  return m ? unRaw(m[1]!) : null
}

/** The SciStage parts of an exported page, or null when the page is not one (no generator mark or no deck JSON). */
export function readExportedPage(page: string): ExportedPage | null {
  if (!/<meta name="generator" content="SciStage"/.test(page) || !new RegExp(`<meta name="${HASH_META}"`).test(page)) return null
  const deckJson = block(page, 'script', 'ss-deck')
  if (!deckJson) return null
  let hashes: Record<string, string> | null = null
  const h = block(page, 'script', 'ss-hashes')
  if (h) {
    try {
      const v = JSON.parse(h) as unknown
      if (v && typeof v === 'object' && !Array.isArray(v)) hashes = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
    } catch {
      hashes = null
    }
  }
  return { deckJson, hashes, deckCss: block(page, 'style', 'ss-deck-css'), themeCss: block(page, 'style', 'ss-theme') }
}

/** The hash an element's markup is compared by: the same on export (from the DOM) and here (from the page source). */
export const markupHash = (outerHtml: string): string => contentHash(stripBetween(canonicalAssets(outerHtml)))

/** CSS text compared without its indentation and blank lines. */
const flat = (css: string | null | undefined): string =>
  (css ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')

export interface RoundTripChanges {
  kept: number
  edited: string[]
  added: string[]
  removed: string[]
  /** Blocks made by the deck's code that the old deck already held (dropped: the code makes them again). */
  copies: number
  /** Ids of the objects that came back as the exact old object. */
  fromOld: Set<string>
  /** Other things in plain words: slides added or removed, the stylesheet, animations that went with their object. */
  notes: string[]
}

/** A short name for an object in the report: its name, else its first words, else its kind. */
export function labelOf(c: Component): string {
  if (c.name) return c.name
  let words = ''
  if (c.type === 'text') words = c.props.content.map((p) => p.runs.map((r) => ('text' in r ? r.text : '')).join('')).join(' ')
  else if (c.type === 'html') words = c.props.code.replace(/<[^>]*>/g, ' ')
  else if (c.type === 'group') words = c.children.map((k) => labelOf(k)).join(' ')
  words = words.replace(/\s+/g, ' ').trim()
  const kind = c.type === 'html' ? (c.html?.tag ?? 'element') : c.type === 'text' ? 'text' : c.type
  if (!words) return `the ${kind}`
  return `the ${kind} “${words.length > 28 ? words.slice(0, 27) + '…' : words}”`
}

const idsIn = (list: Component[], into = new Set<string>()): Set<string> => {
  for (const c of list) {
    into.add(c.id)
    if (c.type === 'group') idsIn(c.children, into)
  }
  return into
}

export interface SourceElements {
  /** Each data-ss-id element of the page as written, as HTML text. */
  elements: Record<string, string>
  /** Each slide root's classes as written in the page, by slide id. */
  roots?: Record<string, string[]>
}

/**
 * Merge the deck the generic importer made of an edited page (`fresh`, ids from data-ss-id) with the deck the page
 * was exported from (`old`).
 */
export function mergeRoundTrip(old: Deck, fresh: Deck, page: ExportedPage, src: SourceElements): { deck: Deck; changes: RoundTripChanges } {
  const changes: RoundTripChanges = { kept: 0, edited: [], added: [], removed: [], copies: 0, fromOld: new Set(), notes: [] }
  const oldById = new Map<string, { c: Component; slide: number }>()
  old.slides.forEach((s, i) => {
    const walk = (list: Component[]): void => {
      for (const c of list) {
        oldById.set(c.id, { c, slide: i })
        if (c.type === 'group') walk(c.children)
      }
    }
    walk(s.components)
  })
  const unchanged = (id: string): boolean | null => {
    const want = page.hashes?.[id]
    const html = src.elements[id]
    if (!page.hashes) return null
    return want !== undefined && html !== undefined && markupHash(html) === want
  }
  const countAll = (c: Component): number => 1 + (c.type === 'group' ? c.children.reduce((t, k) => t + countAll(k), 0) : 0)

  const slideNo = (fi: number): number => fi + 1
  // What the deck's code made is kept in the deck as html blocks, and the export writes them out too; the code then
  // makes them again. So a block made by code that the old deck already holds is that copy, not a new object.
  const sig = (c: Component): string | null => (c.type === 'html' ? JSON.stringify([c.html?.tag, c.html?.classes ?? [], (c.props as { code?: string }).code ?? '']) : null)
  const oldBlocks = new Set([...oldById.values()].map((v) => sig(v.c)).filter((x): x is string => x !== null))
  const mergeList = (list: Component[], fi: number): Component[] =>
    list.flatMap((c) => {
      const was = oldById.get(c.id)
      if (!was && c.type === 'html' && oldBlocks.has(sig(c)!)) {
        changes.copies++
        return []
      }
      if (!was) {
        changes.added.push(`Slide ${slideNo(fi)}: ${labelOf(c)}`)
        return c
      }
      const same = unchanged(c.id)
      if (same === true) {
        changes.kept += countAll(was.c)
        idsIn([was.c], changes.fromOld)
        return was.c
      }
      const o = was.c
      const settings = { ...(o.name ? { name: o.name } : {}), ...(o.locked ? { locked: o.locked } : {}), ...(o.hidden ? { hidden: o.hidden } : {}) }
      const merged = { ...c, ...settings } as Component
      if (merged.type === 'group') merged.children = mergeList(merged.children, fi)
      // An object counts as edited itself only when the change is not just inside its children.
      const childChanged = merged.type === 'group' && o.type === 'group' && (merged.children.some((k) => !oldById.has(k.id)) || o.children.some((k) => !merged.children.some((m) => m.id === k.id)))
      if (same === false && !(merged.type === 'group' && (childChanged || merged.children.some((k) => unchanged(k.id) === false)))) changes.edited.push(`Slide ${slideNo(fi)}: ${labelOf(merged)}`)
      else if (same === null) changes.kept += 1
      return merged
    })

  const oldSlides = new Map(old.slides.map((s) => [s.id, s]))
  const slides: Slide[] = fresh.slides.map((fs, fi) => {
    if (!oldSlides.has(fs.id) && fs.root) fs = { ...fs, root: { ...fs.root, html: withoutPlayerVars(fs.root.html) } }
    const os = oldSlides.get(fs.id)
    const components = mergeList(fs.components, fi)
    // What the deck's code made is written into the page marked, and taken away before the code runs again, so the
    // read never sees it: an old one still in the page as written comes back, where it was.
    if (os) {
      const have = idsIn(components)
      os.components.forEach((c, at) => {
        if (have.has(c.id) || c.html?.attrs?.[MADE_BY_CODE] === undefined || src.elements[c.id] === undefined) return
        components.splice(Math.min(at, components.length), 0, c)
        changes.kept += countAll(c)
        idsIn([c], changes.fromOld)
      })
    }
    if (!os) {
      changes.notes.push(`Slide ${fi + 1} is new.`)
      return { ...fs, components, frame: old.frames?.[0]?.id ?? fs.frame }
    }
    const here = idsIn(components)
    // Clicks and triggers of the old slide, for the objects still on it.
    const keepItems = <T extends { target: string }>(items: T[]): T[] => items.filter((it) => here.has(it.target))
    let lost = 0
    const beats = os.beats
      .map((b) => {
        const items = keepItems(b.items)
        lost += b.items.length - items.length
        return { ...b, items }
      })
      .filter((b) => b.items.length > 0)
    const triggers = os.triggers?.flatMap((t) => {
      if ('click' in t.on && !here.has(t.on.click)) {
        lost += t.items.length
        return []
      }
      const items = keepItems(t.items)
      lost += t.items.length - items.length
      return items.length > 0 ? [{ ...t, items }] : []
    })
    if (lost > 0) changes.notes.push(`Slide ${fi + 1}: ${lost} ${lost === 1 ? 'animation' : 'animations'} went with ${lost === 1 ? 'its object' : 'their objects'}.`)
    // The root as written still has the old classes: keep the old root (the read sees the classes the code set).
    const written = src.roots?.[fs.id]
    const sameClasses = !!written && !!os.root && [...written].sort().join(' ') === [...(os.root.html.classes ?? [])].sort().join(' ')
    const root = os.root && fs.root && !sameClasses ? { ...os.root, html: withoutPlayerVars(fs.root.html) } : os.root
    return { ...os, ...(root ? { root } : {}), components, beats, ...(triggers ? { triggers } : {}) }
  })

  // What is gone: the top-most object of each removed part, and whole slides.
  const now = new Set<string>()
  for (const s of slides) idsIn(s.components, now)
  const freshSlides = new Set(fresh.slides.map((s) => s.id))
  old.slides.forEach((s, i) => {
    if (!freshSlides.has(s.id)) {
      changes.notes.push(`Slide ${i + 1} (as exported) was removed.`)
      return
    }
    const walk = (list: Component[]): void => {
      for (const c of list) {
        if (!now.has(c.id)) changes.removed.push(`Slide ${i + 1}: ${labelOf(c)}`)
        else if (c.type === 'group') walk(c.children)
      }
    }
    walk(s.components)
  })

  // The deck's stylesheet and theme colours: the old ones, unless the page's blocks were edited.
  let styles = old.styles
  let theme = old.theme
  const authorNow = flat(page.deckCss)
  const wrote = old.styles ? flat(authorCss(old.styles.css)) : ''
  if (page.deckCss !== null && authorNow !== wrote && fresh.styles) {
    styles = { ...fresh.styles, rem: old.styles?.rem ?? fresh.styles.rem }
    changes.notes.push('The deck’s stylesheet was edited: the new one is used.')
  }
  const themeWrote = flat((old.theme.extra ?? []).length ? `:root { ${(old.theme.extra ?? []).map((e) => `${e.cssVar}: ${e.value};`).join(' ')} }` : '')
  if (flat(page.themeCss) !== themeWrote && page.themeCss !== null) {
    theme = { ...old.theme, extra: fresh.theme.extra }
    changes.notes.push('The deck’s colours were edited: the new ones are used.')
  }
  return { deck: { ...old, styles, theme, slides }, changes }
}

/** The changes as lines for the report and the dialog, plain words, most useful first. */
export function changeLines(c: RoundTripChanges): string[] {
  return [
    ...c.notes,
    ...c.edited.map((l) => `Edited: ${l}.`),
    ...c.added.map((l) => `New: ${l}.`),
    ...c.removed.map((l) => `Removed: ${l}.`)
  ]
}

/**
 * The files a one-file export carries inside the page: pictures and videos as base64 blocks (data-asset), and
 * the deck's code files written inline (data-ss-file). Paths are the deck's own (assets/…, assets/code/…).
 */
export function embeddedFiles(page: string): { path: string; data: Buffer }[] {
  const out: { path: string; data: Buffer }[] = []
  const safe = (p: string): boolean => /^assets\/(code\/)?(?!\.)[A-Za-z0-9._-]+$/.test(p)
  for (const m of page.matchAll(/<script type="application\/octet-stream" data-asset="([^"]*)" data-mime="[^"]*">([^<]*)<\/script>/g)) {
    if (safe(m[1]!)) out.push({ path: m[1]!, data: Buffer.from(m[2]!, 'base64') })
  }
  // Files written in place as data: URLs that carry their address (assetDataUrl in playerDoc.ts).
  const seen = new Set(out.map((f) => f.path))
  for (const m of page.matchAll(/data:[^;"'()\s,]*;name=([^;"'()\s,]+);base64,([A-Za-z0-9+/=]*)/g)) {
    let path = ''
    try {
      path = decodeURIComponent(m[1]!)
    } catch {
      continue
    }
    if (safe(path) && !seen.has(path)) {
      seen.add(path)
      out.push({ path, data: Buffer.from(m[2]!, 'base64') })
    }
  }
  for (const m of page.matchAll(/<script\b[^>]*\bdata-ss-file="([^"]*)"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (safe(m[1]!)) out.push({ path: m[1]!, data: Buffer.from(unRaw(m[2]!), 'utf8') })
  }
  return out
}

/** The page without its embedded files: what is parsed to read the elements (the files can be megabytes). */
export const withoutEmbeddedFiles = (page: string): string => page.replace(/<script type="application\/octet-stream" data-asset="[^"]*" data-mime="[^"]*">[^<]*<\/script>/g, '')

/** Every object id of a deck, at any depth. */
export function deckIds(deck: Deck): Set<string> {
  const out = new Set<string>()
  for (const s of deck.slides) idsIn(s.components, out)
  return out
}

/** The player writes the slide root's box as --ss-* variables on its style; they are not the author's. */
function withoutPlayerVars<T extends { style?: Record<string, string> } | undefined>(html: T): T {
  if (!html?.style) return html
  const style = Object.fromEntries(Object.entries(html.style).filter(([k]) => !k.startsWith('--ss-')))
  const { style: _drop, ...rest } = html
  return (Object.keys(style).length > 0 ? { ...rest, style } : rest) as T
}

/** How many objects a deck has that can be edited by clicking, and how many are kept as HTML (or a canvas). */
export function objectCounts(deck: Deck): { editable: number; keptAsHtml: number } {
  let editable = 0
  let keptAsHtml = 0
  const count = (c: Component): void => {
    if (c.type === 'html' || c.type === 'canvas') keptAsHtml++
    else editable++
    if (c.type === 'group') c.children.forEach(count)
  }
  deck.slides.forEach((s) => s.components.forEach(count))
  return { editable, keptAsHtml }
}
