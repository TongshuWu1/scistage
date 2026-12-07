import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowDown, ArrowUp, BringToFront, Group, SendToBack, Ungroup } from 'lucide-react'
import type { PanelDef } from '../types'
import { ActionsField, Hint, Row, RowButton } from '../widgets'

/** Where the object is and how big. Lines and groups have a box too, so the same rows serve every kind. */
export const transformPanel: PanelDef = {
  id: 'object.transform',
  tab: 'object',
  title: 'Transform',
  when: (ctx) => ctx.items.length > 0,
  rows: [
    { label: 'Position', keywords: 'x y left top move', widget: 'vec2', paths: ['layout.x', 'layout.y'], inner: ['X', 'Y'] },
    {
      label: 'Size',
      keywords: 'width height w h resize',
      widget: 'vec2',
      paths: ['layout.w', 'layout.h'],
      inner: ['W', 'H'],
      lockAspect: true,
      // A line may be perfectly flat, so only boxes have a smallest size.
      rules: (targets) => ({ min: targets.some((c) => c.type === 'line') ? 1 : 20 })
    }
  ],
  render: undefined
}

/** A note under Transform while working inside a group. */
export const insideGroupPanel: PanelDef = {
  id: 'object.insideGroup',
  tab: 'object',
  title: 'Inside a group',
  when: (ctx) => ctx.items.length > 0 && ctx.inGroup,
  render: () => (
    <div className="prop-free">
      <Hint>Positions are measured from the corner of the group. Press Esc to go back to the slide.</Hint>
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
            { icon: SendToBack, title: 'Send to back', shortcut: 'Ctrl+Shift+[', onClick: () => ctx.act.reorder('back') },
            { icon: ArrowDown, title: 'Send backward', shortcut: 'Ctrl+[', onClick: () => ctx.act.reorder('backward') },
            { icon: ArrowUp, title: 'Bring forward', shortcut: 'Ctrl+]', onClick: () => ctx.act.reorder('forward') },
            { icon: BringToFront, title: 'Bring to front', shortcut: 'Ctrl+Shift+]', onClick: () => ctx.act.reorder('front') }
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
  kinds: ['shape', 'image'],
  rows: [{ label: 'Opacity', keywords: 'transparent transparency see-through fade', widget: 'slider', path: 'props.opacity', reset: 1 }]
}
