import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { originalUnits, ruleDecls, setRule } from '@core/css'
import { walkTree } from '@core/html'
import type { Component, Deck } from '@core/schema'
import type { PanelDef, PropsCtx } from '../types'
import { Hint, Row } from '../widgets'
import { ContextMenu, Icon } from '../../ui'
import { setClassPreview } from '../../html/sheets'

/**
 * Class styles (spec I 4, look-mockups/flow-layout-i5.html), the "named styles" of the import study. An
 * object of an imported deck looks the way its classes say. A value changed in HTML style is kept on this
 * object only (an override); here the person sees the class's rule with those values in it, how many
 * objects use the class, and chooses: keep them on this object, or change the class for all of them.
 * Hovering "Change all" shows the result on the slide before anything is saved. One undo step either way.
 */

/** Overrides that place or size one object in its layout: they never go into a class. */
const PLACE_KEYS = new Set(['position', 'left', 'top', 'right', 'bottom', 'inset', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'flex', 'flex-grow', 'flex-shrink', 'flex-basis', 'align-self', 'justify-self', 'box-sizing', 'margin', 'order', 'grid-column', 'grid-row', 'grid-area'])

/** The overrides of an object that are about its look, so they could belong to a class. */
export const lookOverrides = (c: Component): Record<string, string> => Object.fromEntries(Object.entries(c.html?.style ?? {}).filter(([k]) => !PLACE_KEYS.has(k)))

/** How many objects, on how many slides, wear this class. */
export function classUse(deck: Deck, cls: string): { objects: number; slides: number } {
  let objects = 0
  let slides = 0
  for (const s of deck.slides) {
    const n = walkTree(s.components).filter((c) => c.html?.classes?.includes(cls)).length + (s.root?.html.classes?.includes(cls) ? 1 : 0)
    objects += n
    if (n > 0) slides++
  }
  return { objects, slides }
}

const only = (ctx: PropsCtx): Component | null => (ctx.items.length === 1 && ctx.items[0]!.html ? ctx.items[0]! : null)

/** What to call the object in the buttons: its class when that reads as a word ("card"), else "object". */
const noun = (cls: string): string => (/^[a-z][a-z-]{1,14}$/.test(cls) ? cls.replace(/-/g, ' ') : 'object')

