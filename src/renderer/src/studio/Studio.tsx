import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, Diamond, Ellipsis, Pause, Play, Plus, Repeat, Search, SkipBack, Waypoints, Shapes } from 'lucide-react'
import { clipDef, EASES, type ClipTrack, type EaseId } from '@core/clips'
import type { ClipUse, ModuleDef, Slide } from '@core/schema'
import { makeKnob, setPart } from './edit'
import { customClip, usesInWords, usesOfClip, usesOfEase } from '@core/clipEdit'
import type { ClipEdit } from '../components/Timeline'
import { moduleDef, usesOfModule, type AnyModule } from '@core/modules'
import { newModuleName } from '@core/moduleFrom'
import { changeLanes, findObject, itemLength, objectAt } from '@core/motion'
import { clipMoment, lanesOf as clipLanes, recordedValue, timesOf, whenForNewLane } from '@core/timeline'
import type { Box } from '../components/Stage'
import { Dock } from '../properties/Dock'
import { KeyPanel } from '../components/KeyPanel'
import { sameLane, type KeyAt } from '../components/KeyLane'
import { CURVE_PATHS, type MyCurves } from '../properties/widgets'
import { VersionsPanel } from '../components/Versions'
import { Button, ContextMenu, Icon, Tooltip, type MenuItem } from '../ui'
import { isTextField } from '../app/shared'
import type { AppCtx } from '../app/useApp'
import { clipReach, clipView, isBuiltIn, itemEnds, knobValues, lanesOf, modulesList, moduleLine, partItem, partName, previewOf, reachList, slidesUsing, useAt, type Preview, type StudioState } from './model'
import { ClipPanel, EffectPanel, ModulePanel, moduleIcon } from './StudioPanels'
import { StudioPreview } from './StudioPreview'
import { StudioTimeline, type ClipHandlers } from './StudioTimeline'
import './studio-shell.css'

const SPEEDS = [1, 0.5, 0.25]

/** The playhead and playing, shared by the module bar and the workspace below it. */
interface Play {
  ms: number
  setMs: (ms: number) => void
  playing: boolean
  setPlaying: (on: boolean) => void
  loop: boolean
  setLoop: (on: boolean) => void
  speed: number
  setSpeed: (s: number) => void
}

/** The words of "Used 3× · changes apply to all": how many uses, and on which slides. */
function usedWords(n: number): string {
  return n === 0 ? 'Not used on a slide yet' : `Used ${n}× · changes apply to all`
}

/**
 * The Animation Studio (spec A4c): the second workspace of the editor, in the same window. The module bar takes the
 * toolbar's row, and below it the module list, the preview with its timeline, and the dock with Effect and Module.
 * `banners` are the window's banners, drawn between the two as in Edit.
 */
