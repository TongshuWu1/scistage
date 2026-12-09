import type { AnyModule } from '@core/modules'
import { ChoiceField, ColorField, NumberField, Row, SelectField } from '../properties/widgets'
import { knobValue, shownKnobs, type DropDraft } from './draft'

type Knobs = DropDraft['knobs']

/** "Dim others to (%)" reads "Dim to" with a % in the field, as in the mockup; the label is kept for screen readers. */
function shortLabel(label: string): { text: string; unit?: string } {
  const pct = /^(.*?)\s*\(%\)$/.exec(label)
  if (pct) return { text: pct[1]!.replace(/ others to$/, ' to'), unit: '%' }
  return { text: label }
}

/**
 * The knobs of a module (in the drop card and in the use's section): only those that apply to the values chosen
 * (shownWhen), a choice of three or fewer as words side by side, durations in seconds.
 */
export function KnobRows({ def, knobs, onSet, of = '' }: { def: AnyModule; knobs: Knobs; onSet: (name: string, value: number | string) => void; /** Whose knobs, for screen readers. */ of?: string }): React.JSX.Element {
  return (
    <>
      {shownKnobs(def, knobs).map((k) => {
        const value = knobValue(def, knobs, k.name)
        const { text, unit } = shortLabel(k.label)
        const label = `${k.label}${of}`
        if (k.type === 'choice') {
          const options = k.choices ?? []
          return (
            <Row key={k.name} label={text} keywords="module knob">
              {options.length <= 3 ? (
                <ChoiceField label={label} value={String(value)} options={options} onChange={(v) => onSet(k.name, v)} />
              ) : (
                <SelectField label={label} value={String(value)} options={options} onChange={(v) => onSet(k.name, v)} />
              )}
            </Row>
          )
        }
        if (k.type === 'color') {
          return (
            <Row key={k.name} label={text} keywords="module knob colour">
              <ColorField label={label} value={String(value)} plainOnly onChange={(v) => onSet(k.name, v)} />
            </Row>
          )
        }
        // A knob called duration holds milliseconds: shown and typed in seconds.
        const ms = k.name === 'duration'
        return (
          <Row key={k.name} label={text} keywords="module knob time">
            <NumberField
              label={label}
              value={ms ? Number(value) / 1000 : Number(value)}
              unit={ms ? 's' : unit}
              rules={ms ? { min: (k.min ?? 0) / 1000, max: (k.max ?? 60000) / 1000, step: 0.1, decimals: 2 } : { min: k.min, max: k.max, step: 1 }}
              onChange={(v) => onSet(k.name, ms ? Math.round(v * 1000) : v)}
            />
          </Row>
        )
      })}
    </>
  )
}
