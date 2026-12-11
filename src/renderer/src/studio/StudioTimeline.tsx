import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { clipDef, CLIPS, type ClipTrack } from '@core/clips'
import { itemLength } from '@core/motion'
import type { AnyModule } from '@core/modules'
import type { Deck, ModuleDef } from '@core/schema'
import { ContextMenu, type MenuItem } from '../ui'
import { addPart, removePart, setPart } from './edit'
import type { OnEdit } from './StudioPanels'
import { allLanes, choiceLanesToAdd, clipMoment, firstKeyOf, inSeconds, LANE_NAMES, lanesToAdd, tickLabel, tickStep, timesOf, whenLabel, whenOptions } from '@core/timeline'
import { barWords, emptyLaneWords, foldedLine, lanesOf, partItem, partKnobs, partName, partSpan, slotColour, timelineWords, type Preview } from './model'
import { KeyLane, sameLane, type CopiedKey, type KeyAt } from '../components/KeyLane'
import { KeyPanel } from '../components/KeyPanel'
import type { ClipEdit } from '../components/Timeline'
import type { MyCurves } from '../properties/widgets'
import type { ClipUse } from '@core/schema'

/**
 * Inside a clip (A4c PR 3): the keys of the clip a part plays. onEdit changes the clip; reach says, over the lanes,
 * how far a change goes, with an action (onOwn) that gives the part or animation a clip of its own first.
 */
export interface ClipHandlers {
  onEdit: (part: number, edits: ClipEdit[], label: string) => void
  onOwn: (part: number) => void
  reach: (part: number) => { text: string; action: string | null }
  curves: MyCurves
  /** From a module: show this part's own clip in the clip view (PR 5). Left out in the clip view itself. */
  openClip?: (part: number) => void
  /** A plain Change has no lanes of its own: the lanes it would start with, from the object before and after (clip view, PR 6). Read only. */
  autoLanes?: (part: number) => ClipTrack[] | null
}

/** The names column. */
const NAMES = 210
/** Room at both ends of the time area. */
const PAD = 10

/**
 * The Studio's timeline (spec A4c, 6): one lane per part, grouped by slot, with the slot's colour dot and name on
 * its first lane. Parts whose "plays when" does not match the previewed values fold into one line. A4c part 1
 * shows it: bars are picked, not dragged, and the ruler moves the playhead.
 */