export function StudioBody({ c, banners }: { c: AppCtx; banners: React.ReactNode }): React.JSX.Element | null {
  const { deck, studio, setStudio, setStatus } = c
  const st = studio!
  // The clip view (A4c PR 3): a clip as a one-slot module that exists only on screen.
  const cv = st.clip ? clipView(deck, st.clip) : null
  const def = cv ? cv.def : moduleDef(st.module, deck)
  const at = def && !cv ? useAt(deck, st.source, def.id) : null
  const shown = st.standIns || !at ? null : at
  const viewFrom = cv && !st.standIns ? cv.from : null
  const preview = useMemo(() => (def ? previewOf(deck, def, viewFrom ?? (shown ? { slide: shown.slide, use: shown.use } : null)) : null), [deck, def, shown?.slide, shown?.use, viewFrom?.slide, viewFrom?.use.slots.object?.[0]])
  const values = useMemo(() => (def && !cv ? knobValues(def, shown?.use ?? null) : {}), [def, cv, shown?.use])
  // The preview's stage is drawn again when the module or a clip changes (an edit, a recorded key), never per frame while playing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const drawKey = useMemo(() => `${JSON.stringify(def)}:${JSON.stringify(deck.clips)}`, [deck, st.module, st.clip])
  const length = preview?.length ?? 0

  // ---- playing: the playhead moves by itself, held frame by frame, so speed and loop are the Studio's own
  const [ms, setMsState] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [speed, setSpeed] = useState(1)
  // The effect whose keys are open in the timeline: recording writes into its clip (A4c PR 4).
  const [openPart, setOpenPart] = useState<number | null>(null)
  const msRef = useRef(ms)
  msRef.current = ms
  const setMs = (v: number): void => {
    setPlaying(false)
    setMsState(Math.max(0, Math.min(length, v)))
  }
  // A new module, or another preview: the playhead goes to the end (what the module leaves), playing stops.
  const previewKey = cv ? `clip:${st.clip!.id}:${viewFrom ? viewFrom.slide.id : 'standins'}` : `${st.module}:${shown ? `${shown.slide.id}/${shown.use.id}` : 'standins'}`
  // Back to the module from "Open clip" (PR 6): its keys open as they were, the playhead where it was.
  const backTo = useRef<{ keys: boolean; ms: number } | null>(null)
  const backToModule = (): void => {
    const b = st.clip?.back
    if (!b) return
    backTo.current = { keys: b.keys, ms: b.ms }
    setStudio((s) => (s ? { ...s, clip: null, part: b.part, rail: 'effect' } : s))
  }
  useEffect(() => {
    setPlaying(false)
    setMsState(backTo.current ? Math.min(backTo.current.ms, length) : length)
    backTo.current = null
    // Only when what is previewed changes, not when the module's length does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey])
  useEffect(() => {
    if (msRef.current > length) setMsState(length)
  }, [length])
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const next = msRef.current + (now - last) * speed
      last = now
      if (next >= length) {
        if (loop && length > 0) {
          setMsState(0)
        } else {
          setMsState(length)
          setPlaying(false)
          return
        }
      } else setMsState(next)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, loop, length])
  const play: Play = {
    ms,
    setMs,
    playing,
    setPlaying: (on) => {
      if (on && msRef.current >= length - 0.5) setMsState(0)
      setPlaying(on)
    },
    loop,
    setLoop,
    speed,
    setSpeed
  }

  // ---- the selected key (A4c PR 7): its panel is in the dock, as Key under Selected. Another module, clip or effect,
  // or the keys shut, and no key is selected.
  const [keySel, setKeySelState] = useState<KeyAt | null>(null)
  // A clip view opened from an animation is scoped by that animation, not by the clip it plays: Make my own and its
  // undo swap the clip, and the same key (same lane, same moment) stays selected (audit F-128b).
  const keyScope = `${st.module}:${st.clip ? (st.clip.item ? `${st.clip.item.slideId}/${st.clip.item.itemId}` : st.clip.id) : ''}:${st.part}:${openPart}`
  const lastKeyScope = useRef(keyScope)
  if (lastKeyScope.current !== keyScope) {
    lastKeyScope.current = keyScope
    if (keySel) setKeySelState(null)
  }
  /** A key picked shows Key in the dock (when it shows Properties); no key, and Key gives way to Effect. */
  const pickKey = (k: KeyAt | null): void => {
    setKeySelState(k)
    setStudio((s) => (s ? { ...s, rail: k ? 'key' : s.rail === 'key' ? 'effect' : s.rail } : s))
  }
  // Enter on a focused key: the dock opens on Key and its first field takes the keyboard.
  const toKeyPanel = useRef(false)
  useEffect(() => {
    if (!toKeyPanel.current) return
    const panel = document.querySelector<HTMLElement>('.studio-key-panel')
    if (!panel) return
    toKeyPanel.current = false
    const first = panel.querySelector<HTMLElement>('select:not(:disabled), input:not(:disabled), button:not(:disabled)')
    ;(first ?? panel).focus({ preventScroll: true })
  })
  const keyLive = useRef<{ on: boolean; clear: () => void }>({ on: false, clear: () => undefined })

  // ---- keys of the Studio: Space plays, Esc lets go of the key, then the part (and never leaves the Studio)
  const live = useRef({ play, st, setStudio, setStatus })
  live.current = { play, st, setStudio, setStatus }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const { play: p, st: s } = live.current
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (document.querySelector('.ui-dialog, [role=dialog][aria-modal=true], .ui-menu')) return
      if (e.key === ' ' && !isTextField(document.activeElement) && !(document.activeElement instanceof HTMLButtonElement) && !(document.activeElement instanceof HTMLSelectElement)) {
        e.preventDefault()
        p.setPlaying(!p.playing)
      } else if (e.key === 'Escape') {
        if (isTextField(document.activeElement)) return
        e.preventDefault()
        if (keyLive.current.on) keyLive.current.clear()
        else if (s.clip) live.current.setStatus({ kind: 'info', text: `Back to slide ${s.from.slide + 1} leaves the Studio. A module in the list shows that module.` })
        else if (s.part !== null) live.current.setStudio((x) => (x ? { ...x, part: null, rail: 'module' } : x))
        else live.current.setStatus({ kind: 'info', text: `Esc clears the selection. Back to slide ${s.from.slide + 1} leaves the Studio.` })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!def || !preview) return null
  const set = (patch: Partial<StudioState>): void => setStudio((s) => (s ? { ...s, ...patch } : s))
  const pickPart = (part: number | null): void => set({ part, rail: part === null ? 'module' : 'effect' })
  const useCount = usesOfModule(deck, def.id).length
  const usedOn = slidesUsing(deck, def.id)
  const sourceNumber = cv ? cv.slideNumber : at ? at.index + 1 : null
  const target = at ? findObject(at.slide.components, Object.values(at.use.slots)[0]?.[0] ?? '') : viewFrom ? findObject(viewFrom.slide.components, viewFrom.use.slots.object?.[0] ?? '') : null
  // The animation an effect makes on the previewed slide, so the clip view it opens shows that slide too.
  const itemOf = (p: number): { slideId: string; itemId: string } | null => {
    const it = shown ? partItem(def, p, preview, values) : null
    return shown && it && it.id.startsWith(`${shown.use.id}-`) ? { slideId: shown.slide.id, itemId: it.id } : null
  }
  const clipHandlers = cv ? clipViewClip(c, st) : isBuiltIn(def) ? null : partClip(c, def as ModuleDef, itemOf, (p) => ({ keys: openPart === p, ms: msRef.current }))
  // The timeline reports its open part after it draws: right after another module or the clip view is shown, the
  // reported part can belong to the one before, so it counts only while it is the picked part of this module.
  // The selected key, when it is still there (an undo can take it away: then the dock shows Effect).
  const keyAt = (() => {
    if (!keySel || !clipHandlers || openPart === null || openPart !== st.part) return null
    const item = partItem(def, openPart, preview, values)
    const cdef = clipDef(item.clip, deck)
    const track = cdef && cdef.tracks !== 'auto' ? cdef.tracks.find((t) => sameLane(t, keySel)) : undefined
    const index = track ? track.keys.findIndex((k) => k.t === keySel.t) : -1
    return cdef && track && index >= 0 ? { part: openPart, item, cdef, track, index } : null
  })()
  keyLive.current = { on: keyAt !== null, clear: () => pickKey(null) }
  const keyPanel = keyAt && clipHandlers ? (() => {
    const reach = keyAt.cdef.custom ? null : clipHandlers.reach(keyAt.part)
    return (
      <KeyPanel
        item={keyAt.item}
        def={keyAt.cdef}
        track={keyAt.track}
        index={keyAt.index}
        lib={deck}
        disabled={!keyAt.cdef.custom}
        curves={clipHandlers.curves}
        makeKnob
        docked
        {...(reach ? { note: { text: reach.text, action: reach.action, onAction: () => clipHandlers.onOwn(keyAt.part) } } : {})}
        onEdit={(edits, label) => clipHandlers.onEdit(keyAt.part, edits, label)}
      />
    )
  })() : null
  // What the dock shows always has its rail entry lit: Key without a key is Effect, Effect without an effect is Module.
  const railWant = st.rail === 'key' && !keyPanel ? 'effect' : st.rail
  const rail = railWant === 'effect' && st.part === null && !st.clip ? 'module' : railWant
  const rec = clipHandlers && openPart !== null && openPart === st.part && def.parts[openPart] && !playing ? recording(c, def, openPart, preview, values, ms, clipHandlers, sourceNumber) : null
  const caption = (shown || viewFrom) && sourceNumber !== null ? `Slide ${sourceNumber} · ${def.name}${target?.name ? ` on “${target.name}”` : ''}` : cv ? 'Stand-in: one box for the object' : 'Stand-ins: one labelled box per slot'

  return (
    <>
      {cv ? <ClipBar c={c} st={st} play={play} length={length} sourceNumber={cv.slideNumber} onBack={backToModule} /> : <ModuleBar c={c} st={st} play={play} length={length} useCount={useCount} sourceNumber={sourceNumber} />}
      {banners}
      <div className="workspace studio-workspace">
        <ModuleList c={c} st={st} />
        <main className="canvas studio-canvas">
          <StudioPreview
            deck={deck}
            def={def}
            preview={preview}
            number={sourceNumber ?? 1}
            ms={ms}
            stageKey={`${previewKey}:${drawKey}`}
            caption={caption}
            onState={(open) => setMs(open ? length : 0)}
            onSlot={(slot) => {
              const first = lanesOf(def, values, st.unfold).lanes.find((l) => l.slot === slot && l.part !== null)?.part
              if (first !== undefined && first !== null) pickPart(first)
              else setStatus({ kind: 'info', text: 'This slot has no effects yet. Clicking it starts the module.' })
            }}
            onOther={() => setStatus({ kind: 'info', text: 'Filled on each slide, in its Animation tab.' })}
            record={rec?.record}
            recording={rec?.line}
          />
          <StudioTimeline
            key={cv ? `clip:${st.clip!.id}` : 'module'}
            deck={deck}
            def={def}
            preview={preview}
            values={values}
            ms={ms}
            onMs={setMs}
            part={st.part}
            onPart={(p) => (cv ? set({ part: 0 }) : pickPart(p))}
            unfold={st.unfold}
            onUnfold={() => set({ unfold: true })}
            onEdit={cv || isBuiltIn(def) ? null : c.editModule}
            onStatus={(text) => setStatus({ kind: 'info', text })}
            clip={clipHandlers}
            keysFirst={cv !== null || backTo.current?.keys === true}
            onOpenPart={setOpenPart}
            keySel={keySel}
            onKeySel={pickKey}
            onKeyEnter={() => {
              c.setDockOpen(true)
              c.setDockTab('properties')
              c.setDockDot(false)
              toKeyPanel.current = true
              setStudio((s) => (s ? { ...s, rail: 'key' } : s))
            }}
          />
        </main>
        <StudioDock c={c} st={st} rail={rail} keyPanel={keyPanel} values={values} sourceNumber={shown ? sourceNumber : null} onShowOthers={() => set({ unfold: true })} />
      </div>
      <footer className="status">
        <span>{cv ? (clipDef(st.clip!.id, deck)?.tracks === 'auto' ? clipViewName(c, st).title : `Clip ${def.name}`) : st.part !== null && def.parts[st.part] ? `${partLabel(c, st)}` : `Module ${def.name}${usedOn.length > 0 ? ` · used on ${usedOn.length === 1 ? 'slide' : 'slides'} ${usedOn.join(', ')}` : ''}`}</span>
        <span className={c.status?.kind ?? ''}>{c.status?.text ?? ''}</span>
        <span className="spacer" />
        <span>Space plays{cv ? ' · edits save into the clip' : isBuiltIn(def) ? '' : ' · edits save into the module'}</span>
        <span>v{c.version}</span>
      </footer>
    </>
  )
}

