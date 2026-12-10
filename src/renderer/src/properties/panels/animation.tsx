import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GripVertical, Play, Plus, Shapes, Trash2 } from 'lucide-react'
import { MODULES_ON } from '../../features'
import { CLIPS, clipDef, paramOf, type ClipDef, type ClipKind, type EaseId, type MotionLib } from '@core/clips'
import { appearsOn, clickCount, clipLabel, delayFor, drawnByPage, findObject, isVisibleAt, itemLength, leavesOn, startsOf } from '@core/motion'
import type { ClickTrigger, ClipUse, Component, OpenTrigger } from '@core/schema'
import { usesOfEase } from '@core/clipEdit'
import { toPlain } from '@core/richtext'
import { clickTrigger, openTrigger } from '@core/triggers'
import { madeBy } from '@core/modules'
import { Icon, Tooltip } from '../../ui'
import { ParagraphsAppear } from './text'
import type { PanelDef, PropsCtx } from '../types'
import { ChoiceField, ColorField, CurveField, Hint, NumberField, Row, RowButton, SelectField, TextField } from '../widgets'

// The Animation tab (spec A1, 3.3). "This object" says when the selected object appears and leaves and
// what it does on the selected click; "On click N" is the build order of that click. Both only call
// the motion commands: the rules (one entrance, entrance before exit) live in core/motion.ts.

const clipsOf = (kind: ClipKind): ClipDef[] => CLIPS.filter((c) => c.kind === kind && !c.importOnly && (!c.withModules || MODULES_ON))
/** The effects of a kind for a list: the built-in ones, then the presentation's own under "My animations". */
const effectsOf = (kind: ClipKind, lib: MotionLib): { value: string; label: string; group?: string }[] => [
  ...clipsOf(kind).map((c) => ({ value: c.id, label: c.name })),
  ...lib.clips.filter((c) => c.kind === kind).map((c) => ({ value: c.id, label: c.name, group: 'My animations' }))
]
/** A click in the Appears and Leaves lists: the one after the last makes a new click, and says so (W18.6). */
const clickWords = (n: number, count: number): string => (n > count ? `On a new click (${n})` : `On click ${n}`)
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

/** The knobs of a clip (direction, distance, color, times) and how long it takes. `prefix` keeps the labels of two effects apart. */
function Knobs({ ctx, item, prefix = '', of = '', onPatch = (i, patch, field) => patchItem(ctx, i, patch, field) }: { ctx: PropsCtx; item: ClipUse; prefix?: string; /** Whose knobs these are, for screen readers, when several effects are on screen: " of Reward". */ of?: string; /** How a change is made: a click step's command by default, a trigger's in its list. */ onPatch?: ListOps['patch'] }): React.JSX.Element | null {
  const def = clipDef(item.clip, ctx.deck)
  if (!def) return null
  const set = (name: string, value: number | string): void => onPatch(item, { params: { ...item.params, [name]: value } }, `param:${name}`)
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
          <NumberField label={`${prefix}Duration${of}`} value={seconds(item.ms ?? def.ms)} unit="s" rules={TIME} onChange={(v) => onPatch(item, { ms: Math.round(v * 1000) }, 'ms')} />
        </Row>
      )}
    </>
  )
}

/**
 * The entrance (or exit) of an object that a module makes, in a click or a trigger: the module, and the line that
 * says when and how, in the same words as the use ("On click 1 with Fade in, 0.5 s"; "When Card is clicked, with
 * Wipe in, 0.4 s"). Edit shows it read only (design, Dec 10): nothing is offered that would be refused.
 */
function madeMotion(ctx: PropsCtx, id: string, kind: 'enter' | 'exit'): { name: string; words: string } | null {
  const isKind = (i: ClipUse): boolean => i.target === id && i.use !== undefined && clipDef(i.clip, ctx.deck)?.kind === kind
  const how = (i: ClipUse): string => `with ${clipName(i, ctx.deck)}${itemLength(i, ctx.deck) > 0 ? `, ${secs(itemLength(i, ctx.deck))}` : ''}`
  for (const [n, b] of ctx.slide.beats.entries()) {
    const i = b.items.find(isKind)
    const m = i && madeBy(ctx.slide, i, ctx.deck)
    if (i && m) return { name: m.name, words: `On click ${n + 1} ${how(i)}` }
  }
  for (const t of ctx.slide.triggers ?? []) {
    const i = t.items.find(isKind)
    const m = i && madeBy(ctx.slide, i, ctx.deck)
    if (i && m) return { name: m.name, words: `${'open' in t.on ? 'When the slide opens' : `When ${nameOf(ctx, t.on.click)} is clicked`}, ${how(i)}` }
  }
  return null
}
/** "Set by the module Reveal." for one module, "Set by modules: Reveal, Focus." for several. */
const setByWords = (names: string[]): string => {
  const all = [...new Set(names)]
  return all.length === 1 ? `Set by the module ${all[0]}.` : `Set by modules: ${all.join(', ')}.`
}