export function StudioTimeline(props: {
  deck: Deck
  def: AnyModule
  preview: Preview
  values: Record<string, unknown>
  ms: number
  onMs: (ms: number) => void
  part: number | null
  onPart: (part: number | null) => void
  unfold: boolean
  onUnfold: () => void
  /** A module of one's own: bars drag, keys move and delete them, "+ Effect" adds one (A4c part 2). */
  onEdit: OnEdit | null
  onStatus: (text: string) => void
  /**
   * Inside a clip (A4c PR 3), for a module of one's own: the keys of the clip a part plays. onEdit changes an own
   * clip; onOwn gives the part a clip of its own first (a copy: of a built-in one, or of an own one that plays elsewhere).
   */
  clip: ClipHandlers | null
  /** The clip view (design answer 3): its one effect is picked and its keys are open from the start. */
  keysFirst?: boolean
  /** The part whose keys are open, or null: the Studio records into its clip (A4c PR 4). */
  onOpenPart?: (part: number | null) => void
}): React.JSX.Element {
  const own = props.onEdit ? (props.def as ModuleDef) : null
  const edit: OnEdit = props.onEdit ?? (() => false)
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null)
  /** "+ Lane": the lanes the open clip can get, under its button (as the Edit drawer's Lane). */
  const [laneMenu, setLaneMenu] = useState<{ x: number; y: number } | null>(null)
  /** After a pick in "+ Lane"'s menu the keyboard goes back to it, or to Keys when no lane is left to add (PR 6). */
  const refocus = useRefocus()
  /** The keyboard moved in the timeline last (the ring shows), not the mouse (design note 3). */
  const [kb, setKb] = useState(false)
  /** The bar being dragged: what moves, from where. */
  const drag = useRef<{ part: number; what: 'body' | 'end'; x: number; at: number; ms: number; key: string; moved: boolean } | null>(null)
  const { deck, def, preview, values, ms, part } = props
  const { lanes, folded } = lanesOf(def, values, props.unfold)
  /** Keys shown: the clip of the selected part is open below its bar (it follows the selection), with the selected key. */
  const [keysOn, setKeysOn] = useState(props.keysFirst === true)
  const [keySel, setKeySel] = useState<KeyAt | null>(null)
  const copied = useRef<CopiedKey>(null)
  const openPart = props.clip && keysOn && part !== null && def.parts[part] ? part : null
  const onOpenPart = props.onOpenPart
  useEffect(() => onOpenPart?.(openPart), [openPart, onOpenPart])
  const lastPart = useRef(part)
  if (lastPart.current !== part) {
    lastPart.current = part
    if (keySel) setKeySel(null)
  }
  const toggleOpen = (p: number, on = !(keysOn && part === p)): void => {
    if (!props.clip) return
    setKeySel(null)
    setKeysOn(on)
    props.onPart(p)
  }
  const fold = props.unfold ? null : foldedLine(def, folded)
  const area = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  // Fit: the whole module in the time area, with a little room after its end.
  const total = Math.max(preview.length, 100) * 1.25
  const span = Math.max(50, width - NAMES - 2 * PAD)
  const scale = span / total
  const x = (t: number): number => NAMES + PAD + t * scale
  const step = tickStep(scale)
  const ticks: number[] = []
  // Design note 2: labels are never cut, so a tick whose label would pass the right edge is left out.
  for (let t = 0; t <= total; t += step) if (x(t) + 8 * tickLabel(t).length + 6 <= width) ticks.push(t)
  const fromX = (clientX: number): number => {
    const r = area.current!.getBoundingClientRect()
    return Math.max(0, Math.min(preview.length, (clientX - r.left - NAMES - PAD) / scale))
  }
  const bars = lanes.filter((l) => l.part !== null).map((l) => l.part!)
  const moveSel = (d: number): void => {
    if (bars.length === 0) return
    const at = part === null ? -1 : bars.indexOf(part)
    const next = bars[Math.max(0, Math.min(bars.length - 1, at === -1 ? 0 : at + d))]
    if (next !== undefined) props.onPart(next)
  }
  return (
    <section className="studio-timeline" aria-label="Timeline" data-keys={props.clip && keysOn ? 'open' : undefined}>
      <div className="studio-tl-head">
        <b>Timeline</b>
        <span className="studio-muted">{timelineWords(def)}</span>
        {own && (
          <button
            type="button"
            className="studio-tl-add"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setAdding({ x: r.left, y: r.bottom + 4 })
            }}
          >
            <Plus size={14} aria-hidden="true" />
            Effect
          </button>
        )}
        {props.clip && (
          <button type="button" className="studio-tl-keys" aria-pressed={openPart !== null} disabled={part === null} title="The keys of the selected effect's clip (Enter)" onClick={() => toggleOpen(part!)}>
            Keys
          </button>
        )}
        {(() => {
          // "+ Lane" beside Keys (PR 5): for the open clip when it is the presentation's own and has lanes.
          const cdef = openPart !== null ? clipDef(partItem(def, openPart, preview, values).clip, deck) : undefined
          if (!cdef || !cdef.custom || cdef.tracks === 'auto' || lanesToAdd(cdef).length + choiceLanesToAdd(cdef).length === 0) return null
          return (
            <button
              type="button"
              className="studio-tl-add studio-tl-lane"
              aria-haspopup="menu"
              aria-expanded={laneMenu !== null}
              title="Animate one more thing: a lane for its place, size, turn, see-through or a color"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setLaneMenu(laneMenu ? null : { x: r.left, y: r.bottom + 4 })
              }}
            >
              <Plus size={14} aria-hidden="true" />
              Lane
            </button>
          )
        })()}
      </div>
      {laneMenu && openPart !== null && props.clip && (() => {
        const backToLane = (): void => refocus(() => document.querySelector<HTMLElement>('.studio-timeline .studio-tl-lane') ?? document.querySelector<HTMLElement>('.studio-timeline .studio-tl-keys'))
        const cdef = clipDef(partItem(def, openPart, preview, values).clip, deck)
        if (!cdef) return null
        const c = props.clip
        return (
          <ContextMenu
            x={laneMenu.x}
            y={laneMenu.y}
            items={[
              ...lanesToAdd(cdef).map((prop) => ({ label: LANE_NAMES[prop], onClick: () => (backToLane(), c.onEdit(openPart, [{ op: 'set' as const, prop, ...firstKeyOf(cdef.kind) }], 'Add lane')) })),
              // For a property that already has lanes for some choices of a knob: one for a choice that has none yet.
              ...choiceLanesToAdd(cdef).map((l, n) => ({ label: l.label, separatorBefore: n === 0, onClick: () => (backToLane(), c.onEdit(openPart, [{ op: 'set' as const, prop: l.prop, when: l.when, ...firstKeyOf(cdef.kind) }], 'Add lane')) }))
            ]}
            onClose={() => setLaneMenu(null)}
          />
        )
      })()}
      {adding && own && (
        <ContextMenu
          x={adding.x}
          y={adding.y}
          items={clipMenu(deck, (clip) => {
            // On the selected effect's slot, else the first slot (or the other objects for a module without slots).
            const slot = (part !== null ? def.parts[part]?.slot : undefined) ?? def.slots[0]?.name ?? def.parts[0]!.slot
            if (edit(addPart(own, slot, clip, deck), 'Add effect')) props.onPart(own.parts.length)
          })}
          onClose={() => setAdding(null)}
        />
      )}
      <div className="studio-tl-body">
      <div
        ref={area}
        className={'studio-tl-rows' + (kb ? ' kb' : '')}
        onPointerDownCapture={() => setKb(false)}
        onKeyDownCapture={(e) => e.key !== ' ' && setKb(true)}
        role="listbox"
        aria-label="Effects of the module"
        tabIndex={0}
        aria-activedescendant={part !== null ? `studio-bar-${part}` : undefined}
        onKeyDown={(e) => {
          if (own && part !== null && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            // Alt+Left/Right: the selected bar earlier or later by 10 ms, 100 ms with Shift (spec A4c 10).
            const p = def.parts[part]
            if (p) edit(setPart(own, part, { at: Math.max(0, p.at + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 100 : 10)) }), `Move ${partName(def, part, deck)}`, `nudge:${def.id}:${part}`)
          } else if (own && part !== null && (e.key === 'Delete' || e.key === 'Backspace')) {
            const name = partName(def, part, deck)
            if (edit(removePart(own, part), `Delete ${name}`)) {
              props.onPart(null)
              props.onStatus(`Deleted ${name}. Ctrl+Z brings it back.`)
            }
          } else if (props.clip && part !== null && e.key === 'Enter' && e.target === e.currentTarget) {
            toggleOpen(part)
          } else if (e.altKey) return
          else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') moveSel(1)
          else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') moveSel(-1)
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <div
          className="studio-tl-ruler"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            props.onMs(fromX(e.clientX))
          }}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && props.onMs(fromX(e.clientX))}
        >
          <span className="studio-tl-name studio-tl-total studio-muted" title={`${def.name} · ${inSeconds(preview.length)}`}>
            <span className="studio-tl-total-name">{def.name}</span>
            <span className="studio-tl-total-len">{` · ${inSeconds(preview.length)}`}</span>
          </span>
          {ticks.map((t) => (
            <span key={t} className="studio-tick" style={{ left: x(t) }}>
              {tickLabel(t)}
            </span>
          ))}
          <span className="studio-ph-label" style={{ left: x(ms) }}>
            {inSeconds(ms)}
          </span>
        </div>
        {lanes.map((l) => {
          const name = (
            <span className="studio-tl-name">
              {l.first && <i className="studio-dot" style={l.colour !== null ? { ['--slot' as string]: slotColour(l.colour) } : undefined} aria-hidden="true" />}
              <span className={l.first ? '' : 'studio-muted'}>{l.label}</span>
              {l.part !== null && def.parts[l.part]?.when && <span className="studio-cond">{whenWords(def, l.part)}</span>}
            </span>
          )
          if (l.part === null)
            return (
              <div key={l.key} className="studio-lane empty">
                {name}
                <span className="studio-lane-note" style={{ left: x(0) }}>
                  {emptyLaneWords(def, l.slot)}
                </span>
              </div>
            )
          const p = l.part
          const s = partSpan(def, p, preview, deck)
          const pills = partKnobs(def, p)
          const label = partName(def, p, deck)
          const bar = barWords(def, p, deck)
          return (
            <Fragment key={l.key}>
            <div className="studio-lane">
              {name}
              <div
                id={`studio-bar-${p}`}
                role="option"
                aria-selected={part === p}
                aria-label={`${label} on ${l.label}${l.off ? ' (plays on other slides)' : ''}`}
                className={'studio-bar' + (part === p ? ' sel' : '') + (l.off ? ' off' : '')}
                style={{ left: x(s.at), width: Math.max(12, s.ms * scale) }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  props.onPart(p)
                  const q = def.parts[p]
                  if (!own || !q) return
                  const r = e.currentTarget.getBoundingClientRect()
                  // An 8 px grab zone at the end changes the length (spec A4c S1); a knob's length has none (C2).
                  const atEnd = r.right - e.clientX <= 8
                  if (atEnd && typeof q.ms === 'object') {
                    props.onStatus(`Length comes from the ${knobLabel(def, q.ms)} knob. Pick a fixed length in Properties to drag it.`)
                    return
                  }
                  e.currentTarget.setPointerCapture(e.pointerId)
                  drag.current = { part: p, what: atEnd ? 'end' : 'body', x: e.clientX, at: q.at, ms: s.ms, key: `drag:${def.id}:${p}:${Date.now()}`, moved: false }
                }}
                onPointerMove={(e) => {
                  const d = drag.current
                  if (!d || !own || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                  const dt = Math.round((e.clientX - d.x) / scale / 10) * 10
                  if (!d.moved && Math.abs(e.clientX - d.x) < 3) return
                  d.moved = true
                  const name = partName(def, d.part, deck)
                  if (d.what === 'body') edit(setPart(own, d.part, { at: Math.max(0, d.at + dt) }), `Move ${name}`, d.key)
                  else edit(setPart(own, d.part, { ms: Math.max(0, d.ms + dt) }), `Change length of ${name}`, d.key)
                }}
                onPointerUp={() => (drag.current = null)}
                onPointerCancel={() => (drag.current = null)}
                onDoubleClick={() => toggleOpen(p, true)}
              >
                {own && typeof def.parts[p]?.ms !== 'object' && <span className="studio-bar-end" aria-hidden="true" />}
                <span className="studio-bar-name">{bar.text}</span>
                {(bar.pill ? [bar.pill, ...pills.filter((x) => x !== bar.pill)] : pills).map((k) => (
                  <span key={k} className="studio-pill">
                    {k}
                  </span>
                ))}
              </div>
            </div>
            {openPart === p && props.clip && <ClipLanes deck={deck} part={p} item={partItem(def, p, preview, values)} x={x} scale={scale} ms={ms} keySel={keySel} onKeySel={setKeySel} copied={copied} clip={props.clip} />}
            </Fragment>
          )
        })}
        {fold && (
          <div className="studio-lane fold">
            <span className="studio-tl-name" />
            <span className="studio-fold-note" style={{ marginLeft: x(0) }}>
              {fold}{' '}
              <button type="button" className="studio-link" onClick={props.onUnfold}>
                Show them
              </button>
            </span>
          </div>
        )}
        <div className="studio-ph" style={{ left: x(ms) }} aria-hidden="true" />
      </div>
      {openPart !== null && props.clip && keySel && (() => {
        const item = partItem(def, openPart, preview, values)
        const cdef = clipDef(item.clip, deck)
        const track = cdef && cdef.tracks !== 'auto' ? cdef.tracks.find((t) => sameLane(t, keySel)) : undefined
        const index = track ? track.keys.findIndex((k) => k.t === keySel.t) : -1
        if (!cdef || !track || index < 0) return null
        const c = props.clip
        return <KeyPanel item={item} def={cdef} track={track} index={index} lib={deck} disabled={!cdef.custom} curves={c.curves} makeKnob onEdit={(edits, label) => c.onEdit(openPart, edits, label)} />
      })()}
      </div>
    </section>
  )
}