function ClassStyles({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const c = only(ctx)
  const classes = c?.html?.classes ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; cls: string } | null>(null)
  /** The overrides the person chose to keep on this object, so the question is not asked again for them. */
  const [kept, setKept] = useState<{ id: string; look: string } | null>(null)
  // No preview is left behind when the selection or the panel goes away.
  useEffect(() => () => setClassPreview(null), [c?.id])
  if (!c) return null
  const cls = chosen && classes.includes(chosen) ? chosen : (classes[0] ?? null)
  const look = lookOverrides(c)
  const lookKey = JSON.stringify(look)
  const pending = Object.keys(look).length > 0 && !(kept?.id === c.id && kept.look === lookKey)
  const css = ctx.deck.styles?.css ?? ''
  const selector = cls ? `.${cls}` : null
  const decls = selector ? (ruleDecls(css, selector) ?? []) : []
  const use = cls ? classUse(ctx.deck, cls) : { objects: 0, slides: 0 }
  const word = cls ? noun(cls) : 'object'
  const setClasses = (add: string[], remove: string[], label: string): void => {
    ctx.execute('html.setClasses', { slideId: ctx.slide.id, ids: [c.id], add, remove }, { label })
  }
  const showPreview = (): void => {
    if (!selector || !pending) return
    const others = use.slides - (ctx.slide.components.length > 0 && walkTree(ctx.slide.components).some((k) => k.html?.classes?.includes(cls!)) ? 1 : 0)
    setClassPreview({ css: setRule(css, selector, look), caption: `Preview: every ${selector} on this slide changes.${others > 0 ? ` ${others} more slide${others === 1 ? ' uses' : 's use'} it.` : ''}` })
  }
  const changeAll = (): void => {
    if (!selector) return
    setClassPreview(null)
    // Two commands, one undo step: the class gets the values, the object gives up its own copies.
    const key = `class:${c.id}:${Date.now()}`
    const label = `Change ${selector}`
    const a = ctx.execute('css.setRule', { selector, set: look }, { label, key })
    if (a.ok) ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids: [c.id], set: Object.fromEntries(Object.keys(look).map((k) => [k, null])) }, { label, key })
  }
  // The rule as the stylesheet has it, with this object's values in it, tinted.
  // Shown in the units the deck's author wrote (vh, rem), never SciStage's internal rewrite (cqh, --ss-rem).
  const lines: { prop: string; value: string; changed: boolean }[] = decls.map((d) => ({ prop: d.prop, value: originalUnits(look[d.prop] ?? d.value + (d.important ? ' !important' : '')), changed: pending && look[d.prop] !== undefined && look[d.prop] !== d.value }))
  if (pending) for (const [k, v] of Object.entries(look)) if (!decls.some((d) => d.prop === k)) lines.push({ prop: k, value: originalUnits(v), changed: true })
  return (
    <>
      <Row label="Classes" keywords="class css style name chip">
        <div className="class-chips">
          {classes.map((k) => (
            <button
              key={k}
              type="button"
              className="class-chip"
              aria-pressed={k === cls}
              title={`.${k}`}
              onClick={() => setChosen(k)}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, cls: k })
              }}
            >
              {k}
            </button>
          ))}
          {adding === null ? (
            <button type="button" className="class-chip add" disabled={ctx.disabled} onClick={() => setAdding('')}>
              <Icon of={Plus} size={12} />
              Add
            </button>
          ) : (
            <input
              className="class-chip-input"
              aria-label="New class"
              autoFocus
              value={adding}
              placeholder="class name"
              onChange={(e) => setAdding(e.target.value.replace(/[\s"'<>.]/g, ''))}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && adding) {
                  setClasses([adding], [], 'Add class')
                  setChosen(adding)
                  setAdding(null)
                }
                if (e.key === 'Escape') setAdding(null)
              }}
              onBlur={() => setAdding(null)}
            />
          )}
        </div>
      </Row>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={[{ label: `Remove .${menu.cls} from this ${word}`, disabled: ctx.disabled, onClick: () => setClasses([], [menu.cls], 'Remove class') }]} onClose={() => setMenu(null)} />}
      {selector && (
        <pre className="class-rule" aria-label={`The ${selector} rule`}>
          <span className="sel">{selector}</span> {'{'}
          {lines.length === 0 && <span className="empty">{'\n  '}/* no rule of its own yet */</span>}
          {lines.map((l) => (
            <span key={l.prop}>
              {'\n  '}
              {l.prop}: <span className={l.changed ? 'changed' : undefined}>{l.value}</span>;
            </span>
          ))}
          {'\n}'}
        </pre>
      )}
      {selector && pending && (
        <>
          <div className="class-warn" role="note">
            <b>
              {use.objects === 1 ? 'Used only by this object.' : `Used by ${use.objects} objects on ${use.slides} slide${use.slides === 1 ? '' : 's'}.`}
            </b>{' '}
            {use.objects === 1 ? 'Saving changes the class, so anything you give it later looks the same.' : `Saving changes all of them. To change only this ${word}, keep it as its own style.`}
          </div>
          <div className="class-actions">
            <button type="button" className="class-btn" disabled={ctx.disabled} onClick={() => setKept({ id: c.id, look: lookKey })}>
              Only this {word}
            </button>
            <button type="button" className="class-btn primary" disabled={ctx.disabled} onPointerEnter={showPreview} onPointerLeave={() => setClassPreview(null)} onFocus={showPreview} onBlur={() => setClassPreview(null)} onClick={changeAll}>
              {use.objects === 1 ? 'Save to class' : `Change all ${use.objects}`}
            </button>
          </div>
          <Hint>Undo puts every {word} back in one step.</Hint>
        </>
      )}
      {selector && !pending && <Hint>{Object.keys(look).length > 0 ? `Kept as this ${word}’s own style.` : `Change a value in HTML style above, then choose: only this ${word}, or every ${selector}.`}</Hint>}
      {!selector && <Hint>No classes. Add one to style this object together with others.</Hint>}
    </>
  )
}

export const classStylesPanel: PanelDef = {
  id: 'style.classes',
  tab: 'style',
  title: 'Class styles',
  defaultOpen: false,
  when: (ctx) => only(ctx) !== null && ctx.deck.styles !== undefined,
  extra: () => <span className="flow-note">advanced</span>,
  render: (ctx) => <ClassStyles ctx={ctx} />
}