/** When the selected objects appear and leave, how, and what they do on the selected click. */
export const objectMotionPanel: PanelDef = {
  id: 'animation.object',
  tab: 'animation',
  title: 'This object',
  when: (ctx) => ctx.items.length > 0,
  render: (ctx) => {
    // An imported card inside its grid: its clicks come from the deck, but what a click on it does is its own (spec A3 6).
    if (ctx.inGroup && pageNested(ctx)) {
      return (
        <>
          <div className="prop-free"><Hint>Inside an imported group, it comes and goes with its group.</Hint></div>
          <WhenClicked ctx={ctx} one={ctx.items[0]!} />
        </>
      )
    }
    if (ctx.inGroup) {
      // R2 (audit of PR 105): paragraphs one by one are not offered inside a group; say how to get there.
      const list = ctx.items.length === 1 && ctx.items[0]!.type === 'text' && ctx.items[0]!.props.content.length >= 2
      return (
        <div className="prop-free">
          <Hint>A group is animated as one. Press Esc and select the group to animate it.{list ? ' To show its paragraphs one by one, ungroup it first.' : ''}</Hint>
        </div>
      )
    }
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
    // An emphasis a module plays on this click (Focus's pulse, say) is the module's.
    const hereBy = here.flatMap((h) => { const m = h ? madeBy(ctx.slide, h, ctx.deck) : null; return m ? [m.name] : [] })
    const firstLeave = Math.max(...on) + 1
    // Entrances and exits a module makes: read only, with the module named (design, Dec 10).
    const madeIn = ids.map((id) => madeMotion(ctx, id, 'enter'))
    const madeOut = ids.map((id) => madeMotion(ctx, id, 'exit'))
    const inBy = madeIn.flatMap((m) => (m ? [m.name] : []))
    const outBy = madeOut.flatMap((m) => (m ? [m.name] : []))
    return (
      <>
        {one && madeIn[0] ? (
          <Row label="Appears" keywords="appear on click step animation build enter module">
            <span className="prop-readonly" data-made="enter">{madeIn[0].words}</span>
          </Row>
        ) : (
          <Row label="Appears" keywords="appear on click step animation build enter">
            <SelectField
              label="Appears"
              value={same(on) ? String(on[0]) : null}
              options={[{ value: '0', label: 'With the slide' }, ...clicks.map((n) => ({ value: String(n), label: clickWords(n, count) }))]}
              disabled={inBy.length > 0}
              onChange={(v) => ctx.execute('motion.appearOn', { slideId, ids, click: Number(v) })}
            />
          </Row>
        )}
        {inBy.length > 0 && <Hint>{setByWords(inBy)}</Hint>}
        {enter && !enter.use && (
          <>
            <Row label="With" keywords="effect enter animation fade fly zoom wipe draw how it appears">
              <SelectField label="Appears with" value={enter.clip} options={effectsOf('enter', ctx.deck)} onChange={(v) => setClip(ctx, enter, v)} />
            </Row>
            <Knobs ctx={ctx} item={enter} />
          </>
        )}
        {/* Text boxes: whether the paragraphs come in together or one per click, the same control as in the Text tab. */}
        {!imported && ctx.items.every((c) => c.type === 'text') && <ParagraphsAppear ctx={ctx} boxes={ctx.items.filter((c): c is Extract<Component, { type: 'text' }> => c.type === 'text')} />}
        {one && madeOut[0] ? (
          <Row label="Leaves" keywords="exit disappear leave on click animation module">
            <span className="prop-readonly" data-made="exit">{madeOut[0].words}</span>
          </Row>
        ) : (
          <Row label="Leaves" keywords="exit disappear leave on click animation">
            <SelectField
              label="Leaves"
              value={same(off) ? String(off[0] ?? 'never') : null}
              options={[{ value: 'never', label: 'Never' }, ...clicks.filter((n) => n >= firstLeave).map((n) => ({ value: String(n), label: clickWords(n, count) }))]}
              disabled={outBy.length > 0}
              onChange={(v) => ctx.execute('motion.leaveOn', { slideId, ids, click: v === 'never' ? null : Number(v) })}
            />
          </Row>
        )}
        {outBy.length > 0 && <Hint>{setByWords(outBy)}</Hint>}
        {exit && !exit.use && (
          <>
            <Row label="With" keywords="leaves with exit animation fade fly zoom how it leaves effect">
              <SelectField label="Leaves with" value={exit.clip} options={effectsOf('exit', ctx.deck)} onChange={(v) => setClip(ctx, exit, v)} />
            </Row>
            <Knobs ctx={ctx} item={exit} prefix="Leaving: " />
          </>
        )}
        {click === 0 ? (
          <div className="prop-hint-row">
            <Hint>To animate it on a click, pick the click first.</Hint>
            <RowButton title="Point out the clicks under the slide" onClick={flashClickStrip}>
              Show me
            </RowButton>
          </div>
        ) : !there ? (
          <Hint>{ctx.items.length === 1 ? 'It is' : 'They are'} not on the slide on click {click}, so nothing else can happen to {ctx.items.length === 1 ? 'it' : 'them'} then.</Hint>
        ) : (
          <>
            <Row label={`On click ${click}`} keywords="emphasis pulse flash spin shake attention add animation">
              <SelectField label={`Emphasis on click ${click}`} value={emphasis} options={[{ value: 'none', label: 'Nothing extra' }, ...effectsOf('emphasis', ctx.deck)]} disabled={hereBy.length > 0} onChange={setEmphasis} />
            </Row>
            {hereBy.length > 0 && <Hint>{setByWords(hereBy)}</Hint>}
            {!imported && <Hint>To change it on click {click}, move, resize or recolor it now. It will animate there on this click.</Hint>}
            {imported && !inFlow && <Hint>To change it on click {click}, move or resize it now. It will animate there on this click.</Hint>}
            {imported && <Hint>Color and see-through changes don't animate on imported elements yet.</Hint>}
          </>
        )}
        {one && <WhenClicked ctx={ctx} one={one} />}
        <AddToTrigger ctx={ctx} />
      </>
    )
  }
}

// ---- triggers (spec A3) ------------------------------------------------------------------------

/** A name for an object in a panel title or a button: its own name, or what it is. */
const nameOf = (ctx: PropsCtx, id: string): string => {
  const c = findObject(ctx.slide.components, id)
  return c ? objectLabel(ctx, c, id) : id
}

/** "When clicked" (in the show): nothing, opens and closes, or plays each time. */
function WhenClicked({ ctx, one }: { ctx: PropsCtx; one: Component }): React.JSX.Element {
  const t = clickTrigger(ctx.slide, one.id)
  const slideId = ctx.slide.id
  return (
    <>
      <Row label="When clicked" keywords="if clicked trigger click in the show interactive open close toggle replay reveal">
        <SelectField
          label="When clicked in the show"
          value={t?.mode ?? 'none'}
          options={[
            { value: 'none', label: 'Nothing' },
            { value: 'toggle', label: 'Changes, and changes back on the next click' },
            { value: 'replay', label: 'Plays again on each click' }
          ]}
          onChange={(v) => {
            const r = ctx.execute('triggers.setClick', { slideId, objectId: one.id, mode: v === 'none' ? null : (v as 'toggle' | 'replay') }, { label: v === 'none' ? 'Remove what a click does' : 'Make it clickable' })
            if (r.ok) ctx.setTrigger(v === 'none' ? null : { kind: 'click', objectId: one.id, open: false })
          }}
        />
      </Row>
      {t && (
        <Hint>
          {t.mode === 'toggle'
            ? 'In the show, clicking it plays this without moving to the next click. Click again to close.'
            : 'In the show, every click on it plays this from the start, without moving to the next click.'}
        </Hint>
      )}
    </>
  )
}

/** "Add to: When Agent is clicked" / "Add to: When the slide opens", for the selected objects. */
function AddToTrigger({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const v = ctx.trigger
  if (!v || ctx.inGroup || ctx.items.length === 0) return null
  const slideId = ctx.slide.id
  const ids = ctx.items.map((c) => c.id)
  const t = v.kind === 'open' ? openTrigger(ctx.slide) : clickTrigger(ctx.slide, v.objectId)
  // An object adds itself to its own trigger list from that list; adding twice the same object is fine (two effects).
  if (v.kind === 'click' && (!t || ids.length === 1 && ids[0] === v.objectId)) return null
  const what = v.kind === 'open' ? 'When the slide opens' : `When ${nameOf(ctx, v.objectId)} is clicked`
  const add = (): void => {
    const key = `trigger-add:${ids.join(',')}`
    // An object that is not on the slide yet at this click comes in; one that is there pulses. The person then picks.
    const clip = (id: string): string => (v.kind === 'click' && !isVisibleAt(ctx.slide, id, ctx.click) ? 'fade-in' : 'pulse')
    if (v.kind === 'open' && !t) {
      ctx.execute('triggers.setOpen', { slideId, items: ids.map((id) => ({ target: id, clip: 'pulse' })) }, { key, label: 'Add to when the slide opens' })
      return
    }
    for (const id of ids) ctx.execute('triggers.addItem', { slideId, trigger: t!.id, item: { target: id, clip: clip(id) } }, { key, label: `Add to: ${what}` })
  }
  return (
    <div className="prop-row">
      <RowButton title={v.kind === 'open' ? 'It pulses when the slide opens; pick another effect in the list' : 'It plays when that object is clicked in the show'} onClick={add}>
        Add to: {what}
      </RowButton>
    </div>
  )
}

/** The click trigger shown in the panel: the selected object's own, or the one being edited (picked before another object). */
/** One object of an imported slide, inside a group: the page draws it, so it can be clicked on its own. */
const pageNested = (ctx: PropsCtx): boolean => ctx.items.length === 1 && drawnByPage(ctx.items[0]!)

function shownClickTrigger(ctx: PropsCtx): ClickTrigger | null {
  if (ctx.inGroup && !pageNested(ctx)) return null
  if (ctx.items.length === 1) {
    const own = clickTrigger(ctx.slide, ctx.items[0]!.id)
    if (own) return own
  }
  return ctx.trigger?.kind === 'click' ? clickTrigger(ctx.slide, ctx.trigger.objectId) : null
}

/** The build list of a trigger, its Play button and what to do next. */
function TriggerList({ ctx, t, children, after }: { ctx: PropsCtx; t: ClickTrigger | OpenTrigger; children?: React.ReactNode; /** Below the Play button. */ after?: React.ReactNode }): React.JSX.Element {
  const slideId = ctx.slide.id
  const label = 'open' in t.on ? 'When the slide opens' : `When ${nameOf(ctx, t.on.click)} is clicked`
  const ops: ListOps = {
    move: (item, toIndex) => ctx.execute('triggers.moveItem', { slideId, trigger: t.id, itemId: item.id, toIndex }, { label: 'Reorder animations' }),
    patch: (item, patch, field) => ctx.execute('triggers.updateItem', { slideId, trigger: t.id, itemId: item.id, patch }, { key: `trigger:${item.id}:${field}` }),
    remove: (item) => ctx.execute('triggers.removeItem', { slideId, trigger: t.id, itemId: item.id })
  }
  return (
    <div className="prop-free">
      {children}
      {t.items.length > 0 && (
        <BuildList
          ctx={ctx}
          items={t.items}
          label={`Animations ${label.toLowerCase()}, in order`}
          ops={ops}
          first={'open' in t.on ? 'As the slide opens' : 'On the click'}
          changeHint={'open' in t.on ? 'It moves, resizes or recolors there and back while the slide is shown.' : 'It moves, resizes or recolors to how it looks when shown open. To change where it ends, choose Show as: Open and move or recolor it.'}
        />
      )}
      <div className="ord-actions">
        <RowButton icon={Play} title="Play it on the slide" disabled={t.items.length === 0} onClick={() => ctx.playTrigger(t.id)}>
          Play
        </RowButton>
      </div>
      {after}
    </div>
  )
}

/** "When Agent is clicked": what a click on the object plays in the show, and "Show as: closed / open". */
export const clickTriggerPanel: PanelDef = {
  id: 'animation.trigger',
  tab: 'animation',
  title: (ctx) => {
    const t = shownClickTrigger(ctx)
    return t ? `When ${nameOf(ctx, t.on.click)} is clicked` : 'When clicked'
  },
  when: (ctx) => shownClickTrigger(ctx) !== null,
  extra: (ctx) => {
    const n = shownClickTrigger(ctx)?.items.length ?? 0
    return <span className="ord-count">{`${n} animation${n === 1 ? '' : 's'}`}</span>
  },
  render: (ctx) => {
    const t = shownClickTrigger(ctx)!
    const open = ctx.trigger?.kind === 'click' && ctx.trigger.objectId === t.on.click && ctx.trigger.open
    const name = nameOf(ctx, t.on.click)
    return (
      <TriggerList
        ctx={ctx}
        t={t}
        after={<Hint>{t.items.length === 0 ? `Nothing plays yet. Select an object and choose “Add to: When ${name} is clicked”.` : `To add another object, select it and choose “Add to: When ${name} is clicked”. What you change while “Open” is shown is what a click does.`}</Hint>}
      >
        <Row label="Show as" keywords="preview open closed clicked">
          <div className={'show-as' + (open ? ' is-open' : '')}>
            <ChoiceField
              label={`Show ${name} as`}
              value={open ? 'open' : 'closed'}
              options={[
                { value: 'closed', label: 'Closed', title: 'The slide as it is before the click' },
                { value: 'open', label: 'Open', title: `The slide once ${name} is clicked. What you change now is what a click does.` }
              ]}
              onChange={(v) => ctx.setTrigger({ kind: 'click', objectId: t.on.click, open: v === 'open' })}
            />
          </div>
        </Row>
      </TriggerList>
    )
  }
}

/** "When the slide opens": what plays as the slide opens, and whether it loops (spec A3 3.2). */
export const openTriggerPanel: PanelDef = {
  id: 'animation.opens',
  tab: 'animation',
  title: 'When the slide opens',
  when: (ctx) => (ctx.items.length === 0 && ctx.click === 0) || ctx.trigger?.kind === 'open',
  extra: (ctx) => {
    const n = openTrigger(ctx.slide)?.items.length ?? 0
    return <span className="ord-count">{n === 0 ? 'nothing' : `${n} animation${n === 1 ? '' : 's'}`}</span>
  },
  render: (ctx) => {
    const t = openTrigger(ctx.slide)
    const slideId = ctx.slide.id
    if (!t || t.items.length === 0) {
      const making = ctx.trigger?.kind === 'open'
      return (
        <div className="prop-free">
          <Hint>
            {making
              ? 'Now select an object on the slide and choose “Add to: When the slide opens”. It can loop while the slide is shown.'
              : 'Nothing plays when the slide opens. Something can, such as arrows that pulse while you talk.'}
          </Hint>
          {!making && (
            <div className="prop-row">
              <RowButton icon={Plus} onClick={() => ctx.setTrigger({ kind: 'open' })}>
                Animate when the slide opens
              </RowButton>
            </div>
          )}
        </div>
      )
    }
    const loop = t.loop === false ? 'off' : t.loop === true ? 'forever' : 'times'
    const setLoop = (value: boolean | number): void => void ctx.execute('triggers.setOpen', { slideId, loop: value }, { key: `opens-loop:${slideId}`, label: 'Change looping' })
    return (
      <TriggerList ctx={ctx} t={t}>
        <Row label="Loop" keywords="repeat forever times again">
          <SelectField
            label="Loop"
            value={loop}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'forever', label: 'Forever' },
              { value: 'times', label: 'N times' }
            ]}
            onChange={(v) => setLoop(v === 'off' ? false : v === 'forever' ? true : 2)}
          />
        </Row>
        {typeof t.loop === 'number' && (
          <Row label="Times" keywords="loop count repeat">
            <NumberField label="Times to play" value={t.loop} rules={{ min: 1, max: 1000, step: 1 }} onChange={(v) => setLoop(Math.round(v))} />
          </Row>
        )}
      </TriggerList>
    )
  }
}

