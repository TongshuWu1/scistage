import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GripVertical, Play, Trash2 } from 'lucide-react'
import { CLIPS, clipDef, paramOf, type ClipDef, type ClipKind, type EaseId, type MotionLib } from '@core/clips'
import { appearsOn, clickCount, clipLabel, delayFor, drawnByPage, findObject, isVisibleAt, itemLength, leavesOn, startsOf } from '@core/motion'
import type { ClipUse, Component } from '@core/schema'
import { usesOfEase } from '@core/clipEdit'
import { toPlain } from '@core/richtext'
import { Icon, Tooltip } from '../../ui'
import type { PanelDef, PropsCtx } from '../types'
import { ColorField, CurveField, Hint, NumberField, Row, RowButton, SelectField, TextField } from '../widgets'

// The Animation tab (spec A1, 3.3). "This object" says when the selected object appears and leaves and
// what it does on the selected click; "On click N" is the build order of that click. Both only call
// the motion commands: the rules (one entrance, entrance before exit) live in core/motion.ts.

const clipsOf = (kind: ClipKind): ClipDef[] => CLIPS.filter((c) => c.kind === kind && !c.importOnly)
const seconds = (ms: number): number => Math.round(ms) / 1000
const TIME = { min: 0, max: 60, step: 0.1, decimals: 2 }

/** Every animation of the slide that plays on this object, with its click. */
function itemsFor(ctx: PropsCtx, id: string): { click: number; item: ClipUse }[] {
  return ctx.slide.beats.flatMap((b, i) => b.items.filter((x) => x.target === id).map((item) => ({ click: i + 1, item })))
}

/** Change one animation. Typing in one field is one undo step. */
function patchItem(ctx: PropsCtx, item: ClipUse, patch: Record<string, unknown>, field: string): void {
  ctx.execute('motion.update', { slideId: ctx.slide.id, itemId: item.id, patch }, { key: `motion:${item.id}:${field}` })
}

/** Another clip of the same kind: its own knobs, length and curve come with it. */
function setClip(ctx: PropsCtx, item: ClipUse, clip: string): void {
  patchItem(ctx, item, { clip, params: null, ms: null, ease: null }, 'clip')
}

/** The knobs of a clip (direction, distance, colour, times) and how long it takes. `prefix` keeps the labels of two effects apart. */
function Knobs({ ctx, item, prefix = '', of = '' }: { ctx: PropsCtx; item: ClipUse; prefix?: string; /** Whose knobs these are, for screen readers, when several effects are on screen: " of Reward". */ of?: string }): React.JSX.Element | null {
  const def = clipDef(item.clip, ctx.deck)
  if (!def) return null
  const set = (name: string, value: number | string): void => patchItem(ctx, item, { params: { ...item.params, [name]: value } }, `param:${name}`)
  // Appear and Disappear have nothing to tune.
  const timed = def.tracks === 'auto' || def.tracks.length > 0
  return (
    <>
      {def.params.map((p) => {
        const value = paramOf(def, item.params, p.name)
        const label = `${prefix}${p.label}`
        return (
          <Row key={p.name} label={label} keywords="animation effect knob">
            {p.type === 'choice' ? (
              <SelectField label={label + of} value={String(value)} options={p.choices ?? []} onChange={(v) => set(p.name, v)} />
            ) : p.type === 'text' ? (
              <TextField code label={label + of} value={String(value)} onChange={(v) => set(p.name, v.trim().split(/\s+/).filter(Boolean).join(' '))} />
            ) : p.type === 'color' ? (
              <ColorField label={label + of} value={String(value)} plainOnly onChange={(v) => set(p.name, v)} />
            ) : (
              <NumberField label={label + of} value={Number(value)} rules={{ min: p.min, max: p.max, step: 1 }} onChange={(v) => set(p.name, v)} />
            )}
          </Row>
        )
      })}
      {timed && (
        <Row label={`${prefix}Duration`} keywords="animation length time seconds how long">
          <NumberField label={`${prefix}Duration${of}`} value={seconds(item.ms ?? def.ms)} unit="s" rules={TIME} onChange={(v) => patchItem(ctx, item, { ms: Math.round(v * 1000) }, 'ms')} />
        </Row>
      )}
    </>
  )
}

