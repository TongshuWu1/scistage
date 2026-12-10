import { ArrowRight, Focus, MousePointerClick, Plus, Shapes, Trash2, Waypoints, type LucideIcon } from 'lucide-react'
import { CLIPS, easeName } from '@core/clips'
import { knobUsed, moduleDef, OTHERS, FOCUSED, type AnyModule } from '@core/modules'
import type { Deck } from '@core/schema'
import { PropPanel } from '../properties/Panel'
import { Hint, NumberField, PropsUi, Row, SelectField, TextField } from '../properties/widgets'
import { categoryLabel, CATEGORIES, CLICK_AGAIN, isBuiltIn, isLength, knobsLine, knobStart, partName, repeatsWords, seconds, slotColour, startWords } from './model'

/** Why nothing can be changed in a built-in module (spec A4c, 3). */
export const BUILT_IN_REASON = 'Built in, read only. Make a copy to change it.'
/** Until A4c part 2: the Studio shows a module of one's own but does not change it yet. */
export const NOT_YET_REASON = 'Changing a module in the Studio is not ready yet. Claude can change it for you.'

export function moduleIcon(def: AnyModule): LucideIcon {
  if (def.id === 'focus' || def.id === 'unfocus') return Focus
  if (def.start.kind === 'clicked') return MousePointerClick
  if (def.category === 'enter') return ArrowRight
  return Shapes
}

const slotTakes = (s: AnyModule['slots'][number]): string => (s.optional ? (s.many ? 'optional, any number' : 'optional, one') : s.many ? 'one or more' : 'one')
const noop = (): void => undefined

/**
 * The Module panel (rail: Module, spec A4c 7): name, kind, description, slots, how it starts, knobs. Read only in
 * A4c part 1; a built-in module stays read only for good.
 */