/**
 * Recording in the preview (A4c PR 4, as in the Edit drawer, spec A2 3.2): with an effect's keys open and the playhead
 * held inside it, its object gets a dashed frame. Moving it or dragging a corner writes keys at that moment into the
 * clip, relative to the object, so the clip works on every object that plays it. Only a clip of the presentation's
 * own with lanes (the line over the keys offers a copy of a built-in one). On stand-ins a Change has no real before
 * and after to measure from, so recording it is off, and the line under the preview says why.
 */
function recording(c: AppCtx, def: AnyModule, part: number, preview: Preview, values: Record<string, unknown>, ms: number, clip: ClipHandlers, slideNumber: number | null): { record?: { id: string; onChange: (offset: Box, by: Box) => void }; line: { on: true; clip: string; all: string | null } | { on: false; why: string } } | null {
  const item = partItem(def, part, preview, values)
  const cdef = clipDef(item.clip, c.deck)
  if (!cdef || !cdef.custom || cdef.tracks === 'auto' || !item.target) return null
  const t = clipMoment(ms, item.at, itemLength(item, c.deck) / timesOf(item, c.deck))
  if (t === null) return null
  if (preview.standIns && cdef.kind === 'change') return { line: { on: false, why: `Recording a Change needs a real slide.${slideNumber !== null ? ` Choose Slide ${slideNumber} objects.` : ''}` } }
  // A slot with several objects: the key shapes the clip, so all of them (design, PR 5).
  const slot = def.parts[part]?.slot ?? ''
  const many = (preview.slots[slot] ?? []).length
  const all = many > 1 ? `for all ${many} objects in ${def.slots.find((x) => x.name === slot)?.label ?? slot}` : null
  const onChange = (offset: Box, by: Box): void => {
    const lanes = clipLanes(cdef, item) ?? []
    const [before, after] = [objectAt(preview.slide, item.target, 0), objectAt(preview.slide, item.target, 1)]
    const edits: ClipEdit[] = []
    for (const prop of ['x', 'y', 'w', 'h'] as const) {
      const lane = lanes.find((l) => l.prop === prop)
      // What was not changed gets a key only where the clip already animates it, so that the pose is whole.
      if (by[prop] === 0 && !lane) continue
      const travel = before && after && before.type !== 'line' && after.type !== 'line' ? after.layout[prop] - before.layout[prop] : 0
      const when = lane ? (lane.when ?? null) : whenForNewLane(cdef, item, prop)
      edits.push({ op: 'set', prop, t, value: recordedValue(cdef.kind, lane, t, offset[prop] + by[prop], travel), ...(when ? { when } : {}) })
    }
    if (edits.length > 0) clip.onEdit(part, edits, 'Record key')
  }
  return { record: { id: item.target, onChange }, line: { on: true, clip: cdef.name, all } }
}

/**
 * Inside a clip (A4c PR 3): the keys of the clip one effect of an own module plays. A key value made into a knob
 * of the clip becomes a knob of the module too, passed on by the effect, in the same undo step (design answer 4),
 * so each slide can set it. After a change that reaches further than this effect, the status line names where.
 */
