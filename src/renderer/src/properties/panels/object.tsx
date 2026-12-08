import { layoutLimits } from '@core/limits'
import { keyOf } from '@core/shortcuts'
import { placedByHtml } from './flow'
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowDown, ArrowUp, BringToFront, Group, Lock, LockOpen, RotateCcw, RotateCw, SendToBack, Ungroup } from 'lucide-react'
import type { PanelDef } from '../types'
import { normalizeRotation } from '@core/schema'
import { sharedValue } from '@core/paths'
import type { PropsCtx } from '../types'
import { DataRows } from '../rows'
import { ActionsField, Hint, IconToggle, NumberField, Row, RowButton, SwitchField } from '../widgets'

/** How far the objects are turned. Each turns around its own centre. Lines have no angle: they are turned by moving an end. */
function RotationRow({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const targets = ctx.items.flatMap((c) => (c.type === 'line' ? [] : [c]))
  if (targets.length === 0) return null
  const key = `${targets.map((c) => c.id).join(',')}:rotation`
  const shared = sharedValue(targets, 'rotation')
  const set = (value: number): void => ctx.update(targets, [{ path: 'rotation', value }], key)
  const by = (d: number): void => ctx.replace(targets.map((c) => ({ ...c, rotation: normalizeRotation(c.rotation + d) })), `${key}:quarter`)
  return (
    <Row label="Rotation" keywords="transform rotate turn angle degrees tilt" menu={[{ label: 'Reset to default', disabled: ctx.disabled, onClick: () => set(0) }]}>
      <NumberField label="Rotation" unit="°" value={shared.mixed ? null : (shared.value as number)} rules={{ step: 1, decimals: 1 }} onChange={set} />
      <ActionsField
        label="Quarter turns"
        actions={[
          { icon: RotateCcw, title: 'Rotate 90° left', onClick: () => by(-90) },
          { icon: RotateCw, title: 'Rotate 90° right', onClick: () => by(90) }
        ]}
      />
    </Row>
  )
}

/** Where the object is and how big. Lines and groups have a box too, so the same rows serve every kind. */
export const transformPanel: PanelDef = {
  id: 'object.transform',
  tab: 'object',
  title: 'Position and size',
  // An object a flow layout places (or one placed freely in it) has Size and Placement instead.
  when: (ctx) => ctx.items.length > 0 && !ctx.items.every((c) => placedByHtml(ctx.slide, c)),
  rows: [
    { label: 'Position', keywords: 'transform x y left top move', widget: 'vec2', paths: ['layout.x', 'layout.y'], inner: ['X', 'Y'], rules: (_t, canvas) => ({ min: layoutLimits(canvas).minPos, max: layoutLimits(canvas).maxPos }) },
    {
      label: 'Size',
      keywords: 'transform width height w h resize',
      widget: 'vec2',
      paths: ['layout.w', 'layout.h'],
      inner: ['W', 'H'],
      lockAspect: true,
      // A line may be perfectly flat, so only boxes have a smallest size.
      rules: (targets, canvas) => ({ min: targets.some((c) => c.type === 'line') ? 1 : 20, max: layoutLimits(canvas).maxSize })
    }
  ],
  // Lock guards against slips of the mouse: a locked object does not move, resize or turn until it is unlocked.
  frozen: (ctx) => ctx.items.length > 0 && ctx.items.every((c) => c.locked),
  extra: (ctx) => {
    const all = ctx.items.every((c) => c.locked)
    return <IconToggle icon={all ? Lock : LockOpen} on={all} title={all ? 'Unlock' : 'Lock'} shortcut={keyOf('toggleLock')} disabled={ctx.disabled} onClick={() => ctx.update(ctx.items, [{ path: 'locked', value: !all }], 'lock', all ? 'Unlock' : 'Lock')} />
  },
  render: (ctx) => (
    <>
      <RotationRow ctx={ctx} />
      {ctx.items.every((c) => c.locked) && <Hint>Locked. Unlock to move or resize.</Hint>}
    </>
  )
}

/** A note under Transform while working inside a group. */
export const insideGroupPanel: PanelDef = {
  id: 'object.insideGroup',
  tab: 'object',
  title: 'Inside a group',
  when: (ctx) => ctx.items.length > 0 && ctx.inGroup,
  render: () => (
    <div className="prop-free">
      <Hint>Positions are measured from the corner of the group. Press Esc to go up one level.</Hint>
    </div>
  )
}

export const arrangePanel: PanelDef = {
  id: 'object.arrange',
  tab: 'object',
  title: 'Arrange',
  when: (ctx) => ctx.items.length > 0,
  render: (ctx) => (
    <>
      <Row label="Order" keywords="front back forward backward layer stack">
        <ActionsField
          label="Stacking order"
          actions={[
            { icon: SendToBack, title: 'Send to back', shortcut: keyOf('sendBack'), onClick: () => ctx.act.reorder('back') },
            { icon: ArrowDown, title: 'Send backward', shortcut: keyOf('sendBackward'), onClick: () => ctx.act.reorder('backward') },
            { icon: ArrowUp, title: 'Bring forward', shortcut: keyOf('bringForward'), onClick: () => ctx.act.reorder('forward') },
            { icon: BringToFront, title: 'Bring to front', shortcut: keyOf('bringFront'), onClick: () => ctx.act.reorder('front') }
          ]}
        />
      </Row>
      <Row label="Align" keywords="left center right top middle bottom">
        <ActionsField
          label={ctx.items.length === 1 ? 'Align to the slide' : 'Align to each other'}
          actions={[
            { icon: AlignStartVertical, title: 'Align left', onClick: () => ctx.act.align('left') },
            { icon: AlignCenterVertical, title: 'Align center', onClick: () => ctx.act.align('center') },
            { icon: AlignEndVertical, title: 'Align right', onClick: () => ctx.act.align('right') },
            { icon: AlignStartHorizontal, title: 'Align top', onClick: () => ctx.act.align('top') },
            { icon: AlignCenterHorizontal, title: 'Align middle', onClick: () => ctx.act.align('middle') },
            { icon: AlignEndHorizontal, title: 'Align bottom', onClick: () => ctx.act.align('bottom') }
          ]}
        />
      </Row>
      {ctx.items.length >= 3 && (
        <Row label="Distribute" keywords="space evenly gaps">
          <ActionsField
            label="Space evenly"
            actions={[
              { icon: AlignHorizontalDistributeCenter, title: 'Space evenly, left to right', onClick: () => ctx.act.distribute('horizontal') },
              { icon: AlignVerticalDistributeCenter, title: 'Space evenly, top to bottom', onClick: () => ctx.act.distribute('vertical') }
            ]}
          />
        </Row>
      )}
      {!ctx.inGroup && ctx.items.length >= 2 && (
        <Row label="Group" keywords="combine">
          <RowButton icon={Group} onClick={ctx.act.group} title="Ctrl+G">
            Group {ctx.items.length} objects
          </RowButton>
        </Row>
      )}
      {!ctx.inGroup && ctx.items.some((c) => c.type === 'group') && (
        <Row label={ctx.items.length >= 2 ? '' : 'Group'} keywords="ungroup split">
          <RowButton icon={Ungroup} onClick={ctx.act.ungroup} title="Ctrl+Shift+G">
            Ungroup
          </RowButton>
        </Row>
      )}
      {ctx.items.length === 1 && ctx.items[0]!.type === 'group' && <Hint>{ctx.items[0]!.children.length} objects that move and resize as one. Double-click the group to change something inside it.</Hint>}
    </>
  )
}

export const visibilityPanel: PanelDef = {
  id: 'object.visibility',
  tab: 'object',
  title: 'Visibility',
  when: (ctx) => ctx.items.length > 0,
  render: (ctx) => {
    const hidden = ctx.items.filter((c) => c.hidden).length
    const value = hidden === 0 ? false : hidden === ctx.items.length ? true : null
    return (
      <>
        <DataRows ctx={ctx} rows={[{ label: 'Opacity', keywords: 'transparent transparency see-through fade', widget: 'slider', path: 'props.opacity', applies: (c) => c.type === 'shape' || c.type === 'image', reset: 1 }]} />
        <Row label="Hide" keywords="hide hidden show eye visible while editing">
          <SwitchField label="Hide while editing" text="Hide while editing" value={value} onChange={(v) => ctx.update(ctx.items, [{ path: 'hidden', value: v }], 'hidden', v ? 'Hide' : 'Show')} />
        </Row>
        {value !== false && <Hint>Hidden only here, so you can reach what is under it. It still shows in the slide show and in every export.</Hint>}
      </>
    )
  }
}
