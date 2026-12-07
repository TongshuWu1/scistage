import { appearsOn, clickCount } from '@core/motion'
import type { PanelDef } from '../types'
import { Hint, Row, SelectField } from '../widgets'

/** When the object appears. The animation panels of Phase 2 will join this tab. */
export const appearPanel: PanelDef = {
  id: 'animation.appear',
  tab: 'animation',
  title: 'Appear',
  when: (ctx) => ctx.items.length > 0,
  render: (ctx) => {
    if (ctx.inGroup) return <div className="prop-free"><Hint>A group appears as one. Press Esc and select the group to choose when it appears.</Hint></div>
    const on = ctx.items.map((c) => appearsOn(ctx.slide, c.id))
    const mixed = on.some((n) => n !== on[0])
    // Offer one more click than the slide uses now.
    const clicks = Array.from({ length: clickCount(ctx.slide) + 1 }, (_, i) => i + 1)
    return (
      <>
        <Row label="Appears" keywords="appear on click step animation build">
          <SelectField
            label="Appears"
            value={mixed ? null : String(on[0])}
            options={[{ value: '0', label: 'With the slide' }, ...clicks.map((n) => ({ value: String(n), label: `On click ${n}` }))]}
            onChange={(v) => ctx.execute('motion.appearOn', { slideId: ctx.slide.id, ids: ctx.items.map((c) => c.id), click: Number(v) })}
          />
        </Row>
        <Hint>This object appears with the slide. Click steps arrive in the next version.</Hint>
      </>
    )
  }
}