function partClip(c: AppCtx, def: ModuleDef, itemOf: (part: number) => { slideId: string; itemId: string } | null, now: (part: number) => { keys: boolean; ms: number }): ClipHandlers {
  const { execute, setStatus } = c
  return {
    // "Open clip" (PR 5): the clip view of this effect's own clip, over this module; Back returns to the effect.
    openClip: (part) => {
      const id = def.parts[part]?.clip
      if (!id || !customClip(c.deck, id)) return
      c.setStudio((s) => (s ? { ...s, clip: { id, item: itemOf(part), back: { part, ...now(part) } }, part: 0, rail: 'effect' } : s))
    },
    reach: (part) => {
      const clip = clipDef(def.parts[part]?.clip ?? '', c.deck)
      if (!clip) return { text: '', action: null }
      if (!clip.custom) return { text: `${clip.name} is built in: its keys can't change here.`, action: 'Make my own' }
      const r = reachList(clipReach(c.deck, clip.id, def.id, part))
      return r ? { text: `${clip.name} also plays in ${r}. Changes apply to all.`, action: 'Make a copy for this effect' } : { text: `${clip.name} plays only here.`, action: null }
    },
    onEdit: (part, edits, label) => {
      const clip = customClip(c.deck, def.parts[part]?.clip ?? '')
      if (!clip) return
      const key = `clip:${def.id}:${part}:${Date.now()}`
      const before = new Set(clip.params.map((x) => x.name))
      // One undo step for the whole change, the knob of the clip included (the slide's drawer keeps knob edits apart).
      for (const e of edits) {
        if (e.op === 'params') {
          if (!execute('clips.update', { clipId: clip.id, patch: { params: e.params } }, { key, label }).ok) return
        } else c.editClip(clip.id, [e], label, key)
      }
      let now = c.histRef.current.present
      for (const param of customClip(now, clip.id)?.params.filter((x) => !before.has(x.name)) ?? []) {
        const mod = (now.moduleDefs ?? []).find((m) => m.id === def.id)
        const e = mod ? makeKnob(mod, part, `param:${param.name}`, now) : null
        if (!e || 'error' in e) break
        const r = execute('modules.updateDef', { id: def.id, patch: e.patch }, { key, label, stored: true })
        if (!r.ok) break
        now = r.deck
      }
      const reach = reachList(clipReach(now, clip.id, def.id, part))
      if (reach) setStatus({ kind: 'info', text: `Changed ${clip.name}. It also plays in ${reach}.` })
    },
    onOwn: (part) => {
      const name = partName(def, part, c.deck)
      const r = execute('modules.separatePart', { id: def.id, part }, { label: 'Make own clip', stored: true })
      if (r.ok) setStatus({ kind: 'info', text: `${name} now plays its own copy, ${customClip(r.deck, r.result.clipId)?.name ?? 'a copy'}. Its keys change only here.` })
    },
    curves: studioCurves(c)
  }
}

/** Saved curves, for a key's curve field. */
function studioCurves(c: AppCtx): MyCurves {
  const { execute } = c
  return {
    save: (name, bezier) => {
      const r = execute('eases.save', { name, bezier }, { label: 'Save curve' })
      return r.ok ? r.result.easeId : null
    },
    rename: (easeId, name) => execute('eases.rename', { easeId, name }).ok,
    remove: (easeId) => void execute('eases.remove', { easeId }),
    uses: (easeId) => usesOfEase(c.deck, easeId)
  }
}

/** Where a clip plays, in words: "Used 4 times · on slides 3, 5, 9", and the modules that play it. */
/** How many animations and modules play a clip. */
const clipPlays = (deck: AppCtx['deck'], clipId: string): number => usesOfClip(deck, clipId).length + (deck.moduleDefs ?? []).filter((m) => m.parts.some((p) => p.clip === clipId)).length

function clipWhere(deck: AppCtx['deck'], clipId: string): string {
  const modules = (deck.moduleDefs ?? []).filter((m) => m.parts.some((p) => p.clip === clipId)).length
  return `${usesInWords(usesOfClip(deck, clipId))}${modules > 0 ? ` · in ${modules} module${modules === 1 ? '' : 's'}` : ''}`
}

/** "2 times, on slides 1 and 2", "once, on slide 3, and in 1 module", "in 2 modules": where a clip plays, as a sentence. */
function playsWords(deck: AppCtx['deck'], clipId: string): string {
  const uses = usesOfClip(deck, clipId)
  const slides = [...new Set(uses.map((u) => u.slide))]
  const modules = (deck.moduleDefs ?? []).filter((m) => m.parts.some((p) => p.clip === clipId)).length
  const list = slides.length === 1 ? `${slides[0]}` : `${slides.slice(0, -1).join(', ')} and ${slides[slides.length - 1]}`
  const onSlides = uses.length > 0 ? `${uses.length === 1 ? 'once' : `${uses.length} times`}, on slide${slides.length === 1 ? '' : 's'} ${list}` : ''
  const inModules = modules > 0 ? `in ${modules} module${modules === 1 ? '' : 's'}` : ''
  return onSlides && inModules ? `${onSlides}, and ${inModules}` : onSlides || inModules
}

/**
 * The clip view's keys (design answer 3): the clip's own, changed for every animation and module that plays it.
 * A key made a knob gives the clip a value only (there is no module). Opened from an animation that shares the
 * clip, "Make a copy for this animation" gives that animation its own (clips.separate) and the view follows it.
 */
