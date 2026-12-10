import { Focus, MousePointerClick, Shapes } from 'lucide-react'
import { MODULES_ON } from '../../features'
import { clickOfUse, moduleDef, OTHERS, usesOf } from '@core/modules'
import { findObject } from '@core/motion'
import type { ModuleUse } from '@core/schema'
import type { PanelDef, PropsCtx } from '../types'
import { Hint, Row, RowButton } from '../widgets'
import { KnobRows } from '../../studio/KnobRows'
import { objectName } from '../../components/ObjectsList'
import { focusEnds, usesWith } from '../../studio/draft'

// Spec A4b (behind the Studio switch): a module used on the slide, in the Animation tab. Its animations are not
// edited one by one: its knobs change them all, "Change objects…" opens the drop card again, Unlink keeps them as
// plain animations, Remove takes them away.

/** The uses the section is about: those holding the selected object, else those on the click being edited. */
function shownUses(ctx: PropsCtx): ModuleUse[] {
  if (ctx.items.length === 1) return usesWith(ctx.slide, ctx.items[0]!.id)
  if (ctx.items.length > 0 || ctx.click === 0 || ctx.trigger) return []
  const beat = ctx.slide.beats[ctx.click - 1]
  return usesOf(ctx.slide).filter((u) => beat && 'beat' in u.at && u.at.beat === beat.id)
}

/** Where the use plays, as the section's heading says it. */
function whereOf(ctx: PropsCtx, u: ModuleUse): string {
  // A use on a trigger (Reveal on a click of its object) has no click number: clickOfUse gives 0 for it (audit F4).
  if ('beat' in u.at) {
    const n = clickOfUse(ctx.slide, u)
    if (n !== null) return `On click ${n}`
  }
  const def = moduleDef(u.module, ctx.deck)
  const trigger = 'trigger' in u.at ? (ctx.slide.triggers ?? []).find((t) => t.id === (u.at as { trigger: string }).trigger) : undefined
  const o = trigger ? ('click' in trigger.on ? trigger.on.click : undefined) : def?.start.kind === 'clicked' ? u.slots[def.start.slot]?.[0] : undefined
  if (trigger && 'open' in trigger.on) return 'When the slide opens'
  if (o !== undefined || def?.start.kind === 'clicked') {
    const c = o === undefined ? undefined : findObject(ctx.slide.components, o)
    return `When ${c ? objectName(c, ctx.kind(c).label) : 'its object'} is clicked`
  }
  return 'When the slide opens'
}

function UseRows({ ctx, u }: { ctx: PropsCtx; u: ModuleUse }): React.JSX.Element | null {
  const def = moduleDef(u.module, ctx.deck)
  if (!def) return <Hint>The module of this animation is missing.</Hint>
  const slideId = ctx.slide.id
  // How many objects its "$others" parts touch (Focus: what it dims). null: it has no such part.
  const others = def.parts.map((p, i) => (p.slot === OTHERS ? `${u.id}-${i}-` : null)).filter((x): x is string => x !== null)
  const items = [...ctx.slide.beats.flatMap((b) => b.items), ...(ctx.slide.triggers ?? []).flatMap((t) => t.items)]
  const dims = others.length === 0 ? null : new Set(items.filter((i) => i.use === u.id && others.some((o) => i.id.startsWith(o))).map((i) => i.target)).size
  const Icon = def.id === 'focus' ? Focus : def.start.kind === 'clicked' ? MousePointerClick : Shapes
  const ends = focusEnds(ctx.slide, u)
  const builtIn = !('custom' in def)
  return (
    // prop-free: a panel with no row is not drawn (properties.css), and an own module may have no knob (A4c PR 3).
    <div className="use-section prop-free" data-use={u.id} data-row={`${def.name} module ${whereOf(ctx, u)}`}>
      <div className="use-head">
        <span className="use-head-where">{whereOf(ctx, u)}</span>
        <span className="use-head-kind">module</span>
      </div>
      <div className="use-row">
        <Icon size={13} aria-hidden="true" />
        <span className="use-row-name">{def.name}</span>
        {dims !== null && <span className="use-row-what">· dims {dims} object{dims === 1 ? '' : 's'}</span>}
        <span className="use-row-kind">{builtIn ? 'built in' : 'yours'}</span>
      </div>
      <KnobRows
        def={def}
        knobs={u.knobs}
        of={` of ${def.name}`}
        onSet={(name, value) => ctx.execute('modules.setKnobs', { slideId, use: u.id, knobs: { [name]: value } }, { key: `use:${u.id}:${name}`, label: `Change ${def.name}` })}
      />
      {ends && (
        <Row label="Ends" keywords="focus unfocus until">
          <span className="use-ends">{ends}</span>
        </Row>
      )}
      <div className="use-actions">
        {ctx.studioUse && (
          <RowButton title={`Open ${def.name} in the Animation Studio, previewed with this slide's objects`} onClick={() => ctx.studioUse?.(u.id)}>
            Edit in Studio
          </RowButton>
        )}
        {ctx.editUse && (
          <RowButton title="Pick its objects again, and what it leaves out" onClick={() => ctx.editUse?.(u.id)}>
            Change objects…
          </RowButton>
        )}
        <RowButton title="Keep its animations as plain ones that can be changed one by one. They stop following the module." onClick={() => ctx.execute('modules.unlink', { slideId, use: u.id }, { label: `Unlink ${def.name}` })}>
          Unlink
        </RowButton>
        <RowButton title={`Take ${def.name} and all its animations off the slide`} onClick={() => ctx.execute('modules.remove', { slideId, use: u.id }, { label: `Remove ${def.name}` })}>
          Remove
        </RowButton>
      </div>
    </div>
  )
}

export const moduleUsePanel: PanelDef = {
  id: 'animation.modules',
  tab: 'animation',
  title: (ctx) => (shownUses(ctx).length === 1 ? 'Module' : 'Modules'),
  when: (ctx) => MODULES_ON && shownUses(ctx).length > 0,
  render: (ctx) => (
    <>
      {shownUses(ctx).map((u) => (
        <UseRows key={u.id} ctx={ctx} u={u} />
      ))}
    </>
  )
}
