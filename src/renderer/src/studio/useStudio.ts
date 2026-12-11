import { useEffect } from 'react'
import { moduleDef, usesOf } from '@core/modules'
import { clipDef } from '@core/clips'
import { commandTrial } from '@core/commands'
import { moduleClash } from '@core/rules'
import { partName } from './model'
import type { AppState } from '../app/useAppState'
import type { useDocument } from '../app/useDocument'
import { STUDIO_IN_EDITOR } from '../features'
import { moduleToOpen, sourceFor, type Source, type StudioState } from './model'
import { changedWords, newlyUnused, type Edit } from './edit'
import type { ModuleDef } from '@core/schema'

type Ctx = AppState & ReturnType<typeof useDocument> & { commitText: () => void }

/** How the Studio is opened (spec A4c, 2). */
export type OpenHow =
  /** "Edit in Studio" on a use: its slide's objects and its knob values. From a timeline block (PR 6): that effect picked. */
  | { use: { slideId: string; useId: string }; part?: number; block?: string }
  /** A module of the list: the slide the person came from when it uses the module, else its first use, else stand-ins (T7). */
  | { module: string }
  /** The workspace switch: the module open last, else the first own module, else Reveal. */
  | 'switch'
  /** A timeline block's clip (double-click, Enter, or "Open in Studio" in its menu): the clip view (A4c PR 3 and 6). */
  | { clip: string; item?: { slideId: string; itemId: string }; block?: string }