function clipViewClip(c: AppCtx, st: StudioState): ClipHandlers {
  const { execute, setStatus, setStudio } = c
  const v = st.clip!
  const plays = (): number => clipPlays(c.histRef.current.present, v.id)
  /** Opened from a module's effect (Open clip): that animation is the module's, so it gets no copy of its own here. */
  const made = (): boolean => {
    const slide = v.item ? c.deck.slides.find((x) => x.id === v.item!.slideId) : undefined
    return !!slide && [...slide.beats.flatMap((b) => b.items), ...(slide.triggers ?? []).flatMap((t) => t.items)].some((i) => i.id === v.item!.itemId && i.use !== undefined)
  }
  /** The slide and the animation the view was opened from, as they are now. */
  const opened = (): { slide: Slide; item: ClipUse } | null => {
    const slide = v.item ? c.histRef.current.present.slides.find((x) => x.id === v.item!.slideId) : undefined
    const item = slide && [...slide.beats.flatMap((b) => b.items), ...(slide.triggers ?? []).flatMap((t) => t.items)].find((i) => i.id === v.item!.itemId)
    return slide && item ? { slide, item } : null
  }
  /** A plain Change's lanes, from its object before and after (as Edit's drawer showed them). */
  const autoLanes = (): ClipTrack[] | null => {
    const o = opened()
    if (!o) return null
    const ends = itemEnds(o.slide, o.item, st.from.slideId === o.slide.id ? st.from.click : 0)
    return changeLanes(ends.from, ends.to)
  }
  return {
    autoLanes,
    reach: () => {
      const clip = clipDef(v.id, c.deck)
      if (!clip) return { text: '', action: null }
      // A built-in clip is never changed: Make my own gives this animation a copy (PR 6; Edit asked in a dialog).
      if (!clip.custom) return { text: `${clip.name} is built in: its keys can't change here.`, action: v.item && !made() ? 'Make my own' : null }
      const n = plays()
      return n > 1 ? { text: `${clip.name} plays ${playsWords(c.deck, v.id)}. Changes apply to all.`, action: v.item && !made() ? 'Make a copy for this animation' : null } : { text: `${clip.name} plays only here.`, action: null }
    },
    onEdit: (_part, edits, label) => {
      const key = `clip:${v.id}:${Date.now()}`
      for (const e of edits) {
        if (e.op === 'params') {
          if (!execute('clips.update', { clipId: v.id, patch: { params: e.params } }, { key, label }).ok) return
        } else c.editClip(v.id, [e], label, key)
      }
      const clip = clipDef(v.id, c.histRef.current.present)
      if (clip && plays() > 1) setStatus({ kind: 'info', text: `Changed ${clip.name}. It plays ${playsWords(c.histRef.current.present, v.id)}.` })
    },
    onOwn: () => {
      if (!v.item) return
      const builtIn = !clipDef(v.id, c.deck)?.custom
      const key = `own:${v.item.itemId}:${Date.now()}`
      // A plain Change's copy starts with the lanes it showed, in the same undo step.
      const lanes = clipDef(v.id, c.deck)?.tracks === 'auto' ? autoLanes() : null
      const r = execute('clips.separate', { slideId: v.item.slideId, itemId: v.item.itemId }, { key, label: builtIn ? 'Make my own' : 'Make separate copy', stored: true })
      if (!r.ok) return
      if (lanes && !execute('clips.update', { clipId: r.result.clipId, patch: { tracks: lanes } }, { key, label: 'Make my own', stored: true }).ok) return
      setStudio((s) => (s && s.clip ? { ...s, clip: { ...s.clip, id: r.result.clipId } } : s))
      setStatus({ kind: 'info', text: `This animation now plays its own copy, ${clipDef(r.result.clipId, r.deck)?.name ?? 'a copy'}. Its keys change only here.` })
    },
    curves: studioCurves(c)
  }
}

/**
 * What the clip view is called: "Clip: Hop", or for a plain Change, which has no name of its own until a copy
 * exists, "Change: Agent", named after its object as Edit names it (design, PR 6).
 */
function clipViewName(c: AppCtx, st: StudioState): { title: string; name: string } {
  const clip = clipDef(st.clip!.id, c.deck)
  const cv = clipView(c.deck, st.clip!)
  const slide = cv?.from?.slide
  const obj = slide && cv?.item ? findObject(slide.components, cv.item.target) : null
  if (clip?.tracks === 'auto' && obj) return { title: `Change: ${c.objectName(obj)}`, name: `Change: ${c.objectName(obj)}` }
  return { title: `Clip: ${clip?.name ?? ''}`, name: clip?.name ?? '' }
}

/** The clip view's row in place of the module bar: the clip, where it plays, Preview with, Play, Back. */
function ClipBar({ c, st, play, length, sourceNumber, onBack }: { c: AppCtx; st: StudioState; play: Play; length: number; sourceNumber: number | null; onBack: () => void }): React.JSX.Element {
  const { deck, setStudio } = c
  const clip = clipDef(st.clip!.id, deck)
  // As the module bar does (design note 9, PR 5): narrower, the chip keeps "Used 2×" (the rest in its tooltip), then
  // Loop shows its icon only, then a long clip name is cut. Play and Back to slide N always show whole.
  const bar = useRef<HTMLElement>(null)
  const [fold, setFold] = useState(0)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth)
      setFold(0)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const where = clipWhere(deck, st.clip!.id)
  useLayoutEffect(() => {
    const el = bar.current
    if (el && fold < 3 && el.scrollWidth > el.clientWidth + 1) setFold(fold + 1)
  }, [fold, width, clip?.name, where, sourceNumber])
  const uses = usesOfClip(deck, st.clip!.id).length
  return (
    <header ref={bar} className="toolbar studio-modulebar" aria-label="Clip">
      <span className="studio-picker studio-picker-static" title={clipViewName(c, st).name}>
        <span className="studio-swatch" aria-hidden="true">
          <Icon of={Waypoints} size={11} />
        </span>
        <span className="studio-picker-name" style={fold >= 3 ? { maxWidth: 120 } : undefined}>{clipViewName(c, st).title}</span>
      </span>
      <span className={'studio-used' + (clip?.custom ? '' : ' read-only')} role="note">
        {/* A built-in clip is the same for everyone: nothing here changes it, so no count of uses (PR 6). */}
        {clip?.custom ? <span title={fold >= 1 ? `${where} · changes apply to all` : undefined}>{fold >= 1 ? `Used ${uses}×` : `${where} · changes apply to all`}</span> : <span>Built in</span>}
      </span>
      <span className="sep" />
      <div className="studio-seg" role="radiogroup" aria-label="Preview with">
        <button type="button" role="radio" aria-checked={!st.standIns && sourceNumber !== null} disabled={sourceNumber === null} onClick={() => setStudio((s) => (s ? { ...s, standIns: false } : s))}>
          {sourceNumber !== null ? `Slide ${sourceNumber}` : 'Slide'}
        </button>
        <button type="button" role="radio" aria-checked={st.standIns || sourceNumber === null} onClick={() => setStudio((s) => (s ? { ...s, standIns: true } : s))}>
          Stand-in
        </button>
      </div>
      <span className="spacer" />
      <Button icon={<Icon of={play.playing ? Pause : Play} size={16} />} tooltip={play.playing ? 'Pause' : 'Play'} shortcut="Space" onClick={() => play.setPlaying(!play.playing)} disabled={length === 0}>
        {play.playing ? 'Pause' : 'Play'}
      </Button>
      <Button icon={<Icon of={Repeat} size={16} />} selected={play.loop} tooltip="Play again from the start each time it ends" aria-label="Loop" className={fold >= 2 ? 'icon-only' : undefined} onClick={() => play.setLoop(!play.loop)}>
        {fold >= 2 ? null : 'Loop'}
      </Button>
      <span className="sep" />
      {st.clip?.back ? (
        <Button icon={<Icon of={ArrowLeft} size={16} />} onClick={onBack}>
          Back to {moduleDef(st.module, deck)?.name ?? 'the module'}
        </Button>
      ) : (
        <Button icon={<Icon of={ArrowLeft} size={16} />} onClick={c.leaveStudio}>
          Back to slide {st.from.slide + 1}
        </Button>
      )}
    </header>
  )
}

