import { useState } from 'react'
import { ArrowRight, Ellipsis, Focus, MousePointerClick, Plus, Shapes, Trash2, Waypoints, X, type LucideIcon } from 'lucide-react'
import { CLIPS, clipDef, EASES, type EaseId } from '@core/clips'
import { clipNameTaken } from '@core/clipEdit'
import { KnobsPanel } from '../components/KeyPanel'
import type { ClipEdit } from '../components/Timeline'
import { knobUsed, moduleDef, OTHERS, FOCUSED, type AnyModule } from '@core/modules'
import type { Deck, ModuleDef, ModuleKnob } from '@core/schema'
import { PropPanel } from '../properties/Panel'
import { ColorField, Hint, NumberField, PropsUi, Row, SelectField, TextField } from '../properties/widgets'
import { ContextMenu, type MenuItem } from '../ui'
import { categoryLabel, CATEGORIES, CLICK_AGAIN, isBuiltIn, isLength, knobsLine, knobStart, partName, repeatsWords, seconds, slotColour, startWords } from './model'
import { addSlot, fixValue, isStored, makeKnob, removeKnob, removePart, removeSlot, SET_LABELS, setKnob, setPart, setPartClip, setSlot, setValue, slotRemoval, slotRemovalWords, useKnob, type Edit } from './edit'

/** Why nothing can be changed in a built-in module (spec A4c, 3). */
export const BUILT_IN_REASON = 'Built in, read only. Make a copy to change it.'

/** An edit of the open module: false when it was refused (the status line says why). */
export type OnEdit = (e: Edit, label: string, key?: string | null) => boolean

export function moduleIcon(def: AnyModule): LucideIcon {
  if (def.id === 'focus' || def.id === 'unfocus') return Focus
  if (def.start.kind === 'clicked') return MousePointerClick
  if (def.category === 'enter') return ArrowRight
  return Shapes
}

const TAKES = [
  { value: 'one', label: 'One object' },
  { value: 'many', label: 'One or more' },
  { value: 'opt-one', label: 'Optional, one' },
  { value: 'opt-many', label: 'Optional, any number' }
]
const takesOf = (s: { many: boolean; optional: boolean }): string => (s.optional ? (s.many ? 'opt-many' : 'opt-one') : s.many ? 'many' : 'one')
const slotTakes = (s: AnyModule['slots'][number]): string => (s.optional ? (s.many ? 'optional, any number' : 'optional, one') : s.many ? 'one or more' : 'one')
const REPEATS = [
  { value: 'no', label: 'No' },
  { value: 'forever', label: 'Forever' },
  { value: 'times', label: 'A number of times' }
]

/** The button beside a value that opens its menu (Make it a knob, a knob, a fixed value). */
function MenuButton({ label, items, disabled }: { label: string; items: MenuItem[]; disabled?: boolean }): React.JSX.Element {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  return (
    <>
      <button
        type="button"
        className="studio-value-menu"
        aria-label={label}
        aria-haspopup="menu"
        title={label}
        disabled={disabled}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ x: r.left, y: r.bottom + 4 })
        }}
      >
        <Ellipsis size={14} aria-hidden="true" />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}

/**
 * A name typed into the module (its name, a slot's or a knob's, a choice's): each good change is saved at once,
 * one undo step per field. An empty name is not saved: the field says what it needs and shows the stored name
 * again when it is left. At the limit the field stops and says so (A4c PR 3, items 4 and 5).
 */
export function NameText({ label, value, max, needs, onSave, problem }: { label: string; value: string; max?: { n: number; words: string }; needs: string; onSave: (v: string) => boolean; /** Why this name cannot be taken (a name another clip has), or null. */ problem?: (v: string) => string | null }): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const change = (v: string): void => {
    setDraft(v)
    const why = v.trim() === '' ? needs : (problem?.(v.trim()) ?? null)
    setInvalid(why !== null)
    if (why) return setNote(why)
    onSave(v)
    // A refused name is explained in the status line; the field keeps what was typed until it is left.
    setNote(max && v.length >= max.n ? `${max.words} can have ${max.n} characters.` : null)
  }
  return (
    <span className="studio-name">
      <label className="prop-field prop-text">
        <input
          type="text"
          aria-label={label}
          aria-invalid={invalid || undefined}
          title={value}
          maxLength={max?.n}
          value={draft ?? value}
          onChange={(e) => change(e.target.value)}
          onFocus={() => setDraft(value)}
          onBlur={() => (setDraft(null), setNote(null), setInvalid(false))}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
          }}
        />
      </label>
      {note && (
        <span className="studio-field-note" role="status">
          {note}
        </span>
      )}
    </span>
  )
}