/** The first words of an object's text, for naming an object that has no name ("Only the square you…"). */
function firstWords(c: Component | undefined, max = 28): string | null {
  if (!c || !('props' in c)) return null
  const content = (c.props as { content?: unknown }).content
  if (!Array.isArray(content)) return null
  const text = content
    .flatMap((p) => (p && typeof p === 'object' && Array.isArray((p as { runs?: unknown }).runs) ? [(p as { runs: { text?: string }[] }).runs.map((r) => r.text ?? '').join('')] : []))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return null
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 8 ? cut.lastIndexOf(' ') : max)}…`
}

/** What a row of a build list calls its object: its name, its first words, or what it is (spec A3, as I4's rows). */
function objectLabel(ctx: PropsCtx, c: Component | undefined, id: string): string {
  return rowLabel(c, id, (x) => ctx.kind(x).label)
}
/** The same, for lists outside the Properties panel (the rows of the timeline drawer). */
export function rowLabel(c: Component | undefined, id: string, kindLabel: (c: Component) => string): string {
  return c?.name ?? ((c && drawnByPage(c) && wordsOfImported(c)) || firstWords(c)) ?? (c ? kindLabel(c) : id)
}

/** The text at the right of a row: how long it takes, or when it starts after the click. */
const secs = (ms: number): string => `${Number(seconds(ms).toFixed(2))} s`
/** How long an item takes, in words: "0.5 s", or "instant" for one that takes no time ('' for the deck's own styles). */
const takesOf = (item: ClipUse, lib: MotionLib): string => {
  if (item.clip === 'classes') return ''
  const ms = itemLength(item, lib)
  return ms <= 0 ? 'instant' : secs(ms)
}
const timeOf = (item: ClipUse, lib: MotionLib): string => {
  const takes = takesOf(item, lib)
  if (item.at <= 0) return takes
  return takes ? `${takes}, after ${secs(item.at)}` : `after ${secs(item.at)}`
}
/** The tooltip of a row's time: "Takes 0.5 s. Starts 1.2 s after the click.", or "Happens at once on the click." */
const timeTip = (item: ClipUse, lib: MotionLib): string => {
  const takes = takesOf(item, lib)
  const when = item.at > 0 ? `${secs(item.at)} after the click` : 'on the click'
  if (takes === 'instant') return item.at > 0 ? `Happens at once, ${when}.` : `Happens at once ${when}.`
  return [takes ? `Takes ${takes}.` : '', item.at > 0 ? `Starts ${when}.` : 'Starts on the click.'].filter(Boolean).join(' ')
}

/** "Show me": the click strip under the slide lights up for a moment. */
const flashClickStrip = (): void => {
  const strip = document.querySelector('.step-strip')
  if (!strip) return
  strip.classList.remove('step-flash')
  void (strip as HTMLElement).offsetWidth // restart the animation when pressed again
  strip.classList.add('step-flash')
  window.setTimeout(() => strip.classList.remove('step-flash'), 1300)
}

/** An imported object has no name of its own: its first words tell rows apart ("Q-table card"), else its kind. */
export function wordsOfImported(c: Component): string {
  // Its first heading (h1-h6), else its first element with words: never words joined across elements.
  const own = (x: Component): string =>
    (x.type === 'text' ? toPlain(x.props.content) : x.type === 'html' ? x.props.code.replace(/<[^>]*>/g, ' ') : '').replace(/\s+/g, ' ').trim()
  const first = (x: Component, ok: (y: Component) => boolean): string => {
    if (x.type !== 'group') return ok(x) ? own(x) : ''
    for (const k of x.children) {
      const t = first(k, ok)
      if (t) return t
    }
    return ''
  }
  const t = first(c, (y) => /^h[1-6]$/.test(y.html?.tag ?? '')) || first(c, () => true)
  return t.length > 28 ? t.slice(0, 27).trimEnd() + '…' : t
}

/** The name of what a row animates, such as "Pulse x2" for a pulse that plays twice. */
function clipName(item: ClipUse, lib: MotionLib): string {
  return clipLabel(item, lib)
}

/** What a build list does to its rows: the commands of a click step, or of a trigger (spec A3). */
interface ListOps {
  move(item: ClipUse, toIndex: number): void
  patch(item: ClipUse, patch: Record<string, unknown>, field: string): void
  remove(item: ClipUse): void
}

/**
 * A build list: one row per animation, in the order they are listed and start, each with its details.
 * The same rows for a click step ("On click N") and for a trigger ("When Agent is clicked").
 * `label`: what the list is, for screen readers. `changeHint`: how to change where a Change ends.
 */
function BuildList({ ctx, items, label, ops, changeHint, first = 'On the click' }: { ctx: PropsCtx; items: ClipUse[]; label: string; ops: ListOps; changeHint: string; /** How the first row's start reads. */ first?: string }): React.JSX.Element {
  const [open, setOpen] = useState<string | null>(null)
  /** The row being dragged and the place it would land. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const selected = new Set(ctx.items.map((c) => c.id))
  const beat = { id: '', items }
  // An imported object can be animated inside its group (spec I 8).
  const objectOf = (item: ClipUse): Component | undefined => findObject(ctx.slide.components, item.target) ?? undefined
  const move = (item: ClipUse, to: number): void => {
    const from = items.indexOf(item)
    const at = Math.max(0, Math.min(items.length - 1, to))
    if (at !== from) ops.move(item, at)
  }
  /** The place in the list under the pointer. */
  const placeAt = (y: number): number => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(':scope > .ord-item > .ord') ?? [])]
    const i = rows.findIndex((r) => y < r.getBoundingClientRect().top + r.offsetHeight / 2)
    return i === -1 ? rows.length - 1 : i
  }
  return (
    <div className="ord-list" ref={list} role="list" aria-label={label}>
      {items.map((item, index) => {
        const c = objectOf(item)
        const def = clipDef(item.clip, ctx.deck)
        const kind = c ? ctx.kind(c) : null
        const name = objectLabel(ctx, c, item.target)
        const isOpen = open === item.id
        const starts = startsOf(beat, index, ctx.deck)
        const timed = !!def && (def.tracks === 'auto' || def.tracks.length > 0)
        const made = madeBy(ctx.slide, item, ctx.deck)
        return (
          <div key={item.id} className="ord-item" role="listitem">
            <div
              className={'ord' + (selected.has(item.target) ? ' sel' : '') + (made ? ' made' : '') + (drag?.id === item.id ? ' dragging' : '') + (drag && drag.id !== item.id && drag.to === index ? ' drop' : '')}
              data-item={item.id}
              onKeyDown={(e) => {
                // Delete or Backspace on the row's own buttons removes this animation, never its object (design, Dec 10).
                // A module's row is refused in the module's words by the command.
                if ((e.key !== 'Delete' && e.key !== 'Backspace') || ctx.disabled) return
                e.preventDefault()
                e.stopPropagation()
                if (open === item.id) setOpen(null)
                ops.remove(item)
              }}
            >
              {made ? (
                <Tooltip text={`Set by the module ${made.name}`}>
                  <span className="ord-grip ord-made" aria-label={`Set by the module ${made.name}`}>
                    <Shapes size={13} aria-hidden="true" />
                  </span>
                </Tooltip>
              ) : (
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
              )}
              <span className="ord-n">{index + 1}</span>
              {/* Only the object's name shortens: the effect and the time are what the row is for. */}
              <button type="button" className="ord-name" title={`${name} · ${clipName(item, ctx.deck)}${timeOf(item, ctx.deck) ? `, ${timeOf(item, ctx.deck)}` : ''}. Click to select ${name}.`} onClick={() => ctx.select([item.target])}>
                {kind && <Icon of={kind.icon} size={13} />}
                {/* Two lines: the object, and what it does in muted text. The " · " is for screen readers and copying. */}
                <span className="ord-lines">
                  <span className="ord-obj">{name}</span>
                  <span className="ord-sep"> · </span>
                  <span className="ord-clip">{clipName(item, ctx.deck)}</span>
                </span>
              </button>
              {/* A click with one plain Appear says nothing about time (W18.7): "instant" only reads as a puzzle there. */}
              {!(items.length === 1 && item.clip === 'appear' && item.at <= 0) && <span className="ord-time" title={timeTip(item, ctx.deck)}>{timeOf(item, ctx.deck)}</span>}
              <button type="button" className="ord-more" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} the details of ${name}, ${clipName(item, ctx.deck)}`} onClick={() => setOpen(isOpen ? null : item.id)}>
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
            </div>
            {isOpen && def && made && (
              <div className="ord-detail">
                <Row label="Effect" keywords="clip animation kind">
                  <span className="prop-readonly">{clipName(item, ctx.deck)}</span>
                </Row>
                <Row label="Time" keywords="duration timing starts delay">
                  <span className="prop-readonly">{timeOf(item, ctx.deck) || 'At once'}</span>
                </Row>
                <Hint>Set by the module {made.name}.</Hint>
                <div className="use-actions">
                  {ctx.studioUse && (
                    <RowButton title={`Open ${made.name} in the Animation Studio, previewed with this slide's objects`} onClick={() => ctx.studioUse?.(made.use.id)}>
                      Edit in Studio
                    </RowButton>
                  )}
                  <RowButton title="Keep its animations as plain ones that can be changed one by one. They stop following the module." onClick={() => ctx.execute('modules.unlink', { slideId: ctx.slide.id, use: made.use.id }, { label: `Unlink ${made.name}` })}>
                    Unlink
                  </RowButton>
                </div>
              </div>
            )}
            {isOpen && def && !made && (
              <div className="ord-detail">
                {item.clip === 'classes' ? (
                  <Hint>The deck's own style changes here, and the deck's transition plays. Imported from the HTML file.</Hint>
                ) : def.kind === 'change' ? (
                  <Hint>{changeHint}</Hint>
                ) : (
                  <Row label="Effect" keywords="clip animation kind">
                    <SelectField label={`Effect of ${name}`} value={item.clip} options={effectsOf(def.kind, ctx.deck)} onChange={(v) => ops.patch(item, { clip: v, params: null, ms: null, ease: null }, 'clip')} />
                  </Row>
                )}
                <Knobs ctx={ctx} item={item} of={` of ${name}`} onPatch={ops.patch} />
                <Row label="Timing" keywords="starts delay with previous after previous timing when">
                  <SelectField
                    label={`Start of ${name}`}
                    value={starts}
                    options={[
                      { value: 'with', label: index === 0 ? first : 'With the one above' },
                      ...(index > 0 ? [{ value: 'after', label: 'After the one above' }] : []),
                      { value: 'delay', label: 'After a delay' }
                    ]}
                    onChange={(v) => {
                      // "After a delay" starts from where it is now, or half a second in, and is then typed.
                      const at = v === 'delay' ? (starts === 'delay' ? item.at : item.at + 500) : delayFor(beat, index, v as 'with' | 'after', ctx.deck)
                      ops.patch(item, { at }, 'starts')
                    }}
                  />
                </Row>
                {starts === 'delay' && (
                  <Row label="Delay" keywords="start after seconds wait">
                    <NumberField label={`Delay of ${name}`} value={seconds(item.at)} unit="s" rules={TIME} onChange={(v) => ops.patch(item, { at: Math.round(v * 1000) }, 'at')} />
                  </Row>
                )}
                {timed && (
                  <div className="ord-stack">
                    <span className="prop-label">Speed curve</span>
                    <CurveField
                      label={`Curve of ${name}`}
                      value={item.ease ?? def.ease}
                      lib={ctx.deck}
                      onChange={(v) => ops.patch(item, { ease: v }, 'ease')}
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
                      ops.remove(item)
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
  )
}

/** The build order of the selected click: one row per animation, in the order they are listed and start. */
function BuildOrder({ ctx }: { ctx: PropsCtx }): React.JSX.Element {
  const click = ctx.click
  const slideId = ctx.slide.id
  const items = ctx.slide.beats[click - 1]?.items ?? []
  const selected = new Set(ctx.items.map((c) => c.id))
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
  const ops: ListOps = {
    move: (item, toIndex) => ctx.execute('motion.move', { slideId, itemId: item.id, toClick: click, toIndex }, { label: 'Reorder animations' }),
    patch: (item, patch, field) => patchItem(ctx, item, patch, field),
    remove: (item) => ctx.execute('motion.remove', { slideId, itemId: item.id })
  }
  return (
    <div className="prop-free">
      <BuildList ctx={ctx} items={items} label={`Animations on click ${click}, in order`} ops={ops} changeHint={`It moves, resizes or recolors to how it looks on this click. To change where it ends, select click ${click} and move or recolor it.`} />
      <div className="ord-actions">
        {items.length >= 2 && (
        <RowButton
          title={staggered.length < 2 ? 'Needs two animations on this click' : picked.length >= 2 ? 'The animations of the selected objects start 0.1 s apart, in this order' : 'Every animation of this click starts 0.1 s after the one before'}
          disabled={staggered.length < 2}
          onClick={() => ctx.execute('motion.stagger', { slideId, itemIds: staggered.map((i) => i.id), gap: 100 })}
        >
          Space starts 0.1 s apart
        </RowButton>
        )}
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
    return <span className="ord-count">{n === 0 ? 'Order' : `${n} animation${n === 1 ? '' : 's'}`}</span>
  },
  render: (ctx) => <BuildOrder ctx={ctx} />
}