/** "Wipe in on Shows", for the status bar while a part is selected. */
function partLabel(c: AppCtx, st: StudioState): string {
  const def = moduleDef(st.module, c.deck)
  const p = st.part !== null ? def?.parts[st.part] : undefined
  if (!def || !p) return ''
  const clip = [...c.deck.clips].find((x) => x.id === p.clip)?.name ?? p.clip.replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase())
  const slot = def.slots.find((s) => s.name === p.slot)?.label ?? 'the other objects'
  return `${clip} on ${slot}`
}

/** The row in place of Edit's toolbar (spec A4c, 1): the module, its uses and Make a copy, Preview with, playing, Back. */
function ModuleBar({ c, st, play, length, useCount, sourceNumber }: { c: AppCtx; st: StudioState; play: Play; length: number; useCount: number; sourceNumber: number | null }): React.JSX.Element {
  const { deck, setStudio } = c
  const def = moduleDef(st.module, deck)!
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'modules' | 'speed' | 'more' } | null>(null)
  const builtIn = isBuiltIn(def)
  const copyLabel = st.viaUse && sourceNumber !== null ? `Make a copy for slide ${sourceNumber}` : 'Make a copy'
  const back = st.from.slide + 1
  const Icon0 = moduleIcon(def)
  const list = modulesList(deck)
  const items: MenuItem[] = [...list.own.map((m) => m.def), ...list.builtIn].map((m) => ({ label: m.name, onClick: () => c.showModule(m.id) }))
  // Design note 9: as the window narrows, these go into More, in this order: the "Preview with" label, speed, Loop,
  // To the start. Back to slide N and Play always show whole. Narrower still (the smallest page, 720 px), the chip
  // keeps "Used 3×" (the rest in its tooltip), a long module name is cut, "Slide 1 objects" reads "Slide 1" and
  // "Make a copy" reads "Copy" (its full name stays its accessible name).
  const bar = useRef<HTMLElement>(null)
  const [fold, setFold] = useState(0)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth)
      setFold(0)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = bar.current
    if (el && fold < 8 && el.scrollWidth > el.clientWidth + 1) setFold(fold + 1)
  }, [fold, width, def.name, sourceNumber, useCount])
  const more: MenuItem[] = [
    ...(fold >= 4 ? [{ label: 'To the start', disabled: length === 0, onClick: () => play.setMs(0) }] : []),
    ...(fold >= 3 ? [{ label: `Loop${play.loop ? '  ✓' : ''}`, onClick: () => play.setLoop(!play.loop) }] : []),
    ...(fold >= 2 ? [{ label: `Speed ${play.speed}×`, submenu: SPEEDS.map((sp) => ({ label: `${sp}×${sp === play.speed ? '  ✓' : ''}`, onClick: () => play.setSpeed(sp) })) }] : [])
  ]
  return (
    <header ref={bar} className="toolbar studio-modulebar" aria-label="Module">
      <button
        type="button"
        className="studio-picker"
        aria-haspopup="menu"
        aria-label={`Module: ${def.name}. Show another module`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left, y: r.bottom + 4, kind: 'modules' })
        }}
      >
        <span className="studio-swatch" aria-hidden="true">
          <Icon0 size={11} />
        </span>
        <span className="studio-picker-name" style={fold >= 6 ? { maxWidth: 90 } : undefined} title={def.name}>{def.name}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <span className={'studio-used' + (builtIn ? ' read-only' : '')} role="note">
        <span title={fold >= 5 && !builtIn ? usedWords(useCount) : undefined}>{builtIn ? (fold >= 5 ? 'Built in ·' : 'Built in, read only ·') : `${fold >= 5 ? usedWords(useCount).replace(' · changes apply to all', '') : usedWords(useCount)} ·`}</span>
        <button type="button" className="studio-link" aria-label={copyLabel} onClick={c.copyModule} title={builtIn ? 'A copy of your own can be changed. The built-in module stays as it is.' : 'A separate module, which changes on its own.'}>
          {fold >= 8 ? 'Copy' : copyLabel}
        </button>
      </span>
      <span className="sep" />
      {fold < 1 && <span className="studio-muted studio-small">Preview with</span>}
      <div className="studio-seg" role="radiogroup" aria-label="Preview with">
        <button type="button" role="radio" aria-checked={!st.standIns && st.source !== null} disabled={st.source === null} title={st.source === null ? 'No slide uses this module yet' : undefined} onClick={() => setStudio((s) => (s ? { ...s, standIns: false } : s))}>
          {st.source !== null && sourceNumber !== null ? `Slide ${sourceNumber}${fold >= 7 ? '' : ' objects'}` : fold >= 7 ? 'Slide' : 'Slide objects'}
        </button>
        <button type="button" role="radio" aria-checked={st.standIns || st.source === null} onClick={() => setStudio((s) => (s ? { ...s, standIns: true } : s))}>
          Stand-ins
        </button>
      </div>
      <span className="spacer" />
      {fold < 4 && <Button icon={<Icon of={SkipBack} size={16} />} tooltip="To the start" aria-label="To the start" className="icon-only" onClick={() => play.setMs(0)} disabled={length === 0} />}
      <Button icon={<Icon of={play.playing ? Pause : Play} size={16} />} tooltip={play.playing ? 'Pause' : 'Play'} shortcut="Space" onClick={() => play.setPlaying(!play.playing)} disabled={length === 0}>
        {play.playing ? 'Pause' : 'Play'}
      </Button>
      {fold < 3 && (
        <Button icon={<Icon of={Repeat} size={16} />} selected={play.loop} tooltip="Play again from the start each time it ends" onClick={() => play.setLoop(!play.loop)}>
          Loop
        </Button>
      )}
      {fold < 2 && (
      <Button
        aria-haspopup="menu"
        aria-label={`Speed ${play.speed}×`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left, y: r.bottom + 4, kind: 'speed' })
        }}
      >
        {play.speed}× <ChevronDown size={14} aria-hidden="true" />
      </Button>
      )}
      {more.length > 0 && (
        <Button
          icon={<Icon of={Ellipsis} size={16} />}
          aria-haspopup="menu"
          aria-label="More playing controls"
          tooltip="More"
          className="icon-only"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ x: r.left, y: r.bottom + 4, kind: 'more' })
          }}
        />
      )}
      <span className="sep" />
      <Button icon={<Icon of={ArrowLeft} size={16} />} onClick={c.leaveStudio}>
        Back to slide {back}
      </Button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.kind === 'modules' ? items : menu.kind === 'more' ? more : SPEEDS.map((s) => ({ label: `${s}×${s === play.speed ? '  ✓' : ''}`, onClick: () => play.setSpeed(s) }))}
          onClose={() => setMenu(null)}
        />
      )}
    </header>
  )
}

