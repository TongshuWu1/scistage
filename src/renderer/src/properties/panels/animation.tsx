import { maxStep } from '@core/steps'
import { sharedValue } from '@core/paths'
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
    const step = sharedValue(ctx.items, 'step')
    // Offer one more click than the slide uses now.
    const clicks = Array.from({ length: Math.max(maxStep(ctx.slide), ...ctx.items.map((c) => c.step)) + 1 }, (_, i) => i + 1)
    return (
      <>
        <Row label="Appears" keywords="appear on click step animation build">
          <SelectField
            label="Appears"
            value={step.mixed ? null : String(step.value)}
            options={[{ value: '0', label: 'With the slide' }, ...clicks.map((n) => ({ value: String(n), label: `On click ${n}` }))]}
            onChange={(v) => ctx.update(ctx.items, [{ path: 'step', value: Number(v) }], `${ctx.items.map((c) => c.id).join(',')}:step`)}
          />
        </Row>
        <Hint>This object appears with the slide. Click steps arrive in the next version.</Hint>
      </>
    )
  }
}