export function ModulePanel({ deck, def, values, slideNumber }: { deck: Deck; def: AnyModule; values: Record<string, unknown>; slideNumber: number | null }): React.JSX.Element {
  const builtIn = isBuiltIn(def)
  const reason = builtIn ? BUILT_IN_REASON : NOT_YET_REASON
  const Icon = moduleIcon(def)
  const based = 'from' in def && def.from ? moduleDef(def.from, deck)?.name : null
  const line = slideNumber !== null ? knobsLine(def, slideNumber, values) : null
  return (
    <div className="studio-panel" title={reason}>
      <div className="studio-who">
        <span className="studio-who-icon" aria-hidden="true">
          <Icon size={16} />
        </span>
        <span>
          <b>{def.name}</b>
          <span className="studio-muted">
            {categoryLabel(def.category)}
            {builtIn ? ' · built in' : based ? ` · based on ${based}` : ''}
          </span>
        </span>
      </div>
      <p className="studio-reason">{reason}</p>
      <PropsUi.Provider value={{ query: '', disabled: true }}>
        <PropPanel id="studio.module" title="Module">
          <Row label="Name">
            <TextField label="Name" value={def.name} onChange={noop} />
          </Row>
          <Row label="Kind">
            <SelectField label="Kind" value={def.category} options={CATEGORIES} onChange={noop} />
          </Row>
          <Row label="Description">
            <textarea className="prop-field studio-desc" aria-label="Description" disabled value={def.description} rows={4} readOnly />
          </Row>
        </PropPanel>
        <PropPanel id="studio.slots" title="Slots">
          <div className="prop-free" data-row="Slots">
            <ul className="studio-rows" aria-label="Slots">
              {def.slots.map((s, i) => (
                <li key={s.name} className="studio-row">
                  <i className="studio-dot" style={{ ['--slot' as string]: slotColour(i) }} aria-hidden="true" />
                  <span>{s.label}</span>
                  <span className="studio-row-end">{slotTakes(s)}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="studio-add" disabled>
              <Plus size={14} aria-hidden="true" />
              Add slot
            </button>
            <Hint>Filled on each slide, in its Animation tab.</Hint>
          </div>
        </PropPanel>
        <PropPanel id="studio.start" title="Start">
          <Row label="Starts">
            <span className="studio-plain">{startWords(def)}</span>
          </Row>
          {def.start.kind === 'clicked' && (
            <Row label="Click again">
              <SelectField label="Click again" value={def.start.mode} options={CLICK_AGAIN} onChange={noop} />
            </Row>
          )}
          {def.start.kind === 'open' && (
            <Row label="Repeats">
              <span className="studio-plain">{repeatsWords(def.start.loop)}</span>
            </Row>
          )}
        </PropPanel>
        <PropPanel id="studio.knobs" title="Knobs" extra={<span className="studio-muted studio-extra">each slide sets its own</span>}>
          <div className="prop-free" data-row="Knobs">
            {def.knobs.length === 0 ? (
              <Hint>No knobs: every slide plays it the same way.</Hint>
            ) : (
              <ul className="studio-rows" aria-label="Knobs">
                {def.knobs.map((k) => {
                  const used = knobUsed(def, k.name)
                  return (
                    <li key={k.name} className={'studio-row' + (used ? '' : ' unused')}>
                      <span>{k.label}</span>
                      {k.type === 'choice' && !k.shownWhen && <span className="studio-muted">{(k.choices ?? []).length} choices</span>}
                      {k.shownWhen && <span className="studio-muted">if {def.knobs.find((x) => x.name === k.shownWhen!.knob)?.choices?.find((c) => c.value === k.shownWhen!.is)?.label ?? k.shownWhen.is}</span>}
                      <span className="studio-row-end" title={used ? knobStart(def, k.name) : undefined}>{used ? knobStart(def, k.name) : 'not used'}</span>
                    </li>
                  )
                })}
              </ul>
            )}
            <button type="button" className="studio-add" disabled>
              <Plus size={14} aria-hidden="true" />
              Turn a value into a knob
            </button>
            {line && <Hint>{line}</Hint>}
          </div>
        </PropPanel>
      </PropsUi.Provider>
    </div>
  )
}

const slotName = (def: AnyModule, slot: string): string => (slot === OTHERS ? 'the other objects' : slot === FOCUSED ? 'the focused objects' : (def.slots.find((s) => s.name === slot)?.label ?? slot))

/** A value from a knob, shown as a small pill with the knob's name (spec A4c, W1). */
function KnobPill({ def, name }: { def: AnyModule; name: string }): React.JSX.Element {
  return <span className="studio-pill in-field">{def.knobs.find((k) => k.name === name)?.label ?? name}</span>
}
const knobName = (v: unknown): string | null => (typeof v === 'object' && v !== null && '$knob' in v ? String((v as { $knob: string }).$knob) : null)

/**
 * The Effect panel (rail: Effect, spec A4c 8): one part's timing, its effect and when it plays. Read only in A4c
 * part 1.
 */
export function EffectPanel({ deck, def, part, values, onShowOthers }: { deck: Deck; def: AnyModule; part: number; values: Record<string, unknown>; onShowOthers: () => void }): React.JSX.Element | null {
  const p = def.parts[part]
  if (!p) return null
  const builtIn = isBuiltIn(def)
  const reason = builtIn ? BUILT_IN_REASON : NOT_YET_REASON
  const clip = CLIPS.find((c) => c.id === p.clip) ?? deck.clips.find((c) => c.id === p.clip)
  const slot = def.slots.find((s) => s.name === p.slot)
  const lenKnob = knobName(p.ms)
  const whenKnob = p.when ? def.knobs.find((k) => k.name === p.when!.knob) : undefined
  const choiceLabel = (v: string): string => whenKnob?.choices?.find((c) => c.value === v)?.label ?? v
  const others = whenKnob ? (whenKnob.choices ?? []).map((c) => c.value).filter((v) => v !== p.when!.is) : []
  const clipOptions = [...CLIPS.filter((c) => !c.importOnly), ...deck.clips].map((c) => ({ value: c.id, label: c.name }))
  return (
    <div className="studio-panel" title={reason}>
      <div className="studio-who">
        <span className="studio-who-icon" aria-hidden="true">
          <Waypoints size={16} />
        </span>
        <span>
          <b>{partName(def, part, deck)}</b>
          <span className="studio-muted">
            Part of {def.name} · on {slotName(def, p.slot)}
          </span>
        </span>
      </div>
      <p className="studio-reason">{reason}</p>
      <PropsUi.Provider value={{ query: '', disabled: true }}>
        <PropPanel id="studio.timing" title="Timing">
          <Row label="Starts after">
            <NumberField label="Starts after" value={p.at / 1000} unit="s" onChange={noop} />
          </Row>
          <Row label="Length">
            {lenKnob ? (
              <span className="prop-field studio-knob-field">
                <KnobPill def={def} name={lenKnob} />
              </span>
            ) : (
              <NumberField label="Length" value={(typeof p.ms === 'number' ? p.ms : (clip?.ms ?? 0)) / 1000} unit="s" onChange={noop} />
            )}
          </Row>
          <Row label="Curve">
            <span className="prop-field studio-knob-field">{easeName(p.ease ?? clip?.ease ?? 'smooth', deck)}</span>
          </Row>
          {(slot?.many || p.slot === OTHERS) && (
            <Row label="Stagger">
              <NumberField label="Stagger" value={(p.stagger ?? 0) / 1000} unit="s" onChange={noop} />
            </Row>
          )}
        </PropPanel>
        <PropPanel id="studio.effect" title="Effect">
          <Row label="Kind">
            <SelectField label="Kind" value={p.clip} options={clipOptions} onChange={noop} />
          </Row>
          {(clip?.params ?? []).map((param) => {
            const v = p.params?.[param.name]
            const k = knobName(v)
            const shown = v === undefined ? param.default : v
            return (
              <Row key={param.name} label={param.label}>
                {k ? (
                  <span className="prop-field studio-knob-field">
                    <KnobPill def={def} name={k} />
                  </span>
                ) : param.type === 'choice' ? (
                  <SelectField label={param.label} value={String(shown)} options={(param.choices ?? []).map((c) => ({ value: c.value, label: c.label }))} onChange={noop} />
                ) : param.type === 'number' ? (
                  <NumberField label={param.label} value={Number(shown)} onChange={noop} />
                ) : (
                  <TextField label={param.label} value={String(shown)} onChange={noop} />
                )}
              </Row>
            )
          })}
          {Object.entries(p.set ?? {}).map(([path, v]) => (
            <Row key={path} label={path === 'props.opacity' ? 'Opacity' : path}>
              <span className="prop-field studio-knob-field">{valueWords(def, v)}</span>
            </Row>
          ))}
          {(clip?.params ?? []).some((x) => knobName(p.params?.[x.name])) && <Hint>Each slide picks it. Choose a value here to fix it for all slides.</Hint>}
          {lenKnob && isLength(def, lenKnob) && <Hint>Length comes from the {def.knobs.find((k) => k.name === lenKnob)?.label ?? lenKnob} knob: each slide sets it (starts as {seconds(Number(values[lenKnob] ?? 0))} here).</Hint>}
        </PropPanel>
        <PropPanel id="studio.when" title="Plays when">
          <div className="prop-free" data-row="Plays when">
            <SelectField
              label="Plays when"
              value={p.when ? `${p.when.knob}=${p.when.is}` : 'always'}
              options={[{ value: 'always', label: 'Always' }, ...(whenKnob ? (whenKnob.choices ?? []).map((c) => ({ value: `${whenKnob.name}=${c.value}`, label: `${whenKnob.label} is ${c.label}` })) : [])]}
              onChange={noop}
            />
            {p.when && others.length > 0 && (
              <p className="prop-hint">
                Slides whose {whenKnob?.label ?? p.when.knob} is {others.map(choiceLabel).join(' or ')} play other parts, with their own timing.{' '}
                <button type="button" className="studio-link" onClick={onShowOthers}>
                  Show them
                </button>
              </p>
            )}
          </div>
        </PropPanel>
        <button type="button" className="studio-delete" disabled>
          <Trash2 size={14} aria-hidden="true" />
          Delete effect
        </button>
      </PropsUi.Provider>
    </div>
  )
}

/** A value of `set`: a knob pill, "its own opacity × Dim", or the value. */
function valueWords(def: AnyModule, v: unknown): React.ReactNode {
  const k = knobName(v)
  if (k) return <KnobPill def={def} name={k} />
  if (typeof v === 'object' && v !== null && '$stored' in v) {
    const pct = knobName((v as { percent?: unknown }).percent)
    return pct ? (
      <>
        its own × <KnobPill def={def} name={pct} />
      </>
    ) : (
      'its own'
    )
  }
  return String(v)
}