/** When the selected objects appear and leave, how, and what they do on the selected click. */
export const objectMotionPanel: PanelDef = {
  id: 'animation.object',
  tab: 'animation',
  title: 'This object',
  when: (ctx) => ctx.items.length > 0,
  render: (ctx) => {
    if (ctx.inGroup) return <div className="prop-free"><Hint>A group is animated as one. Press Esc and select the group to animate it.</Hint></div>
    const ids = ctx.items.map((c) => c.id)
    const slideId = ctx.slide.id
    const one = ctx.items.length === 1 ? ctx.items[0]! : null
    /** Objects of an imported HTML slide: the page's CSS draws them, and places them when the slide is a flow layout. */
    const imported = ctx.items.some(drawnByPage)
    const inFlow = imported && ctx.slide.root?.arrange === 'flow'
    const on = ids.map((id) => appearsOn(ctx.slide, id))
    const off = ids.map((id) => leavesOn(ctx.slide, id))
    const same = <T,>(list: T[]): boolean => list.every((v) => v === list[0])
    const count = clickCount(ctx.slide)
    // Offer one more click than the slide uses now.
    const clicks = Array.from({ length: count + 1 }, (_, i) => i + 1)
    const enter = one ? itemsFor(ctx, one.id).find((f) => clipDef(f.item.clip, ctx.deck)?.kind === 'enter')?.item : undefined
    const exit = one ? itemsFor(ctx, one.id).find((f) => clipDef(f.item.clip, ctx.deck)?.kind === 'exit')?.item : undefined
    const click = ctx.click
    // What the selection does on the selected click, beside coming and going.
    const here = click > 0 ? ids.map((id) => ctx.slide.beats[click - 1]?.items.find((i) => i.target === id && clipDef(i.clip, ctx.deck)?.kind === 'emphasis')) : []
    const there = click > 0 && ids.every((id) => isVisibleAt(ctx.slide, id, click))
    const setEmphasis = (clip: string): void => {
      const key = `emphasis:${click}:${ids.join(',')}`
      ids.forEach((id, i) => {
        const old = here[i]
        if (clip === 'none') {
          if (old) ctx.execute('motion.remove', { slideId, itemId: old.id }, { key, label: 'Remove emphasis' })
        } else if (old) ctx.execute('motion.update', { slideId, itemId: old.id, patch: { clip, params: null, ms: null, ease: null } }, { key, label: 'Change emphasis' })
        else ctx.execute('motion.add', { slideId, click, item: { target: id, clip } }, { key, label: 'Add emphasis' })
      })
    }
    const emphasis = here.length > 0 && same(here.map((h) => h?.clip ?? 'none')) ? (here[0]?.clip ?? 'none') : null
    const firstLeave = Math.max(...on) + 1
    return (
      <>
        <Row label="Appears" keywords="appear on click step animation build enter">
          <SelectField
            label="Appears"
            value={same(on) ? String(on[0]) : null}
            options={[{ value: '0', label: 'With the slide' }, ...clicks.map((n) => ({ value: String(n), label: `On click ${n}` }))]}
            onChange={(v) => ctx.execute('motion.appearOn', { slideId, ids, click: Number(v) })}
          />
        </Row>
        {enter && (
          <>
            <Row label="Effect" keywords="enter animation fade fly zoom wipe draw how it appears">
              <SelectField label="Effect" value={enter.clip} options={clipsOf('enter').map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => setClip(ctx, enter, v)} />
            </Row>
            <Knobs ctx={ctx} item={enter} />
          </>
        )}
        <Row label="Leaves" keywords="exit disappear leave on click animation">
          <SelectField
            label="Leaves"
            value={same(off) ? String(off[0] ?? 'never') : null}
            options={[{ value: 'never', label: 'Never' }, ...clicks.filter((n) => n >= firstLeave).map((n) => ({ value: String(n), label: `On click ${n}` }))]}
            onChange={(v) => ctx.execute('motion.leaveOn', { slideId, ids, click: v === 'never' ? null : Number(v) })}
          />
        </Row>
        {exit && (
          <>
            <Row label="Leaves with" keywords="exit animation fade fly zoom how it leaves effect">
              <SelectField label="Leaves with" value={exit.clip} options={clipsOf('exit').map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => setClip(ctx, exit, v)} />
            </Row>
            <Knobs ctx={ctx} item={exit} prefix="Leaving: " />
          </>
        )}
        {click === 0 ? (
          <Hint>To make it move, change colour or draw attention on a click, pick that click under the slide first.</Hint>
        ) : !there ? (
          <Hint>{ctx.items.length === 1 ? 'It is' : 'They are'} not on the slide on click {click}, so nothing else can happen to {ctx.items.length === 1 ? 'it' : 'them'} then.</Hint>
        ) : (
          <>
            <Row label={`On click ${click}`} keywords="emphasis pulse flash spin shake attention add animation">
              <SelectField label={`Emphasis on click ${click}`} value={emphasis} options={[{ value: 'none', label: 'No emphasis' }, ...clipsOf('emphasis').map((c) => ({ value: c.id, label: c.name }))]} onChange={setEmphasis} />
            </Row>
            {!imported && <Hint>To change it on click {click}, move, resize or recolor it now. It will animate there on this click.</Hint>}
            {imported && !inFlow && <Hint>To change it on click {click}, move or resize it now. It will animate there on this click.</Hint>}
            {imported && <Hint>Color and see-through changes don't animate on imported elements yet.</Hint>}
          </>
        )}
      </>
    )
  }
}

/** The text at the right of a row: how long it takes, or when it starts after the click. */
const timeOf = (item: ClipUse, lib: MotionLib): string => (item.at > 0 ? `+${seconds(item.at).toFixed(2)}` : item.clip === 'classes' ? '' : `${seconds(itemLength(item, lib)).toFixed(2)} s`)

/** An imported object has no name of its own: its first words tell rows apart ("Q-table card"), else its kind. */
function wordsOfImported(c: Component): string {
  const text = (x: Component): string =>
    x.type === 'text' ? toPlain(x.props.content) : x.type === 'group' ? x.children.map(text).join(' ') : x.type === 'html' ? x.props.code.replace(/<[^>]*>/g, ' ') : ''
  const t = text(c).replace(/\s+/g, ' ').trim()
  return t.length > 28 ? t.slice(0, 27).trimEnd() + '…' : t
}

/** The name of what a row animates, such as "Pulse x2" for a pulse that plays twice. */
function clipName(item: ClipUse, lib: MotionLib): string {
  return clipLabel(item, lib)
}

/** The build order of the selected click: one row per animation, in the order they are listed and start. */
function BuildOrder({ ctx }: { ctx: PropsCtx }): React.JSX.Element {
  const click = ctx.click
  const slideId = ctx.slide.id
  const beat = ctx.slide.beats[click - 1]
  const items = beat?.items ?? []
  const [open, setOpen] = useState<string | null>(null)
  /** The row being dragged and the place it would land. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const selected = new Set(ctx.items.map((c) => c.id))
  // An imported object can be animated inside its group (spec I 8).
  const objectOf = (item: ClipUse): Component | undefined => findObject(ctx.slide.components, item.target) ?? undefined
  const move = (item: ClipUse, to: number): void => {
    const from = items.indexOf(item)
    const at = Math.max(0, Math.min(items.length - 1, to))
    if (at !== from) ctx.execute('motion.move', { slideId, itemId: item.id, toClick: click, toIndex: at }, { label: 'Reorder animations' })
  }
  /** The place in the list under the pointer. */
  const placeAt = (y: number): number => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(':scope > .ord-item > .ord') ?? [])]
    const i = rows.findIndex((r) => y < r.getBoundingClientRect().top + r.offsetHeight / 2)
    return i === -1 ? rows.length - 1 : i
  }
  // Stagger works on the rows of the selected objects when there are two or more, else on the whole click.
  const picked = items.filter((i) => selected.has(i.target))
  const staggered = picked.length >= 2 ? picked : items
  if (items.length === 0) {
    return (
      <div className="prop-free">
        <Hint>Nothing happens on click {click} yet. Draw something now and it appears on this click, or move or recolor an object that is already there.</Hint>
      </div>
    )
  }
  return (
    <div className="prop-free">
      <div className="ord-list" ref={list} role="list" aria-label={`Animations on click ${click}, in order`}>
        {items.map((item, index) => {
          const c = objectOf(item)
          const def = clipDef(item.clip, ctx.deck)
          const kind = c ? ctx.kind(c) : null
          const name = c?.name ?? ((c && drawnByPage(c) && wordsOfImported(c)) || kind?.label) ?? item.target
          const isOpen = open === item.id
          const starts = startsOf(beat!, index, ctx.deck)
          const timed = !!def && (def.tracks === 'auto' || def.tracks.length > 0)
          return (
            <div key={item.id} className="ord-item" role="listitem">
              <div className={'ord' + (selected.has(item.target) ? ' sel' : '') + (drag?.id === item.id ? ' dragging' : '') + (drag && drag.id !== item.id && drag.to === index ? ' drop' : '')} data-item={item.id}>
                <Tooltip text="Drag to change the order. Arrow keys move it too.">
                  <button
                    type="button"
                    className="ord-grip"
                    aria-label={`Move ${name}, ${clipName(item, ctx.deck)}`}
                    disabled={ctx.disabled}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return
                      e.currentTarget.setPointerCapture(e.pointerId)
                      setDrag({ id: item.id, to: index })
                    }}
                    onPointerMove={(e) => drag && setDrag({ id: item.id, to: placeAt(e.clientY) })}
                    onPointerUp={() => {
                      if (drag) move(item, drag.to)
                      setDrag(null)
                    }}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                      e.preventDefault()
                      e.stopPropagation()
                      move(item, index + (e.key === 'ArrowUp' ? -1 : 1))
                    }}
                  >
                    <GripVertical size={13} />
                  </button>
                </Tooltip>
                <span className="ord-n">{index + 1}</span>
                {/* The object's name on the first line, whole where it fits; the effect on a second, muted line, so neither hides the other. */}
                <button type="button" className="ord-name" title={`${name} · ${clipName(item, ctx.deck)}${timeOf(item, ctx.deck) ? `, ${timeOf(item, ctx.deck)}` : ''}. Click to select ${name}.`} onClick={() => ctx.select([item.target])}>
                  {kind && <Icon of={kind.icon} size={13} />}
                  <span className="ord-lines">
                    <span className="ord-obj">{name}</span>
                    <span className="ord-sep"> · </span>
                    <span className="ord-clip">{clipName(item, ctx.deck)}</span>
                  </span>
                </button>
                <span className="ord-time">{timeOf(item, ctx.deck)}</span>
                <button type="button" className="ord-more" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} the details of ${name}, ${clipName(item, ctx.deck)}`} onClick={() => setOpen(isOpen ? null : item.id)}>
                  {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
              </div>
              {isOpen && def && (
                <div className="ord-detail">
                  {item.clip === 'classes' ? (
                    <Hint>On this click the deck's own style changes, and the deck's transition plays. Imported from the HTML file.</Hint>
                  ) : def.kind === 'change' ? (
                    <Hint>It moves, resizes or recolors to how it looks on this click. To change where it ends, select click {click} and move or recolor it.</Hint>
                  ) : (
                    <Row label="Effect" keywords="clip animation kind">
                      <SelectField label={`Effect of ${name}`} value={item.clip} options={clipsOf(def.kind).map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => setClip(ctx, item, v)} />
                    </Row>
                  )}
                  <Knobs ctx={ctx} item={item} of={` of ${name}`} />
                  <Row label="Starts" keywords="delay with previous after previous timing when">
                    <SelectField
                      label={`Start of ${name}`}
                      value={starts}
                      options={[
                        { value: 'with', label: index === 0 ? 'On the click' : 'With previous' },
                        ...(index > 0 ? [{ value: 'after', label: 'After previous' }] : []),
                        { value: 'delay', label: 'After a delay' }
                      ]}
                      onChange={(v) => {
                        // "After a delay" starts from where it is now, or half a second in, and is then typed.
                        const at = v === 'delay' ? (starts === 'delay' ? item.at : item.at + 500) : delayFor(beat!, index, v as 'with' | 'after', ctx.deck)
                        patchItem(ctx, item, { at }, 'starts')
                      }}
                    />
                  </Row>
                  {starts === 'delay' && (
                    <Row label="Delay" keywords="start after seconds wait">
                      <NumberField label={`Delay of ${name}`} value={seconds(item.at)} unit="s" rules={TIME} onChange={(v) => patchItem(ctx, item, { at: Math.round(v * 1000) }, 'at')} />
                    </Row>
                  )}
                  {timed && (
                    <div className="ord-stack">
                      <span className="prop-label">Curve</span>
                      <CurveField
                        label={`Curve of ${name}`}
                        value={item.ease ?? def.ease}
                        lib={ctx.deck}
                        onChange={(v) => patchItem(ctx, item, { ease: v }, 'ease')}
                        mine={{
                          save: (curveName, bezier) => {
                            const r = ctx.execute('eases.save', { name: curveName, bezier }, { label: 'Save curve' })
                            return r.ok ? r.result.easeId : null
                          },
                          rename: (easeId, curveName) => ctx.execute('eases.rename', { easeId, name: curveName }).ok,
                          remove: (easeId) => void ctx.execute('eases.remove', { easeId }),
                          uses: (easeId) => usesOfEase(ctx.deck, easeId)
                        }}
                      />
                    </div>
                  )}
                  <div className="prop-row">
                    <RowButton
                      icon={Trash2}
                      onClick={() => {
                        setOpen(null)
                        ctx.execute('motion.remove', { slideId, itemId: item.id })
                      }}
                    >
                      Remove this animation
                    </RowButton>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="ord-actions">
        <RowButton
          title={staggered.length < 2 ? 'Needs two animations on this click' : picked.length >= 2 ? 'The animations of the selected objects start 0.1 s apart, in this order' : 'Every animation of this click starts 0.1 s after the one before'}
          disabled={staggered.length < 2}
          onClick={() => ctx.execute('motion.stagger', { slideId, itemIds: staggered.map((i) => i.id), gap: 100 })}
        >
          Stagger 0.1 s
        </RowButton>
        <RowButton icon={Play} title="Play this click on the slide" onClick={() => ctx.playClick(click)}>
          Play
        </RowButton>
      </div>
    </div>
  )
}

/** The build order of the click selected under the slide. */
export const buildOrderPanel: PanelDef = {
  id: 'animation.order',
  tab: 'animation',
  title: (ctx) => `On click ${ctx.click}`,
  when: (ctx) => ctx.click > 0,
  extra: (ctx) => {
    const n = ctx.slide.beats[ctx.click - 1]?.items.length ?? 0
    return <span className="ord-count">{n === 0 ? 'build order' : `${n} animation${n === 1 ? '' : 's'}`}</span>
  },
  render: (ctx) => <BuildOrder ctx={ctx} />
}
