import { Trash2 } from 'lucide-react'
import type { ClipDef, ClipTrack, MotionLib } from '@core/clips'
import { isLockedKey } from '@core/clipEdit'
import type { ClipUse } from '@core/schema'
import { amountOf, FORM_NAMES, formOf, formsFor, LANE_NAMES, START_KEY_COLOR, startAmount, valueOfForm, valueWords, type ValueForm } from '@core/timeline'
import { ColorField, CurveField, NumberField, SelectField, type MyCurves } from '../properties/widgets'
import type { ClipEdit } from './Timeline'

const UNITS: Partial<Record<ClipTrack['prop'], string>> = { x: 'px', y: 'px', w: 'px', h: 'px', rotate: '°' }
const AMOUNT_LABEL: Partial<Record<ValueForm, string>> = { fromAdd: 'Plus', toAdd: 'Plus', mix: 'Percent of the way', scale: 'Times', number: 'Amount' }

/**
 * The selected key of the open clip (spec A2, 3.1), at the right of the timeline: what its value is, said
 * relative to the object where it can be so that the clip works on any object, and the curve from this
 * key to the next. It only asks for changes; a built-in clip is copied first ("Make my own").
 */
export function KeyPanel(props: {
  item: ClipUse
  def: ClipDef
  track: ClipTrack
  index: number
  lib: MotionLib
  disabled: boolean
  curves: MyCurves
  onEdit: (edits: ClipEdit[], label: string) => void
}): React.JSX.Element {
  const { item, def, track, index, lib, disabled } = props
  const k = track.keys[index]!
  const where = { prop: track.prop, t: k.t, ...(track.when ? { when: track.when } : {}) }
  const locked = isLockedKey(def.kind, track, index)
  const last = index === track.keys.length - 1
  const end = index === 0 || last
  const form = formOf(k.v, track.prop)
  const forms = formsFor(track.prop, def.kind)
  const amount = amountOf(k.v)
  const lane = LANE_NAMES[track.prop]
  const setValue = (f: ValueForm, n: number, color: string): void => props.onEdit([{ op: 'set', ...where, value: valueOfForm(f, n, color) }], 'Change key')
  const hasAmount = form === 'fromAdd' || form === 'toAdd' || form === 'mix' || form === 'scale' || form === 'number'
  const unit = form === 'mix' ? '%' : form === 'scale' ? '×' : UNITS[track.prop]
  return (
    <aside className="tl-keypanel" aria-label="Selected key" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="tl-kp-title">
        <b>{lane}</b>
        <span>{Math.round(k.t * 100)}% of the clip</span>
      </div>
      {locked ? (
        <p className="tl-kp-note" data-testid="key-fixed">
          {valueWords(k.v, def)}. This key is fixed: {def.kind === 'enter' ? 'an object that comes in ends as it is on the slide' : def.kind === 'exit' ? 'an object that leaves starts as it is on the slide' : def.kind === 'change' ? 'a change starts as the object was and ends as it is after the click' : 'an emphasis starts and ends as the object is'}. Add a key next to it to shape the way there.
        </p>
      ) : (
        <>
          <div className="tl-kp-row">
            <span className="tl-kp-label">Value</span>
            <SelectField
              label={`Value of the ${lane} key`}
              value={form}
              disabled={disabled}
              options={[...(forms.includes(form) ? [] : [{ value: form, label: form === 'knob' ? valueWords(k.v, def) : FORM_NAMES[form] }]), ...forms.map((f) => ({ value: f, label: FORM_NAMES[f] }))]}
              onChange={(f) => setValue(f as ValueForm, startAmount(f as ValueForm, track.prop, k.v), typeof k.v === 'string' && form === 'color' ? k.v : START_KEY_COLOR)}
            />
          </div>
          {hasAmount && (
            <div className="tl-kp-row">
              <span className="tl-kp-label">{AMOUNT_LABEL[form]}</span>
              <NumberField label={`${AMOUNT_LABEL[form]} of the ${lane} key`} value={amount} unit={unit} disabled={disabled} rules={{ step: form === 'scale' || (form === 'number' && (track.prop === 'opacity' || track.prop === 'scale')) ? 0.05 : 1, decimals: 2 }} onChange={(n) => setValue(form, n, '')} />
            </div>
          )}
          {form === 'color' && typeof k.v === 'string' && (
            <div className="tl-kp-row">
              <span className="tl-kp-label">Color</span>
              <ColorField label={`Color of the ${lane} key`} value={k.v} plainOnly disabled={disabled} onChange={(c) => setValue('color', 0, c)} />
            </div>
          )}
          {(form === 'knob' || form === 'other') && <p className="tl-kp-note">{form === 'knob' ? 'This value follows a knob of the animation. Pick another kind of value to replace it.' : valueWords(k.v, def)}</p>}
        </>
      )}
      {!last && (
        <div className="tl-kp-stack">
          <span className="tl-kp-label">Curve to next key</span>
          <CurveField label={`Curve from the ${lane} key to the next`} value={k.ease ?? item.ease ?? def.ease} lib={lib} mine={props.curves} disabled={disabled} onChange={(ease) => props.onEdit([{ op: 'set', ...where, ease }], 'Change curve of key')} />
          {k.ease !== undefined ? (
            <button type="button" className="tl-kp-link" disabled={disabled} onClick={() => props.onEdit([{ op: 'set', ...where, ease: null }], 'Change curve of key')}>
              Use the animation’s curve
            </button>
          ) : (
            <p className="tl-kp-note">The animation’s own curve. Pick one to give this stretch its own.</p>
          )}
        </div>
      )}
      {!end && (
        <button type="button" className="tl-kp-delete" disabled={disabled} onClick={() => props.onEdit([{ op: 'remove', ...where }], 'Delete key')}>
          <Trash2 size={13} aria-hidden />
          Delete key
        </button>
      )}
    </aside>
  )
}
