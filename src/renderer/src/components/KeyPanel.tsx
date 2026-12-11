import { Plus, Trash2, X } from 'lucide-react'
import type { ClipDef, ClipParam, ClipTrack, MotionLib } from '@core/clips'
import { isLockedKey } from '@core/clipEdit'
import type { ClipUse } from '@core/schema'
import { amountOf, FORM_NAMES, formOf, formsFor, knobOf, choiceNeeded, knobsFor, knobValue, LANE_NAMES, newChoiceKnob, newKnob, withChoice, START_KEY_COLOR, startAmount, usesOfKnob, valueOfForm, valueWords, type ValueForm } from '@core/timeline'
import { ColorField, CurveField, NumberField, SelectField, TextField, type MyCurves } from '../properties/widgets'
import type { ClipEdit } from './Timeline'

const UNITS: Partial<Record<ClipTrack['prop'], string>> = { x: 'px', y: 'px', w: 'px', h: 'px', rotate: '°' }
const AMOUNT_LABEL: Partial<Record<ValueForm, string>> = { fromAdd: 'Plus', toAdd: 'Plus', mix: 'Part', scale: 'Times', number: 'Amount' }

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
  /**
   * The Studio (A4c PR 3): "Make it a knob" on a key that follows no knob gives the clip a knob that starts at
   * the key's value and makes the key follow it, in one step. The Studio makes it a knob of the module too.
   */
  makeKnob?: boolean
  /** In the Studio's dock (A4c PR 7): on the dock's grid, as the knob list is. */
  docked?: boolean
  /** A built-in clip in the dock: why its fields are off, with the reach line's own action. */
  note?: { text: string; action: string | null; onAction: () => void }
}): React.JSX.Element {
  const { item, def, track, index, lib, disabled } = props
  const k = track.keys[index]!
  const where = { prop: track.prop, t: k.t, ...(track.when ? { when: track.when } : {}) }
  const locked = isLockedKey(def.kind, track, index)
  const last = index === track.keys.length - 1
  const end = index === 0 || last
  // A value that follows a knob is shown as the form it has without the knob, with the knob picked below.
  const knob = knobOf(k.v, track.prop)
  const form = knob ? knob.form : formOf(k.v, track.prop)
  const knobs = knobsFor(def, form)
  const forms = formsFor(track.prop, def.kind)
  const amount = amountOf(k.v)
  const lane = LANE_NAMES[track.prop]
  const setValue = (f: ValueForm, n: number, color: string): void => props.onEdit([{ op: 'set', ...where, value: valueOfForm(f, n, color) }], 'Change key')
  const hasAmount = !knob && (form === 'fromAdd' || form === 'toAdd' || form === 'mix' || form === 'scale' || form === 'number')
  const unit = form === 'mix' ? '%' : form === 'scale' ? '×' : UNITS[track.prop]
  return (
    <aside className={'tl-keypanel' + (props.docked ? ' docked' : '')} aria-label="Selected key" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="tl-kp-title">
        <b>{lane}</b>
        <span>{Math.round(k.t * 100)}% of the clip</span>
      </div>
      {props.note && (
        <p className="tl-kp-why" data-testid="key-why">
          {props.note.text}
          {props.note.action && (
            <>
              {' '}
              <button type="button" className="studio-link" onClick={props.note.onAction}>
                {props.note.action}
              </button>
            </>
          )}
        </p>
      )}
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
              options={[...(forms.includes(form) ? [] : [{ value: form, label: FORM_NAMES[form] }]), ...forms.map((f) => ({ value: f, label: FORM_NAMES[f] }))]}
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
          {(knob || knobs.length > 0) && (
            <div className="tl-kp-row">
              <span className="tl-kp-label">Knob</span>
              <SelectField
                label={`Knob for the ${lane} key`}
                value={knob?.name ?? ''}
                disabled={disabled}
                options={[{ value: '', label: 'None' }, ...knobs.map((p) => ({ value: p.name, label: p.label }))]}
                onChange={(name) => {
                  if (name !== '') return props.onEdit([{ op: 'set', ...where, value: knobValue({ name, form: form as 'fromAdd' | 'toAdd' | 'number' | 'color', times: knob?.times ?? (amount !== null && amount < 0 ? -1 : 1) }) }], 'Use knob')
                  // Without the knob the key keeps what the knob gives by default.
                  const was = def.params.find((p) => p.name === knob?.name)?.default
                  setValue(form, typeof was === 'number' ? was * (knob?.times ?? 1) : 0, typeof was === 'string' ? was : START_KEY_COLOR)
                }}
              />
            </div>
          )}
          {props.makeKnob && !knob && (form === 'fromAdd' || form === 'toAdd' || form === 'number' || (form === 'color' && typeof k.v === 'string')) && (
            <button
              type="button"
              className="tl-kp-link"
              disabled={disabled}
              onClick={() => {
                const made = newKnob(def, form === 'color' ? 'color' : 'number')
                const times = form !== 'color' && amount !== null && amount < 0 ? -1 : 1
                const start = form === 'color' ? (k.v as string) : Math.abs(amount ?? 0)
                props.onEdit([{ op: 'params', params: [...def.params, { ...made, label: lane, default: start }] }, { op: 'set', ...where, value: knobValue({ name: made.name, form: form as 'fromAdd' | 'toAdd' | 'number' | 'color', times }) }], 'Make it a knob')
              }}
            >
              Make it a knob
            </button>
          )}
          {knob && (form === 'fromAdd' || form === 'toAdd') && (
            <div className="tl-kp-row">
              <span className="tl-kp-label">Times</span>
              <NumberField label={`Times the knob, for the ${lane} key`} value={knob.times} unit="×" disabled={disabled} rules={{ step: 0.1, decimals: 2 }} onChange={(n) => props.onEdit([{ op: 'set', ...where, value: knobValue({ ...knob, times: n }) }], 'Change key')} />
            </div>
          )}
          {knob && <p className="tl-kp-note">{valueWords(k.v, def).replace('knob ', '')} (set per use in the Animation tab)</p>}
          {form === 'other' && <p className="tl-kp-note">{valueWords(k.v, def)}</p>}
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

const KNOB_TYPES: Record<ClipParam['type'], string> = { number: 'Number', color: 'Color', choice: 'Choice', text: 'Text' }

/**
 * The knobs of the open clip (spec A2, 3.4): values that each use of the animation sets for itself in the
 * Animation tab, such as the height of a hop. A key follows a knob through "Knob" in the selected key's
 * panel. A choice knob decides which lanes play: a lane's tag in the drawer says for which choice.
 * `choiceUses`: how many animations picked a choice of a knob, so that such a choice is not deleted.
 */
export function KnobsPanel(props: { def: ClipDef; disabled: boolean; choiceUses: (knob: string, value: string) => number; onEdit: (edits: ClipEdit[], label: string) => void; onClose: () => void; /** Inside the Studio's clip panel, which has its own heading (PR 5): no title, no close, the panel's width. */ embedded?: boolean }): React.JSX.Element {
  const { def, disabled } = props
  const save = (params: ClipParam[], label: string): void => props.onEdit([{ op: 'params', params }], label)
  const change = (name: string, patch: Partial<ClipParam>): void => save(def.params.map((p) => (p.name === name ? { ...p, ...patch } : p)), 'Change knob')
  /** What still needs a knob, so that it cannot be deleted: keys, the lanes of a choice, or how often the clip plays. */
  const neededBy = (p: ClipParam): string | null => {
    const keys = usesOfKnob(def, p.name)
    if (keys > 0) return `Used by ${keys} ${keys === 1 ? 'key' : 'keys'}`
    if (def.repeat?.$param === p.name) return 'Sets how many times it plays'
    if (def.tracks !== 'auto' && def.tracks.some((t) => t.when?.param === p.name)) return 'Chooses which lanes play'
    return null
  }
  return (
    <aside className={'tl-keypanel tl-knobs' + (props.embedded ? ' embedded' : '')} aria-label="Knobs" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {!props.embedded && (
        <div className="tl-kp-title">
          <b>Knobs</b>
          <span>of {def.name}</span>
          <button type="button" className="tl-kp-close" aria-label="Close the knobs" onClick={props.onClose}>
            <X size={13} aria-hidden />
          </button>
        </div>
      )}
      {def.params.length === 0 && <p className="tl-kp-note">A knob is a value that each use of this animation sets for itself, such as how high a hop goes. Add one, then pick it under “Knob” for a key.</p>}
      {def.params.map((p) => {
        const needed = neededBy(p)
        const choice = p.type === 'choice'
        const own = p.type === 'number' || p.type === 'color' || choice
        const choices = p.choices ?? []
        /** Why a choice cannot be deleted, or null. */
        const kept = (value: string): string | null => {
          const why = choiceNeeded(def, p, value)
          if (why) return why
          const n = props.choiceUses(p.name, value)
          return n > 0 ? `Picked by ${n === 1 ? '1 animation' : `${n} animations`}` : null
        }
        return (
          <div key={p.name} className="tl-knob" data-knob={p.name}>
            <div className="tl-kp-row">
              {own ? <TextField label={`Name of the knob ${p.label}`} value={p.label} disabled={disabled} onChange={(label) => label.trim() !== '' && change(p.name, { label })} /> : <span className="tl-knob-name">{p.label}</span>}
              <span className="tl-knob-type">{KNOB_TYPES[p.type]}</span>
              {own && (
                <button type="button" className="tl-kp-icon" disabled={disabled || needed !== null} title={needed ? `${needed}. Give those another value first.` : 'Delete this knob'} aria-label={`Delete the knob ${p.label}`} onClick={() => save(def.params.filter((x) => x.name !== p.name), 'Delete knob')}>
                  <Trash2 size={13} aria-hidden />
                </button>
              )}
            </div>
            {choice &&
              choices.map((c, n) => (
                <div key={c.value} className="tl-kp-row" data-choice={c.value}>
                  <span className="tl-kp-label">{n === 0 ? 'Choices' : ''}</span>
                  <TextField label={`Name of the choice ${c.label}`} value={c.label} disabled={disabled} onChange={(label) => label.trim() !== '' && change(p.name, { choices: choices.map((x) => (x.value === c.value ? { ...x, label: label.trim() } : x)) })} />
                  <button type="button" className="tl-kp-icon" disabled={disabled || kept(c.value) !== null} title={kept(c.value) ? `${kept(c.value)}.` : 'Delete this choice'} aria-label={`Delete the choice ${c.label}`} onClick={() => save(def.params.map((x) => (x.name === p.name ? { ...x, choices: choices.filter((y) => y.value !== c.value) } : x)), 'Delete choice')}>
                    <X size={13} aria-hidden />
                  </button>
                </div>
              ))}
            {choice && (
              <div className="tl-kp-row">
                <span className="tl-kp-label" />
                <button type="button" className="tl-kp-delete" disabled={disabled} aria-label={`Add a choice to ${p.label}`} onClick={() => save(def.params.map((x) => (x.name === p.name ? withChoice(x) : x)), 'Add choice')}>
                  <Plus size={13} aria-hidden />
                  Choice
                </button>
              </div>
            )}
            {own && (
              <div className="tl-kp-row">
                <span className="tl-kp-label">Starts as</span>
                {choice ? (
                  <SelectField label={`What the knob ${p.label} starts as`} value={String(p.default)} options={choices.map((c) => ({ value: c.value, label: c.label }))} disabled={disabled} onChange={(v) => change(p.name, { default: v })} />
                ) : p.type === 'number' ? (
                  <NumberField label={`What the knob ${p.label} starts as`} value={Number(p.default)} disabled={disabled} rules={{ step: 1, decimals: 2 }} onChange={(n) => change(p.name, { default: n })} />
                ) : (
                  <ColorField label={`What the knob ${p.label} starts as`} value={String(p.default)} disabled={disabled} onChange={(c) => change(p.name, { default: c })} />
                )}
              </div>
            )}
            {needed && <p className="tl-kp-note">{needed}.</p>}
          </div>
        )
      })}
      <div className="tl-knob-add">
        <button type="button" className="tl-kp-delete" disabled={disabled} onClick={() => save([...def.params, newKnob(def, 'number')], 'Add knob')}>
          <Plus size={13} aria-hidden />
          Number knob
        </button>
        <button type="button" className="tl-kp-delete" disabled={disabled} onClick={() => save([...def.params, newKnob(def, 'color')], 'Add knob')}>
          <Plus size={13} aria-hidden />
          Color knob
        </button>
        <button type="button" className="tl-kp-delete" disabled={disabled} onClick={() => save([...def.params, newChoiceKnob(def)], 'Add knob')}>
          <Plus size={13} aria-hidden />
          Choice knob
        </button>
      </div>
    </aside>
  )
}