/**
 * The lanes of the clip a part plays, under its bar (A4c PR 3): first one line that says how far a change reaches
 * (the clip may play in other effects, modules and slide animations) or that a built-in clip needs a copy first.
 */
function ClipLanes(props: {
  deck: Deck
  part: number
  item: ClipUse
  x: (t: number) => number
  scale: number
  ms: number
  keySel: KeyAt | null
  onKeySel: (k: KeyAt | null) => void
  copied: React.MutableRefObject<CopiedKey>
  clip: ClipHandlers
}): React.JSX.Element | null {
  const { deck, part, item, x, scale } = props
  const [otherOpen, setOtherOpen] = useState(false)
  /** The tag of a lane was pressed: the list of when it can play. */
  const [whenMenu, setWhenMenu] = useState<{ x: number; y: number; track: ClipTrack } | null>(null)
  /** After a pick in a tag's menu the keyboard goes back to that lane's tag, drawn again for its new choice (PR 6). */
  const refocus = useRefocus()
  const found = clipDef(item.clip, deck)
  const auto = found?.tracks === 'auto' ? (props.clip.autoLanes?.(part) ?? null) : null
  // A plain Change shows the lanes its own version would start with, read only (as Edit's drawer did).
  const cdef = found && auto ? { ...found, tracks: auto } : found
  if (!cdef) return null
  const mine = cdef.custom === true && !auto
  const len = itemLength(item, deck) / timesOf(item, deck)
  const lanes = allLanes(cdef, item)
  const reach = props.clip.reach(part)
  // As in the Edit drawer: lanes for other choices of a knob come after, dimmed; more than three fold under one row.
  const playing = (lanes ?? []).filter((l) => l.plays)
  const other = (lanes ?? []).filter((l) => !l.plays)
  const rows: ({ track: ClipTrack; plays: boolean } | { fold: number })[] = other.length > 3 ? [...playing, { fold: other.length }, ...(otherOpen ? other : [])] : [...playing, ...other]
  const tagged = cdef.params.some((p) => p.type === 'choice')
  return (
    <>
      <div className="studio-lane studio-reach" data-testid="clip-reach">
        <span className="studio-tl-name studio-muted">{cdef.name}</span>
        <span className="studio-lane-note studio-reach-note" style={{ marginLeft: x(0) }}>
          {reach.text}
          {reach.action && (
            <button type="button" className="studio-link" onClick={() => props.clip.onOwn(part)}>
              {reach.action}
            </button>
          )}
          {mine && props.clip.openClip && (
            <button type="button" className="studio-link" title="Show this clip on its own: its name, its knobs and its keys" onClick={() => props.clip.openClip!(part)}>
              Open clip
            </button>
          )}
        </span>
      </div>
      {auto && auto.length === 0 ? (
        <div className="studio-lane studio-keylane-none">
          <span className="studio-tl-name" />
          <span className="studio-lane-note" style={{ left: x(0) }}>
            Nothing changes on this object yet that keys can shape. Move, resize or recolor it on its slide.
          </span>
        </div>
      ) : lanes === null ? (
        <div className="studio-lane studio-keylane-none">
          <span className="studio-tl-name" />
          <span className="studio-lane-note" style={{ left: x(0) }}>
            A plain Change works out by itself what changes, so it has no keys. Make my own to shape it with keys.
          </span>
        </div>
      ) : (
        rows.map((row, n) =>
          'fold' in row ? (
            <div key="fold" className="studio-lane studio-keyrow studio-fold-lanes">
              <button type="button" className="studio-tl-name studio-fold-btn" aria-expanded={otherOpen} title="The lanes that play for the other choices of a knob" onClick={() => setOtherOpen(!otherOpen)}>
                {otherOpen ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
                <span>Other choices ({row.fold})</span>
              </button>
            </div>
          ) : (() => {
          const { track, plays } = row
          return (
          <div key={`${track.prop}:${track.when?.is ?? ''}:${n}`} className={'studio-lane studio-keyrow' + (plays ? '' : ' dim')} data-lane={track.prop}>
            <span className="studio-tl-name">
              <span>{LANE_NAMES[track.prop]}{plays ? '' : track.when ? ` · ${whenLabel(cdef, track.when)}` : ''}</span>
              {tagged && plays && (
                <button
                  type="button"
                  className={'tl-when' + (track.when ? ' choice' : '')}
                  disabled={!mine}
                  aria-haspopup="menu"
                  aria-label={`${LANE_NAMES[track.prop]} plays: ${whenLabel(cdef, track.when)}`}
                  title="When this lane plays"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setWhenMenu({ x: r.left, y: r.bottom + 4, track })
                  }}
                >
                  <span>{whenLabel(cdef, track.when)}</span>
                </button>
              )}
            </span>
            <KeyLane
              def={cdef}
              track={track}
              left={x(item.at)}
              span={Math.max(10, len * scale)}
              plays={plays}
              disabled={!mine}
              sel={props.keySel}
              onSelect={props.onKeySel}
              onEdit={(edits, label) => props.clip.onEdit(part, edits, label)}
              copied={props.copied}
              pasteAt={clipMoment(props.ms, item.at, len)}
            />
          </div>
          )
          })()
        )
      )}
      {whenMenu && (() => {
        const { options, hidden } = whenOptions(cdef, whenMenu.track)
        return (
          <ContextMenu
            x={whenMenu.x}
            y={whenMenu.y}
            items={options.map((o, n) => ({
              label: o.group ? `${o.group} ${o.label}` : o.label,
              icon: o.on ? <Check size={13} aria-hidden /> : <span style={{ width: 13 }} />,
              separatorBefore: o.group !== null && options[n - 1]?.group !== o.group,
              onClick: () => {
                if (o.on) return
                const label = `${LANE_NAMES[whenMenu.track.prop]} plays: ${whenLabel(cdef, o.when ?? undefined)}`
                refocus(() => [...(document.querySelectorAll<HTMLElement>('.studio-timeline .tl-when'))].find((b) => b.getAttribute('aria-label') === label))
                props.clip.onEdit(part, [{ op: 'when', prop: whenMenu.track.prop, from: whenMenu.track.when ?? null, to: o.when }], 'Change when a lane plays')
                props.onKeySel(null)
              }
            }))}
            footer={hidden ? <span className="tl-when-note">{hidden}.</span> : undefined}
            onClose={() => setWhenMenu(null)}
          />
        )
      })()}
    </>
  )
}