/** Opening and leaving the Animation Studio, and its Make a copy (spec A4c). */
export function useStudio(c: Ctx) {
  const { deck, index, editStep, selectedIds, setSelectedIds, setSlideIndex, setEdit, studio, setStudio, lastModule, setStatus, editingId, commitText, setDrop, setMoment, pres, execute } = c

  // Another presentation, or Home: the Studio closes.
  const folder = pres?.folder ?? null
  useEffect(() => {
    setStudio(null)
    // Edit's Properties tabs are kept only for a trip to the Studio and back, not into another presentation.
    c.propsTabs.current = null
    c.blockBack.current = null
  }, [folder, setStudio, c.propsTabs, c.blockBack])
  // The module is gone (undone, deleted by Claude): the Studio shows another one.
  const gone = studio !== null && moduleDef(studio.module, deck) === null
  useEffect(() => {
    if (!gone) return
    setStudio((s) => (s ? { ...s, module: moduleToOpen(deck, null), source: sourceFor(deck, moduleToOpen(deck, null), s.from.slide), part: null, rail: 'module' } : s))
    setStatus({ kind: 'info', text: 'That module is gone, so the Studio shows another one.' })
  }, [gone, deck, setStudio, setStatus])

  // Opened from an animation: the view follows the clip that animation plays now, at once (Make my own, its undo
  // and redo swap it), so nothing renders with an id that is gone (the kind of stale id behind 0.24.5's stop).
  const opened = studio?.clip?.item ? deck.slides.find((x) => x.id === studio.clip!.item!.slideId) : undefined
  const follow = opened ? [...opened.beats.flatMap((b) => b.items), ...(opened.triggers ?? []).flatMap((t) => t.items)].find((i) => i.id === studio!.clip!.item!.itemId)?.clip : undefined
  if (studio?.clip && follow && follow !== studio.clip.id) setStudio({ ...studio, clip: { ...studio.clip, id: follow } })

  // The clip of the clip view is gone (undone, deleted by Claude): the Studio shows the modules again.
  const clipGone = studio?.clip && follow === undefined ? !clipDef(studio.clip.id, deck) : false
  useEffect(() => {
    if (!clipGone) return
    setStudio((s) => (s ? { ...s, clip: null, part: null, rail: 'module' } : s))
    setStatus({ kind: 'info', text: 'That clip is gone, so the Studio shows the modules.' })
  }, [clipGone, setStudio, setStatus])

  /** A fresh Studio state for a module, from where the person is now in Edit (or where the open Studio came from). */
  const stateFor = (module: string, source: Source, viaUse: boolean, from: StudioState['from']): StudioState => ({ module, from, source, viaUse, standIns: false, part: null, rail: 'module', unfold: false })

  const openStudio = (how: OpenHow): void => {
    if (!STUDIO_IN_EDITOR) return
    if (editingId !== null) commitText()
    setDrop(null)
    setMoment(null)
    const here = deck.slides[index]
    const block = typeof how === 'object' && 'block' in how ? how.block : undefined
    const from = studio?.from ?? { slide: index, slideId: here?.id ?? '', click: editStep, selected: selectedIds, ...(block ? { block } : {}) }
    let next: StudioState
    if (how === 'switch') {
      const id = moduleToOpen(deck, lastModule.current)
      next = stateFor(id, sourceFor(deck, id, from.slide), false, from)
    } else if ('use' in how) {
      const slide = deck.slides.find((s) => s.id === how.use.slideId)
      const use = slide && usesOf(slide).find((u) => u.id === how.use.useId)
      if (!use) return
      next = stateFor(use.module, how.use, true, from)
      const def = moduleDef(use.module, deck)
      if (how.part !== undefined && def && how.part < def.parts.length) next = { ...next, part: how.part, rail: 'effect' }
    } else if ('clip' in how) {
      // The modules stay as they are: the clip view lies over the module open last, which picking any module shows.
      const id = moduleToOpen(deck, lastModule.current)
      next = { ...stateFor(id, sourceFor(deck, id, from.slide), false, from), part: 0, rail: 'effect', clip: { id: how.clip, item: how.item ?? null } }
    } else next = stateFor(how.module, sourceFor(deck, how.module, from.slide), false, from)
    lastModule.current = next.module
    // The selection of Edit comes back with "Back to slide N"; in the Studio nothing of the slide is selected.
    setSelectedIds([])
    setStudio(next)
  }

  /** Back to slide N, or the Edit tab: the slide, click and selection the Studio was opened from. */
  const leaveStudio = (): void => {
    const s = studio
    if (!s) return
    setStudio(null)
    c.blockBack.current = s.from.block ?? null
    const at = deck.slides.findIndex((x) => x.id === s.from.slideId)
    const i = at >= 0 ? at : Math.min(s.from.slide, deck.slides.length - 1)
    setSlideIndex(i)
    setEdit({ slideId: deck.slides[i]?.id ?? '', click: at >= 0 ? s.from.click : 0 })
    const there = deck.slides[i]
    setSelectedIds(at >= 0 && there ? s.from.selected.filter((id) => there.components.some((o) => o.id === id)) : [])
  }

  /** Show another module in the open Studio. */
  const showModule = (module: string): void => {
    if (!studio) return
    lastModule.current = module
    // One-off lines belong to the module they were about (design note 6), as they go with the slide in Edit.
    setStatus(null)
    setStudio(stateFor(module, sourceFor(deck, module, studio.from.slide), false, studio.from))
  }

  /**
   * Make a copy (spec A4c, 3, T3). Opened from a use, that one use switches to the copy and the others stay; the
   * status line says so. From the list it only copies. Either way the copy opens.
   */
  const copyModule = (): void => {
    if (!studio) return
    const def = moduleDef(studio.module, deck)
    if (!def) return
    const src = studio.viaUse ? studio.source : null
    const opts = { label: `Copy ${def.name}`, stored: true }
    const r = src ? execute('modules.copyDef', { slideId: src.slideId, use: src.useId }, opts) : execute('modules.copyDef', { module: def.id }, opts)
    if (!r.ok) return
    const id = r.result.moduleId
    lastModule.current = id
    setStudio({ ...stateFor(id, src, !!src, studio.from), rail: studio.rail === 'effect' && studio.part !== null ? 'effect' : 'module', part: studio.part })
    if (src) {
      const n = deck.slides.findIndex((s) => s.id === src.slideId) + 1
      const name = (r.deck.moduleDefs ?? []).find((m) => m.id === id)?.name ?? 'the copy'
      setStatus({ kind: 'info', text: `Slide ${n} now uses ${name}.` })
    }
  }

  /**
   * An edit of the open module (spec A4c part 2, 9): one updateDef, one undo step per gesture (`key`), and every use
   * written again. The status line names what changed (T1) and a knob nothing reads any more (T6).
   */
  const editModule = (e: Edit, label: string, key: string | null = null): boolean => {
    const def = studio ? (deck.moduleDefs ?? []).find((m) => m.id === studio.module) : undefined
    if (!def) return false
    if ('error' in e) {
      setStatus({ kind: 'error', text: e.error })
      return false
    }
    const r = execute('modules.updateDef', { id: def.id, patch: e.patch }, { label, key, stored: true })
    if (!r.ok) {
      // Two of this module's own effects on one property (M1): said with the effects and the slot (design, PR 6).
      const trial = commandTrial(deck, 'modules.updateDef', { id: def.id, patch: e.patch })
      const clash = trial ? moduleClash(deck, trial, def.id) : null
      const now = trial ? ((trial.moduleDefs ?? []).find((m) => m.id === def.id) as ModuleDef | undefined) : undefined
      if (clash && now) setStatus({ kind: 'error', text: clashWords(now, clash, trial!) })
      return false
    }
    const after = (r.deck.moduleDefs ?? []).find((m) => m.id === def.id) as ModuleDef | undefined
    const lines: string[] = []
    if (['parts', 'slots', 'knobs', 'start'].some((k) => k in e.patch)) {
      const w = changedWords(deck, r.deck, def.id)
      if (w) lines.push(w)
    }
    for (const k of after ? newlyUnused(def, after) : []) lines.push(`${k} is no longer used. It is hidden on slides.`)
    if (lines.length > 0) setStatus({ kind: 'info', text: lines.join(' ') })
    return true
  }

  c.studioOnUse.current = (slideId, useId) => openStudio({ use: { slideId, useId } })
  return { openStudio, leaveStudio, showModule, copyModule, editModule }
}

/**
 * "Two Hop effects would both change the position of Object on its click. Only one effect can change that on one click.
 * Give one of them keys for the whole move, or pick an effect that changes something else." M1 counts the whole click,
 * so moving or shortening one would not help (A4c PR 6, words by design).
 */
function clashWords(def: ModuleDef, clash: { parts: [number, number]; props: string }, deck: Parameters<typeof partName>[2]): string {
  const [a, b] = clash.parts.map((p) => partName(def, p, deck))
  const slotName = def.parts[clash.parts[0]]?.slot
  const slot = slotName === undefined ? 'the object' : (def.slots.find((s) => s.name === slotName)?.label ?? 'the other objects')
  const [when, once] =
    def.start.kind === 'step' ? ['on its click', 'on one click'] : def.start.kind === 'open' ? ['when the slide opens', 'when the slide opens'] : ['when it is clicked', 'on one click']
  const who = a === b ? `Two ${a} effects` : `${a} and ${b}`
  const whole = clash.props === 'position' ? 'move' : 'change'
  return `${who} would both change the ${clash.props} of ${slot} ${when}. Only one effect can change that ${once}. Give one of them keys for the whole ${whole}, or pick an effect that changes something else.`
}