/** The left panel (spec A4c, 4): Modules (the presentation's own, then the built-in ones) and Curves. */
function ModuleList({ c, st }: { c: AppCtx; st: StudioState }): React.JSX.Element {
  const { deck, execute, showModule } = c
  const [tab, setTab] = useState<'modules' | 'curves'>('modules')
  const [query, setQuery] = useState('')
  const list = modulesList(deck)
  const q = query.trim().toLowerCase()
  const fits = (name: string, line: string): boolean => q === '' || `${name} ${line}`.toLowerCase().includes(q)
  const row = (def: { id: string; name: string }, line: string, uses: number | null): React.JSX.Element => {
    const full = moduleDef(def.id, deck)!
    const I = moduleIcon(full)
    // The clip view shows a clip, not a module: no module row is marked (PR 4, design).
    const on = def.id === st.module && !st.clip
    return (
      <li key={def.id}>
        <button type="button" className={'studio-module' + (on ? ' on' : '')} aria-current={on ? 'true' : undefined} onClick={() => (def.id !== st.module || st.clip) && showModule(def.id)}>
          <span className="studio-module-tile" aria-hidden="true">
            <I size={14} />
          </span>
          <span className="studio-module-text">
            <span className="studio-module-name">{def.name}</span>
            <span className="studio-module-line">{line}</span>
          </span>
          {uses !== null && uses > 0 && <span className="studio-module-n" aria-label={`used ${uses} times`}>{uses}×</span>}
        </button>
      </li>
    )
  }
  // Spec A4c 4: a curve clicked while an effect of one's own module is selected becomes that effect's curve.
  const shownDef = moduleDef(st.module, deck)
  const part = st.part !== null && shownDef && !isBuiltIn(shownDef) ? (shownDef as ModuleDef).parts[st.part] : undefined
  const canCurve = part !== undefined
  const curveTip = canCurve ? 'Use this curve for the selected effect' : 'Select an effect of a module of your own, then pick its curve here'
  const curveOn = (id: string): boolean | undefined => (part ? (part.ease ?? clipDef(part.clip, deck)?.ease) === id : undefined)
  const setCurve = (id: string): void => {
    if (!part || st.part === null) return
    c.editModule(setPart(shownDef as ModuleDef, st.part, { ease: id }), `Change curve of ${clipDef(part.clip, deck)?.name ?? 'the effect'}`)
  }
  const own = list.own.filter((m) => fits(m.def.name, moduleLine(m.def)))
  const builtIn = list.builtIn.filter((m) => fits(m.name, moduleLine(m)))
  return (
    <aside className="left-panel studio-left">
      <div className="left-head" role="tablist" aria-label="Studio panel">
        <button type="button" role="tab" aria-selected={tab === 'modules'} onClick={() => setTab('modules')}>
          Modules
        </button>
        <button type="button" role="tab" aria-selected={tab === 'curves'} onClick={() => setTab('curves')}>
          Curves
        </button>
      </div>
      {tab === 'modules' ? (
        <div className="studio-list">
          <label className="studio-search">
            <Icon of={Search} size={14} />
            <input type="text" aria-label="Search modules" placeholder="Search modules" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Escape' && setQuery(''))} />
          </label>
          <h3 className="studio-group">In this presentation</h3>
          {own.length > 0 ? <ul aria-label="In this presentation">{own.map((m) => row(m.def, moduleLine(m.def), m.uses))}</ul> : <p className="studio-none">{q ? 'None matches.' : 'None yet. Make a copy of a built-in one, or a new one.'}</p>}
          <h3 className="studio-group">Built in · read only</h3>
          {builtIn.length > 0 ? <ul aria-label="Built in">{builtIn.map((m) => row(m, moduleLine(m), null))}</ul> : <p className="studio-none">None matches.</p>}
          <button
            type="button"
            className="studio-add"
            onClick={() => {
              // An empty module: one slot, played on its click, with one part to start from (parts need at least one).
              const r = execute('modules.define', { def: { name: newModuleName(deck), category: 'enter', description: '', slots: [{ name: 'object', label: 'Object', many: true, optional: false }], knobs: [], start: { kind: 'step' }, parts: [{ slot: 'object', clip: 'fade-in', at: 0 }] } }, { label: 'New module', stored: true })
              if (r.ok) showModule(r.result.moduleId)
            }}
          >
            <Plus size={14} aria-hidden="true" />
            New module
          </button>
        </div>
      ) : (
        <div className="studio-list">
          <h3 className="studio-group">Built in</h3>
          <ul className="studio-curves" aria-label="Built-in curves">
            {(Object.keys(EASES) as EaseId[]).map((id) => (
              <li key={id}>
                <button type="button" className="studio-curve" aria-pressed={curveOn(id)} disabled={!canCurve} title={curveTip} onClick={() => setCurve(id)}>
                  <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true">
                    <path d={CURVE_PATHS[id]} />
                  </svg>
                  {EASES[id].name}
                </button>
              </li>
            ))}
          </ul>
          <h3 className="studio-group">In this presentation</h3>
          {deck.eases.length > 0 ? (
            <ul className="studio-curves" aria-label="Curves of this presentation">
              {deck.eases.map((e) => (
                <li key={e.id}>
                  <button type="button" className="studio-curve" aria-pressed={curveOn(e.id)} disabled={!canCurve} title={curveTip} onClick={() => setCurve(e.id)}>
                    <Icon of={Waypoints} size={14} />
                    {e.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="studio-none">None yet. Save one from a curve picker.</p>
          )}
        </div>
      )}
    </aside>
  )
}

/** The dock (spec A4c, 1): the rail says Selected: Effect and This module: Module; Versions stays as in Edit. */
function StudioDock({ c, st, rail: shownRail, keyPanel, values, sourceNumber, onShowOthers }: { c: AppCtx; st: StudioState; rail: StudioState['rail']; keyPanel: React.ReactNode; values: Record<string, unknown>; sourceNumber: number | null; onShowOthers: () => void }): React.JSX.Element {
  const { deck, dockOpen, dockTab, dockWidth, setDockOpen, setDockTab, setDockWidth, setDockDot, setStudio, saveState, latest, preview, pres, previewVersion, restoreVersion, saveVersionAsNew, backToCurrent } = c
  const def = moduleDef(st.module, deck)!
  const showing = dockOpen && dockTab === 'properties'
  const rail = (which: StudioState['rail'], label: string, name: string, icon: React.ReactNode, off: boolean): React.JSX.Element => (
    <Tooltip text={off ? (which === 'key' ? 'Select a key in the timeline' : 'Select an effect on the timeline') : label} side="left">
      <button
        type="button"
        role="tab"
        aria-label={label}
        aria-selected={showing && shownRail === which}
        disabled={off}
        onClick={() => {
          setDockOpen(true)
          setDockTab('properties')
          setDockDot(false)
          setStudio((s) => (s ? { ...s, rail: which } : s))
        }}
      >
        {icon}
        <span className="props-rail-name" aria-hidden="true">
          {name}
        </span>
      </button>
    </Tooltip>
  )
  return (
    <>
      <div className="rail-col">
        <div className="props-rail studio-rail" role="tablist" aria-orientation="vertical" aria-label="Studio panels">
          {st.clip ? (
            <div className="props-rail-group" role="group" aria-label="Selected">
              <div className="props-rail-title" aria-hidden="true">
                Selected
              </div>
              {rail('effect', 'Clip', 'Clip', <Icon of={Waypoints} size={18} />, false)}
              {rail('key', 'Key', 'Key', <Icon of={Diamond} size={18} />, !keyPanel)}
            </div>
          ) : (
            <>
              <div className="props-rail-group" role="group" aria-label="Selected">
                <div className="props-rail-title" aria-hidden="true">
                  Selected
                </div>
                {rail('effect', 'Effect', 'Effect', <Icon of={Waypoints} size={18} />, st.part === null)}
                {rail('key', 'Key', 'Key', <Icon of={Diamond} size={18} />, !keyPanel)}
              </div>
              <div className="props-rail-group" role="group" aria-label="This module">
                <div className="props-rail-title" aria-hidden="true">
                  This module
                </div>
                {rail('module', 'Module', 'Module', <Icon of={Shapes} size={18} />, false)}
              </div>
            </>
          )}
        </div>
      </div>
      <Dock
        tab={dockTab}
        folded={!dockOpen}
        width={dockWidth}
        onWidth={setDockWidth}
        propertiesDot={false}
        onClose={() => setDockOpen(false)}
        onTab={(t) => setDockTab(t)}
      >
        {dockTab === 'versions' ? (
          <VersionsPanel
            tick={`${saveState}:${latest}:${preview?.entry.file ?? ''}`}
            readOnly={!!pres?.readOnly}
            previewing={preview?.entry.file ?? null}
            onPreview={previewVersion}
            onRestore={restoreVersion}
            onSaveAsNew={saveVersionAsNew}
            onBack={backToCurrent}
          />
        ) : shownRail === 'key' && keyPanel ? (
          <div
            className="studio-panel studio-key-panel"
            tabIndex={-1}
            onKeyDownCapture={(e) => {
              // Esc in the key's panel (A4c PR 7): the field does what it does with Esc first, then the keyboard goes
              // back to the key, which stays selected. When something is open in the panel (the curve editor, a
              // curve's new name), Esc only closes it and the keyboard stays in the panel, on "Edit curve..."
              // (design on PR 128). A select's own list closes in the browser and sends no key to the page.
              if (e.key !== 'Escape') return
              const panel = e.currentTarget
              const edit = (): HTMLElement | null => panel.querySelector<HTMLElement>('.prop-curve-edit')
              const inside = e.target instanceof Element && e.target.closest('.curve-editor, .curve-actions') !== null
              if (inside) return void setTimeout(() => edit()?.focus({ preventScroll: true }), 0)
              const open = panel.querySelector<HTMLElement>('.prop-curve-edit[aria-expanded="true"]')
              if (open) {
                e.preventDefault()
                e.stopPropagation()
                open.click()
                return void setTimeout(() => edit()?.focus({ preventScroll: true }), 0)
              }
              const back = (): void => document.querySelector<HTMLElement>('.studio-timeline .tl-key[aria-pressed="true"]')?.focus({ preventScroll: true })
              setTimeout(() => setTimeout(back, 0), 0)
            }}
          >
            {keyPanel}
          </div>
        ) : st.clip ? (
          <ClipPanel
            deck={deck}
            clipId={st.clip.id}
            title={clipViewName(c, st).name}
            where={clipWhere(deck, st.clip.id)}
            onKnobs={(edits, label) => clipViewClip(c, st).onEdit(0, edits, label)}
            onRename={(name) => c.execute('clips.update', { clipId: st.clip!.id, patch: { name } }, { key: `clip-name:${st.clip!.id}`, label: 'Rename animation' }).ok}
            onLength={(ms) => {
              const r = c.execute('clips.update', { clipId: st.clip!.id, patch: { ms } }, { key: `clip-ms:${st.clip!.id}`, label: 'Change animation length' })
              // Like a key changed in the clip view: when it plays elsewhere too, the status line says where.
              const name = clipDef(st.clip!.id, r.ok ? r.deck : deck)?.name
              if (r.ok && name && clipPlays(r.deck, st.clip!.id) > 1) c.setStatus({ kind: 'info', text: `Changed ${name}. It plays ${playsWords(r.deck, st.clip!.id)}.` })
              return r.ok
            }}
          />
        ) : shownRail !== 'module' && st.part !== null ? (
          <EffectPanel deck={deck} def={def} part={st.part} values={values} onShowOthers={onShowOthers} onEdit={isBuiltIn(def) ? null : c.editModule} />
        ) : (
          <ModulePanel deck={deck} def={def} values={values} slideNumber={sourceNumber} onEdit={isBuiltIn(def) ? null : c.editModule} part={st.part} />
        )}
      </Dock>
    </>
  )
}
