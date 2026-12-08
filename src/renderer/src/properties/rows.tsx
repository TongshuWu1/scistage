import { useState } from 'react'
import { Link, Unlink } from 'lucide-react'
import { boundsOf, hasMedia } from '@core/geometry'
import { getPath, setPath, sharedValue } from '@core/paths'
import type { Component } from '@core/schema'
import type { MenuItem } from '../ui'
import type { PropsCtx, RowDef } from './types'
import { ActionsField, ColorField, Half, NumberField, Row, SegmentedField, SelectField, SliderField, SwitchField, TextField } from './widgets'

/** "Copy value" keeps the value here until "Paste value" in another row (or on another object) uses it. */
let copied: { value: unknown } | null = null

/** The value the objects share at a path: undefined when none of them has it, null when they differ. */
function read<T>(targets: Component[], path: string): T | null | undefined {
  const v = sharedValue(targets, path)
  return v.mixed ? null : (v.value as T | undefined)
}

/** The objects a row is for: those that have its property, narrowed by `applies`. */
export function targetsOf(row: RowDef, items: Component[]): Component[] {
  const first = row.widget === 'vec2' ? row.paths[0] : row.path
  return items.filter((c) => getPath(c, first) !== undefined && (row.applies?.(c) ?? true))
}

/** The key that makes typing or dragging in one row a single undo step. */
const keyOf = (targets: Component[], what: string): string => `${targets.map((c) => c.id).join(',')}:${what}`

/** One row of a data-driven panel. Draws nothing when no selected object has the property. */
export function DataRow({ row, ctx }: { row: RowDef; ctx: PropsCtx }): React.JSX.Element | null {
  const targets = targetsOf(row, ctx.items)
  const [locked, setLocked] = useState<boolean | null>(null)
  if (targets.length === 0) return null

  if (row.widget === 'vec2') {
    const rules = row.rules?.(targets, ctx.deck.canvas) ?? {}
    // Pictures and video keep their shape unless the lock is taken off.
    const lock = row.lockAspect ? (locked ?? targets.every(hasMedia)) : false
    const set = (i: 0 | 1, v: number): void => {
      if (!lock) return ctx.update(targets, [{ path: row.paths[i], value: v }], keyOf(targets, row.paths[i]))
      // With the lock on, the other side follows in proportion, object by object.
      const changed = targets.flatMap((c) => {
        const b = boundsOf(c)
        const [from, other] = i === 0 ? [b.w, b.h] : [b.h, b.w]
        const first = setPath(c, row.paths[i], v)
        const both = first && setPath(first, row.paths[1 - i]!, Math.max(rules.min ?? 1, Math.round((other * v) / from)))
        return both ? [both] : []
      })
      ctx.replace(changed, keyOf(targets, row.paths[i]))
    }
    const a = read<number>(targets, row.paths[0])
    const b = read<number>(targets, row.paths[1])
    const resetTo = row.resetTo
    const menu: MenuItem[] = [
      ...(resetTo
        ? [
            {
              label: 'Reset to default',
              disabled: ctx.disabled,
              onClick: () =>
                ctx.replace(
                  targets.flatMap((c) => {
                    const [x, y] = resetTo(c)
                    const first = setPath(c, row.paths[0], x)
                    const both = first && setPath(first, row.paths[1], y)
                    return both ? [both] : []
                  }),
                  keyOf(targets, 'reset')
                )
            }
          ]
        : []),
      { label: 'Copy value', disabled: a == null || b == null, onClick: () => (copied = { value: [a, b] }) },
      {
        label: 'Paste value',
        disabled: ctx.disabled || !Array.isArray(copied?.value) || (copied.value as unknown[]).length !== 2,
        onClick: () => ctx.update(targets, (copied!.value as unknown[]).map((value, i) => ({ path: row.paths[i]!, value })), keyOf(targets, 'paste'))
      }
    ]
    return (
      <Row label={row.label} keywords={row.keywords} menu={menu}>
        <NumberField label={`${row.label} ${row.inner[0]}`} inner={row.inner[0]} value={a} rules={rules} onChange={(v) => set(0, v)} />
        <NumberField label={`${row.label} ${row.inner[1]}`} inner={row.inner[1]} value={b} rules={rules} onChange={(v) => set(1, v)} />
        {row.lockAspect && <ActionsField label="Proportions" actions={[{ icon: lock ? Link : Unlink, title: 'Lock aspect ratio', on: lock, onClick: () => setLocked(!lock) }]} />}
      </Row>
    )
  }

  const value = read<unknown>(targets, row.path)
  const set = (v: unknown): void => ctx.update(targets, [{ path: row.path, value: v }], keyOf(targets, row.path))
  const menu: MenuItem[] = [
    ...(row.reset !== undefined ? [{ label: 'Reset to default', disabled: ctx.disabled, onClick: () => set(row.reset) }] : []),
    { label: 'Copy value', disabled: value == null, onClick: () => (copied = { value }) },
    // A value that does not fit here is refused by the command, and the status bar says why.
    { label: 'Paste value', disabled: ctx.disabled || copied === null, onClick: () => copied && set(copied.value) }
  ]
  const common = { label: row.label, keywords: row.keywords, menu }

  switch (row.widget) {
    case 'number':
      return (
        <Row {...common}>
          <NumberField label={row.label} inner={row.inner} unit={row.unit} rules={row.rules} value={value as number | null} onChange={set} />
          <Half />
        </Row>
      )
    case 'slider':
      return (
        <Row {...common}>
          <SliderField label={row.label} value={value as number | null} onChange={set} />
        </Row>
      )
    case 'color':
      return (
        <Row {...common}>
          <ColorField label={row.label} value={value as string | null} none={row.none} first={row.first} onChange={set} />
        </Row>
      )
    case 'segmented':
      return (
        <Row {...common}>
          <SegmentedField label={row.label} value={value as string | null} options={row.options} onChange={set} />
        </Row>
      )
    case 'select':
      return (
        <Row {...common}>
          <SelectField label={row.label} value={value as string | null} options={row.options} onChange={set} />
        </Row>
      )
    case 'toggle':
      return (
        <Row {...common}>
          <SwitchField label={row.label} text={row.text} value={value as boolean | null} onChange={set} />
        </Row>
      )
    case 'text':
      return (
        <Row {...common}>
          <TextField label={row.label} value={value as string | null} placeholder={row.placeholder} onChange={set} />
        </Row>
      )
  }
}

/** Rows of data inside a panel that draws itself. */
export function DataRows({ rows, ctx }: { rows: RowDef[]; ctx: PropsCtx }): React.JSX.Element {
  return (
    <>
      {rows.map((r) => (
        <DataRow key={r.label + (r.widget === 'vec2' ? r.paths[0] : r.path)} row={r} ctx={ctx} />
      ))}
    </>
  )
}