/**
 * The Module panel (rail: Module, spec A4c 7): name, kind, description, slots, how it starts, knobs. A module of
 * one's own is changed here (A4c part 2); a built-in one stays read only.
 */
export function ModulePanel({ deck, def, values, slideNumber, onEdit, part }: { deck: Deck; def: AnyModule; values: Record<string, unknown>; slideNumber: number | null; onEdit: OnEdit | null; part: number | null }): React.JSX.Element {
  const builtIn = isBuiltIn(def)
  const own = !builtIn && onEdit ? (def as ModuleDef) : null
  const edit: OnEdit = onEdit ?? (() => false)
  const Icon = moduleIcon(def)
  const based = 'from' in def && def.from ? moduleDef(def.from, deck)?.name : null
  const line = slideNumber !== null ? knobsLine(def, slideNumber, values) : null
  const [asking, setAsking] = useState<{ slot: string; words: string } | null>(null)
  const [knobOpen, setKnobOpen] = useState<string | null>(null)
  const askRemove = (name: string): void => {
    if (!own) return
    const words = slotRemovalWords(own, name, slotRemoval(deck, own, name))
    if (words === null) edit(removeSlot(own, name), 'Remove slot')
    else setAsking({ slot: name, words })
  }
  return (
    <div className="studio-panel" title={builtIn ? BUILT_IN_REASON : undefined}>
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
      {builtIn && <p className="studio-reason">{BUILT_IN_REASON}</p>}
      <PropsUi.Provider value={{ query: '', disabled: !own }}>
        <PropPanel id="studio.module" title="Module">
          <Row label="Name">
            {own ? (
              <NameText label="Name" value={def.name} max={{ n: 80, words: 'A name' }} needs="A module needs a name." onSave={(v) => edit({ patch: { name: v } }, 'Rename module', `name:${def.id}`)} />
            ) : (
              <TextField label="Name" value={def.name} onChange={() => undefined} />
            )}
          </Row>
          <Row label="Kind">
            <SelectField label="Kind" value={def.category} options={CATEGORIES} onChange={(v) => edit({ patch: { category: v as ModuleDef['category'] } }, 'Change kind')} />
          </Row>
          <div className="prop-free studio-desc-block" data-row="Description">
            <span className="prop-label">Description</span>
            <textarea
              className="prop-field studio-desc"
              aria-label="Description"
              disabled={!own}
              maxLength={400}
              value={def.description}
              onChange={(e) => edit({ patch: { description: e.target.value } }, 'Change description', `desc:${def.id}`)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            {own && def.description.length >= 400 && (
              <span className="studio-field-note" role="status">
                A description can have 400 characters.
              </span>
            )}
          </div>
        </PropPanel>
        <PropPanel id="studio.slots" title="Slots">
          <div className="prop-free" data-row="Slots">
            <ul className="studio-rows" aria-label="Slots">
              {def.slots.map((s, i) => (
                <li key={s.name} className={'studio-row' + (own ? ' editable' : '')}>
                  <i className="studio-dot" style={{ ['--slot' as string]: slotColour(i) }} aria-hidden="true" />
                  {own ? (
                    <>
                      <NameText label={`Slot ${i + 1} name`} value={s.label} max={{ n: 60, words: 'A slot name' }} needs="A slot needs a name." onSave={(v) => edit(setSlot(own, s.name, { label: v }), 'Rename slot', `slot:${s.name}`)} />
                      <SelectField
                        label={`What ${s.label} takes`}
                        value={takesOf(s)}
                        options={TAKES}
                        onChange={(v) => edit(setSlot(own, s.name, { many: v === 'many' || v === 'opt-many', optional: v.startsWith('opt') }), 'Change slot')}
                      />
                      <button type="button" className="studio-x" aria-label={`Remove slot ${s.label}`} title={`Remove ${s.label}`} onClick={() => askRemove(s.name)}>
                        <X size={14} aria-hidden="true" />
                      </button>
                    </>
                  ) : (
                    <>
                      <span>{s.label}</span>
                      <span className="studio-row-end">{slotTakes(s)}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {asking && own && (
              <div className="studio-ask" role="alertdialog" aria-label="Remove slot?">
                <p>{asking.words}</p>
                <div className="studio-ask-buttons">
                  <button
                    type="button"
                    className="studio-ask-danger"
                    autoFocus
                    onClick={() => {
                      edit(removeSlot(own, asking.slot), 'Remove slot')
                      setAsking(null)
                    }}
                  >
                    Remove
                  </button>
                  <button type="button" onClick={() => setAsking(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <button type="button" className="studio-add" disabled={!own} onClick={() => own && edit(addSlot(own), 'Add slot')}>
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
              <SelectField label="Click again" value={def.start.mode} options={CLICK_AGAIN} onChange={(v) => own && own.start.kind === 'clicked' && edit({ patch: { start: { ...own.start, mode: v as 'toggle' | 'replay' } } }, 'Change Click again')} />
            </Row>
          )}
          {def.start.kind === 'open' && (own ? <RepeatsRows def={own} edit={edit} /> : (
            <Row label="Repeats">
              <span className="studio-plain">{repeatsWords(def.start.loop)}</span>
            </Row>
          ))}
        </PropPanel>
        <PropPanel id="studio.knobs" title="Knobs" extra={<span className="studio-muted studio-extra">each slide sets its own</span>}>
          <div className="prop-free" data-row="Knobs">
            {def.knobs.length === 0 ? (
              <Hint>No knobs: every slide plays it the same way.</Hint>
            ) : (
              <ul className="studio-rows" aria-label="Knobs">
                {def.knobs.map((k) => {
                  const used = knobUsed(def, k.name)
                  const open = own !== null && knobOpen === k.name
                  return (
                    <li key={k.name} className={'studio-row' + (used ? '' : ' unused') + (open ? ' open' : '')}>
                      <button type="button" className="studio-row-head" aria-expanded={own ? open : undefined} disabled={!own} onClick={() => setKnobOpen(open ? null : k.name)}>
                        <span>{k.label}</span>
                        {k.type === 'choice' && !k.shownWhen && <span className="studio-muted">{(k.choices ?? []).length} choices</span>}
                        {k.shownWhen && <span className="studio-muted">if {def.knobs.find((x) => x.name === k.shownWhen!.knob)?.choices?.find((c) => c.value === k.shownWhen!.is)?.label ?? k.shownWhen.is}</span>}
                        <span className="studio-row-end">{used ? knobStart(def, k.name) : 'not used'}</span>
                      </button>
                      {own && !used && (
                        <button type="button" className="studio-x" aria-label={`Remove knob ${k.label}`} title={`Remove ${k.label}: nothing uses it`} onClick={() => edit(removeKnob(own, k.name), 'Remove knob')}>
                          <X size={14} aria-hidden="true" />
                        </button>
                      )}
                      {open && own && <KnobSettings def={own} knob={k as ModuleKnob} edit={edit} />}
                    </li>
                  )
                })}
              </ul>
            )}
            {own && (
              <Hint>
                {part === null
                  ? 'To turn a value into a knob, select an effect on the timeline, then use the … beside its value: Make it a knob.'
                  : 'Use the … beside a value of the effect: Make it a knob.'}
              </Hint>
            )}
            {line && <Hint>{line}</Hint>}
          </div>
        </PropPanel>
      </PropsUi.Provider>
    </div>
  )
}

/** Repeats of a module that starts when the slide opens: No, Forever, or a number of times (A4c answer 2). */
function RepeatsRows({ def, edit }: { def: ModuleDef; edit: OnEdit }): React.JSX.Element | null {
  if (def.start.kind !== 'open') return null
  const loop = def.start.loop
  const set = (l: boolean | number): boolean => edit({ patch: { start: { kind: 'open', loop: l } } }, 'Change Repeats', 'repeats')
  return (
    <>
      <Row label="Repeats">
        <SelectField label="Repeats" value={loop === true ? 'forever' : loop === false ? 'no' : 'times'} options={REPEATS} onChange={(v) => set(v === 'forever' ? true : v === 'no' ? false : 2)} />
      </Row>
      {typeof loop === 'number' && (
        <Row label="Times">
          <NumberField label="Times" value={loop} rules={{ min: 1, max: 1000, step: 1 }} onChange={(n) => set(Math.round(n))} />
        </Row>
      )}
    </>
  )
}

/** A knob's settings, opened from its row (T4): its label, its starting value, its range or choice names, and when it shows. */
function KnobSettings({ def, knob, edit }: { def: ModuleDef; knob: ModuleKnob; edit: OnEdit }): React.JSX.Element {
  const key = (f: string): string => `knob:${knob.name}:${f}`
  const choiceKnobs = def.knobs.filter((k) => k.type === 'choice' && k.name !== knob.name)
  return (
    <div className="studio-knob-settings">
      <Row label="Name">
        <NameText label="Knob name" value={knob.label} max={{ n: 60, words: 'A knob name' }} needs="A knob needs a name." onSave={(v) => edit(setKnob(def, knob.name, { label: v }), 'Rename knob', key('label'))} />
      </Row>
      <Row label="Type">
        <span className="studio-plain">{knob.type === 'number' ? 'Number' : knob.type === 'choice' ? 'Choice' : 'Colour'}</span>
      </Row>
      {knob.type === 'number' && (
        <>
          <Row label="Starts as">
            <NumberField label="Starts as" value={Number(knob.default)} onChange={(n) => edit(setKnob(def, knob.name, { default: n }), 'Change knob', key('default'))} />
          </Row>
          <Row label="Smallest">
            <NumberField label="Smallest" value={knob.min} onChange={(n) => edit(setKnob(def, knob.name, { min: n }), 'Change knob', key('min'))} onEmpty={() => edit(setKnob(def, knob.name, { min: undefined }), 'Change knob')} />
          </Row>
          <Row label="Largest">
            <NumberField label="Largest" value={knob.max} onChange={(n) => edit(setKnob(def, knob.name, { max: n }), 'Change knob', key('max'))} onEmpty={() => edit(setKnob(def, knob.name, { max: undefined }), 'Change knob')} />
          </Row>
        </>
      )}
      {knob.type === 'choice' && (
        <>
          <Row label="Starts as">
            <SelectField label="Starts as" value={String(knob.default)} options={(knob.choices ?? []).map((c) => ({ value: c.value, label: c.label }))} onChange={(v) => edit(setKnob(def, knob.name, { default: v }), 'Change knob')} />
          </Row>
          {(knob.choices ?? []).map((c, i) => (
            <Row key={c.value} label={i === 0 ? 'Choices' : ''}>
              <NameText label={`Choice ${i + 1}`} value={c.label} needs="A choice needs a name." onSave={(v) => edit(setKnob(def, knob.name, { choices: (knob.choices ?? []).map((x) => (x.value === c.value ? { ...x, label: v } : x)) }), 'Rename choice', key(`choice:${c.value}`))} />
            </Row>
          ))}
        </>
      )}
      {knob.type === 'color' && (
        <Row label="Starts as">
          <TextField label="Starts as" value={String(knob.default)} onChange={(v) => edit(setKnob(def, knob.name, { default: v }), 'Change knob', key('default'))} />
        </Row>
      )}
      {choiceKnobs.length > 0 && (
        <Row label="Shown">
          <SelectField
            label="Shown"
            value={knob.shownWhen ? `${knob.shownWhen.knob}=${knob.shownWhen.is}` : 'always'}
            options={[{ value: 'always', label: 'Always' }, ...choiceKnobs.flatMap((k) => (k.choices ?? []).map((c) => ({ value: `${k.name}=${c.value}`, label: `When ${k.label} is ${c.label}` })))]}
            onChange={(v) => {
              const [k, is] = v.split('=')
              edit(setKnob(def, knob.name, { shownWhen: v === 'always' ? undefined : { knob: k!, is: is! } }), 'Change knob')
            }}
          />
        </Row>
      )}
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
 * The Effect panel (rail: Effect, spec A4c 8): one part's timing, its effect and when it plays. Changed here for a
 * module of one's own.
 */
export function EffectPanel({ deck, def, part, values, onShowOthers, onEdit }: { deck: Deck; def: AnyModule; part: number; values: Record<string, unknown>; onShowOthers: () => void; onEdit: OnEdit | null }): React.JSX.Element | null {
  const p = def.parts[part]
  if (!p) return null
  const builtIn = isBuiltIn(def)
  const own = !builtIn && onEdit ? (def as ModuleDef) : null
  const edit: OnEdit = onEdit ?? (() => false)
  const clip = clipDef(p.clip, deck)
  const slot = def.slots.find((s) => s.name === p.slot)
  const lenKnob = knobName(p.ms)
  const whenKnob = p.when ? def.knobs.find((k) => k.name === p.when!.knob) : undefined
  const choiceLabel = (v: string): string => whenKnob?.choices?.find((c) => c.value === v)?.label ?? v
  const others = whenKnob ? (whenKnob.choices ?? []).map((c) => c.value).filter((v) => v !== p.when!.is) : []
  const KINDS: Record<string, string> = { enter: 'Comes in', exit: 'Goes out', emphasis: 'Attention', change: 'Change' }
  const clipOptions = [...CLIPS.filter((c) => !c.importOnly), ...deck.clips].map((c) => ({ value: c.id, label: c.name, group: KINDS[c.kind] }))
  const k = (f: string): string => `part:${def.id}:${part}:${f}`
  const name = partName(def, part, deck)
  const numberKnobs = def.knobs.filter((x) => x.type === 'number')
  /** The menu beside a value: make it a knob, read it from another knob, or fix it for every slide. */
  const valueMenu = (field: string, ref: string | null, fixed: number | string | boolean, fits: ModuleKnob[]): MenuItem[] =>
    own
      ? [
          ...(ref ? [{ label: 'Fix it for all slides', onClick: () => edit(fixValue(own, part, field, fixed), `Fix ${name} value`) }] : [{ label: 'Make it a knob', onClick: () => edit(makeKnob(own, part, field, deck), 'Make it a knob') }]),
          ...fits.filter((x) => x.name !== ref).map((x, i) => ({ label: `Use the ${x.label} knob`, separatorBefore: i === 0, onClick: () => edit(useKnob(own, part, field, x.name), `Use ${x.label}`) }))
        ]
      : []
  const msShown = typeof p.ms === 'number' ? p.ms : (clip?.ms ?? 0)
  return (
    <div className="studio-panel" title={builtIn ? BUILT_IN_REASON : undefined}>
      <div className="studio-who">
        <span className="studio-who-icon" aria-hidden="true">
          <Waypoints size={16} />
        </span>
        <span>
          <b>{name}</b>
          <span className="studio-muted">
            Part of {def.name} · on {slotName(def, p.slot)}
          </span>
        </span>
      </div>
      {builtIn && <p className="studio-reason">{BUILT_IN_REASON}</p>}
      <PropsUi.Provider value={{ query: '', disabled: !own }}>
        <PropPanel id="studio.timing" title="Timing">
          <Row label="Starts after">
            <NumberField label="Starts after" value={p.at / 1000} unit="s" rules={{ min: 0, max: 600, step: 0.05 }} onChange={(v) => edit(setPart(own!, part, { at: Math.round(v * 1000) }), `Move ${name}`, k('at'))} />
          </Row>
          <Row label="Length">
            {lenKnob ? (
              <span className="prop-field studio-knob-field">
                <KnobPill def={def} name={lenKnob} />
              </span>
            ) : (
              <NumberField label="Length" value={msShown / 1000} unit="s" rules={{ min: 0, max: 600, step: 0.05 }} onChange={(v) => edit(setPart(own!, part, { ms: Math.round(v * 1000) }), `Change length of ${name}`, k('ms'))} />
            )}
            {own && <MenuButton label="Length options" items={valueMenu('ms', lenKnob, Number(values[lenKnob ?? ''] ?? msShown), numberKnobs)} />}
          </Row>
          <Row label="Curve">
            <SelectField
              label="Curve"
              value={String(p.ease ?? clip?.ease ?? 'smooth')}
              options={[...(Object.keys(EASES) as EaseId[]).map((id) => ({ value: id, label: EASES[id].name, group: 'Built in' })), ...deck.eases.map((e) => ({ value: e.id, label: e.name, group: 'In this presentation' }))]}
              onChange={(v) => edit(setPart(own!, part, { ease: v }), `Change curve of ${name}`)}
            />
          </Row>
          {(slot?.many || p.slot === OTHERS) && (
            <Row label="Stagger">
              <NumberField label="Stagger" value={(p.stagger ?? 0) / 1000} unit="s" rules={{ min: 0, max: 60, step: 0.05 }} onChange={(v) => edit(setPart(own!, part, { stagger: v > 0 ? Math.round(v * 1000) : undefined }), `Change stagger of ${name}`, k('stagger'))} />
            </Row>
          )}
        </PropPanel>
        <PropPanel id="studio.effect" title="Effect">
          <Row label="Kind">
            <SelectField label="Kind" value={p.clip} options={clipOptions} onChange={(v) => edit(setPartClip(own!, part, v, deck), `Change effect of ${name}`)} />
          </Row>
          {(clip?.params ?? []).map((param) => {
            const v = p.params?.[param.name]
            const kn = knobName(v)
            const shown = v === undefined || kn ? (kn ? (values[kn] ?? param.default) : param.default) : v
            const setParam = (x: number | string): boolean => edit(setPart(own!, part, { params: { ...(p.params ?? {}), [param.name]: x } }), `Change ${param.label} of ${name}`, k(`param:${param.name}`))
            const fits = def.knobs.filter((x) => x.type === param.type && (param.type !== 'choice' || (x.choices ?? []).every((c) => (param.choices ?? []).some((y) => y.value === c.value)))) as ModuleKnob[]
            return (
              <Row key={param.name} label={param.label}>
                {kn ? (
                  <span className="prop-field studio-knob-field">
                    <KnobPill def={def} name={kn} />
                  </span>
                ) : param.type === 'choice' ? (
                  <SelectField label={param.label} value={String(shown)} options={(param.choices ?? []).map((c) => ({ value: c.value, label: c.label }))} onChange={setParam} />
                ) : param.type === 'number' ? (
                  <NumberField label={param.label} value={Number(shown)} rules={{ min: param.min, max: param.max }} onChange={setParam} />
                ) : (
                  <TextField label={param.label} value={String(shown)} onChange={setParam} />
                )}
                {own && <MenuButton label={`${param.label} options`} items={valueMenu(`param:${param.name}`, kn, shown as number | string, fits)} />}
              </Row>
            )
          })}
          {Object.entries(p.set ?? {}).map(([path, v]) => {
            const stored = isStored(v)
            const inner = stored ? v.percent : v
            const kn = knobName(inner)
            const label = SET_LABELS[path] ?? path
            const save = (x: number | string): boolean => edit(setValue(own!, part, path, x), `Change ${label} of ${name}`, k(`set:${path}`))
            const type = typeof inner === 'string' || (kn && def.knobs.find((x) => x.name === kn)?.type === 'color') ? 'color' : 'number'
            const shown = kn ? values[kn] : stored ? (typeof inner === 'number' ? inner : 100) : inner
            const fits = def.knobs.filter((x) => x.type === type) as ModuleKnob[]
            return (
              <Row key={path} label={label}>
                {kn ? (
                  <span className="prop-field studio-knob-field">{valueWords(def, v)}</span>
                ) : stored ? (
                  <NumberField label={`${label} of ${name}`} value={Number(shown)} unit="% of its own" rules={{ min: 0, max: 100 }} onChange={save} />
                ) : type === 'color' ? (
                  <ColorField label={`${label} of ${name}`} value={String(shown)} plainOnly onChange={save} />
                ) : (
                  <NumberField label={`${label} of ${name}`} value={Number(shown)} onChange={save} />
                )}
                {own && <MenuButton label={`${label} options`} items={valueMenu(`set:${path}`, kn, shown as number | string, fits)} />}
              </Row>
            )
          })}
          {Object.entries(p.set ?? {}).some(([path, v]) => path.startsWith('layout.') && !knobName(v)) && <Hint>A fixed place: every object this module is used on goes here. Make it a knob to choose per slide.</Hint>}
          {(clip?.params ?? []).some((x) => knobName(p.params?.[x.name])) && <Hint>Each slide picks it. Use the … beside it to fix it for all slides.</Hint>}
          {lenKnob && isLength(def, lenKnob) && <Hint>Length comes from the {def.knobs.find((x) => x.name === lenKnob)?.label ?? lenKnob} knob: each slide sets it (starts as {seconds(Number(values[lenKnob] ?? 0))} here).</Hint>}
        </PropPanel>
        <PropPanel id="studio.when" title="Plays when">
          <div className="prop-free" data-row="Plays when">
            <SelectField
              label="Plays when"
              value={p.when ? `${p.when.knob}=${p.when.is}` : 'always'}
              options={[{ value: 'always', label: 'Always' }, ...def.knobs.filter((x) => x.type === 'choice').flatMap((kn) => (kn.choices ?? []).map((c) => ({ value: `${kn.name}=${c.value}`, label: `${kn.label} is ${c.label}` })))]}
              onChange={(v) => {
                const [kn, is] = v.split('=')
                edit(setPart(own!, part, { when: v === 'always' ? undefined : { knob: kn!, is: is! } }), `Change when ${name} plays`)
              }}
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
        <button type="button" className="studio-delete" disabled={!own} onClick={() => own && edit(removePart(own, part), `Delete ${name}`)}>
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

const CLIP_KINDS: Record<string, string> = { enter: 'Comes in', exit: 'Goes out', emphasis: 'Attention', change: 'Change' }

/**
 * The clip view's panel (A4c PR 3, design answer 3): the clip's name, kind, length and its values (the knobs each
 * animation that plays it sets), and where it plays. Its keys are on the timeline.
 */
export function ClipPanel({ deck, clipId, title, where, onRename, onLength, onKnobs }: { deck: Deck; clipId: string; title: string; where: string; onRename: (name: string) => boolean; onLength: (ms: number) => boolean; onKnobs: (edits: ClipEdit[], label: string) => void }): React.JSX.Element | null {
  const clip = deck.clips.find((x) => x.id === clipId)
  if (!clip) {
    // A built-in clip (PR 6): nothing of it changes here. No Name field until a copy exists (design).
    const builtIn = clipDef(clipId, deck)
    if (!builtIn) return null
    return (
      <div className="studio-panel studio-clip-panel">
        <div className="studio-who">
          <span className="studio-who-icon" aria-hidden="true">
            <Waypoints size={16} />
          </span>
          <span>
            <b>{title}</b>
            <span className="studio-muted">Built in · {CLIP_KINDS[builtIn.kind]}</span>
          </span>
        </div>
        <PropsUi.Provider value={{ query: '', disabled: true }}>
          <PropPanel id="studio.clip" title="Clip">
            <div className="prop-free" data-row="Built in">
              <Hint>{builtIn.tracks === 'auto' ? 'A plain Change works out what changes from the object before and after. Make my own, beside its keys, to shape it with keys.' : `${builtIn.name} is the same in every presentation. Make my own, beside its keys, to change its keys, its name and its knobs.`}</Hint>
            </div>
          </PropPanel>
        </PropsUi.Provider>
      </div>
    )
  }
  return (
    <div className="studio-panel studio-clip-panel">
      <div className="studio-who">
        <span className="studio-who-icon" aria-hidden="true">
          <Waypoints size={16} />
        </span>
        <span>
          <b>{clip.name}</b>
          <span className="studio-muted">Clip · {where}</span>
        </span>
      </div>
      <PropsUi.Provider value={{ query: '', disabled: false }}>
        <PropPanel id="studio.clip" title="Clip">
          <Row label="Name">
            <NameText label="Name" value={clip.name} max={{ n: 80, words: 'A name' }} needs="A clip needs a name." onSave={(v) => onRename(v.trim())} problem={(v) => (v !== clip.name && clipNameTaken(deck, v, clip.id) ? 'Another animation is already called that.' : null)} />
          </Row>
          <Row label="Kind">
            <span className="studio-plain">{CLIP_KINDS[clip.kind]}</span>
          </Row>
          <Row label="Length">
            <NumberField label="Length" value={clip.ms / 1000} unit="s" rules={{ min: 0, max: 600, step: 0.1, decimals: 2 }} onChange={(v) => onLength(Math.round(Number(v) * 1000))} />
          </Row>
        </PropPanel>
        <PropPanel id="studio.clipvalues" title="Knobs">
          <div className="prop-free" data-row="Knobs">
          {/* The Edit drawer's knob list (PR 5): add, name, start value, choices; a delete that is refused says why. */}
          {clip.params.length === 0 && <Hint>No knobs yet. Select a key and choose Make it a knob. Each animation that plays this clip can then set it.</Hint>}
          <KnobsPanel
            def={clip}
            disabled={false}
            embedded
            choiceUses={(knob, value) => deck.slides.flatMap((sl) => [...sl.beats.flatMap((b) => b.items), ...(sl.triggers ?? []).flatMap((t) => t.items)]).filter((i) => i.clip === clip.id && i.params?.[knob] === value).length}
            onEdit={onKnobs}
            onClose={() => undefined}
          />
          </div>
        </PropPanel>
      </PropsUi.Provider>
    </div>
  )
}