/** "Effect = Wipe": the knob and the value a part plays for. */
function whenWords(def: AnyModule, i: number): string {
  const w = def.parts[i]?.when
  if (!w) return ''
  const k = def.knobs.find((x) => x.name === w.knob)
  return `${k?.label ?? w.knob} = ${k?.choices?.find((c) => c.value === w.is)?.label ?? w.is}`
}

const KIND_GROUPS: [string, string][] = [['enter', 'Comes in'], ['exit', 'Goes out'], ['emphasis', 'Attention'], ['change', 'Change']]

/** "+ Effect": the clips by group, built-in then the presentation's own. */
function clipMenu(deck: Deck, pick: (clip: string) => void): MenuItem[] {
  const all = [...CLIPS.filter((c) => !c.importOnly), ...deck.clips]
  return KIND_GROUPS.map(([kind, group]) => ({ label: group, submenu: all.filter((c) => c.kind === kind).map((c) => ({ label: c.name, onClick: () => pick(c.id) })) })).filter((g) => g.submenu.length > 0)
}

/** The label of the knob a value reads. */
function knobLabel(def: AnyModule, v: { $knob: string }): string {
  return def.knobs.find((k) => k.name === v.$knob)?.label ?? v.$knob
}

/**
 * Give the keyboard to an element found after the next draw (PR 6, design item 9): a menu gives it back to what
 * opened it, but a pick can draw that button again, or take it away.
 */
function useRefocus(): (find: () => HTMLElement | null | undefined) => void {
  const next = useRef<(() => HTMLElement | null | undefined) | null>(null)
  useLayoutEffect(() => {
    const find = next.current
    if (!find) return
    next.current = null
    find()?.focus({ preventScroll: true })
  })
  return (find) => {
    next.current = find
  }
}
