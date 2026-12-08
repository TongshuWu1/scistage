import { useLayoutEffect, useRef, useState } from 'react'
import { AlignStartVertical, Bold, CopyPlus, Crop, Ellipsis, Group, PaintBucket, Play, Replace, Scissors, Square, TextAlignCenter, TextAlignEnd, TextAlignStart, Type, Ungroup, type LucideIcon } from 'lucide-react'
import { sharedValue } from '@core/paths'
import { contentAfterBoxChange } from '@core/richtext'
import type { Component } from '@core/schema'
import { resolveColor } from '@core/theme'
import { keyOf as shortcutKey } from '@core/shortcuts'
import type { PropsCtx } from '../properties/types'
import { Icon, IconButton, Tooltip } from '../ui'
import { ColorPicker } from './ColorPicker'
import { useTheme } from './Theme'

type TextLike = Extract<Component, { type: 'text' | 'shape' }>
const SIZES = [18, 20, 24, 28, 32, 36, 40, 48, 60, 72, 84, 96, 120]
const ALIGN_ICONS: Record<string, LucideIcon> = { left: TextAlignStart, center: TextAlignCenter, right: TextAlignEnd }
const NEXT_ALIGN: Record<string, 'left' | 'center' | 'right'> = { left: 'center', center: 'right', right: 'left' }
const GAP = 12

const shared = <T,>(list: Component[], path: string): T | null => {
  const v = sharedValue(list, path)
  return v.mixed || v.value === undefined ? null : (v.value as T)
}
const keyOf = (list: Component[], what: string): string => `${list.map((c) => c.id).join(',')}:${what}`

/**
 * The small bar that floats above the selection with the few things done most often to it.
 * Everything in it is also in the Properties dock and the right-click list, and runs the same commands.
 * It is drawn over the window (not inside the slide), so the slide's zoom does not change its size.
 * Delete is not in it (W1): a slip of the mouse on a bar over the slide must not remove anything. Delete key, right-click and More.
 */
export function MiniToolbar(props: {
  ctx: PropsCtx
  /** Open the right-click list at this point of the window. */
  onMore: (x: number, y: number) => void
  /** Open a submenu-like list (align and distribute) under a button. */
  onAlignMenu: (x: number, y: number) => void
  /** Show the Media tab of the Properties dock (for trimming a video). */
  onShowMedia: () => void
}): React.JSX.Element | null {
  const { ctx } = props
  const theme = useTheme()
  const bar = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [, redraw] = useState(0)
  const selectedIds = ctx.items.map((c) => c.id)

  // Beside the selection where it covers nothing else (W1), else above it, or below it when there is no room. Measured after every draw, because the selection moves with the deck.
  useLayoutEffect(() => {
    const el = bar.current
    const canvas = document.querySelector('main.canvas')?.getBoundingClientRect()
    // The slide area ends where the click strip (and the timeline and notes under it) begin: the bar never lies on those.
    const strip = document.querySelector('main.canvas .step-strip')?.getBoundingClientRect()
    const area = canvas && strip && strip.top > canvas.top ? { top: canvas.top, left: canvas.left, right: canvas.right, bottom: strip.top } : canvas
    const boxes = [...document.querySelectorAll('main.canvas .overlay .selection')].map((s) => s.getBoundingClientRect())
    if (!el || !area || boxes.length === 0) return setPos((old) => (old === null ? old : null))
    const left = Math.min(...boxes.map((b) => b.left))
    const right = Math.max(...boxes.map((b) => b.right))
    // The Closed | Open pill over a selected object's top edge (C2.1) counts as part of it: the bar goes above it.
    const pills = [...document.querySelectorAll('main.canvas .state-pill')].map((p) => p.getBoundingClientRect()).filter((p) => boxes.some((b) => p.left < b.right && p.right > b.left && p.top < b.top && p.bottom > b.top))
    const top = Math.min(...boxes.map((b) => b.top), ...pills.map((p) => p.top))
    const bottom = Math.max(...boxes.map((b) => b.bottom))
    // Its layout size, not its drawn one: it grows in with a short scale animation, and a size measured mid-way
    // let it poke past the slide area's right edge (audit F3).
    const [w, h] = [el.offsetWidth, el.offsetHeight]
    const clampX = (v: number): number => Math.min(Math.max(v, area.left + 4), area.right - w - 4)
    const x = clampX((left + right) / 2 - w / 2)
    const above = top - GAP - h
    const below = bottom + GAP
    // The banner of an editing mode over the slide (cleanup C1.3) is never covered: the bar goes below instead.
    const banners = [...document.querySelectorAll('main.canvas .mode-banner')].map((c) => c.getBoundingClientRect())
    const overlaps = (list: DOMRect[], px: number, y: number): boolean => list.some((o) => o.left < px + w && o.right > px && o.top < y + h && o.bottom > y)
    const fitsAt = (px: number, y: number): boolean => px >= area.left + 4 && px + w <= area.right - 4 && y >= area.top + 4 && y + h <= area.bottom - 4 && !overlaps(banners, px, y)
    const fits = (y: number): boolean => fitsAt(x, y)
    // Other objects the bar would lie on: a click meant for one of them must never land on the bar (W1).
    const ids = new Set(selectedIds)
    const others = [...document.querySelectorAll<HTMLElement>('main.canvas .comp.editable')].filter((c) => !ids.has(c.dataset['id'] ?? '')).map((c) => c.getBoundingClientRect())
    // The way the selected object takes on this click, with its handles (spec A2): the bar keeps off it too.
    others.push(...[...document.querySelectorAll('main.canvas .motion-path.on :is(.mp-dot, .mp-end, .mp-handle)')].map((c) => c.getBoundingClientRect()))
    // No room above or below: it would lie on its own object. While a key of the timeline is selected the key's
    // panel is where the editing happens, so the bar steps aside; otherwise it stays at the top of the slide area.
    if (!fits(above) && !fits(below) && document.querySelector('.timeline .tl-key.sel')) return setPos((old) => (old === null ? old : null))
    // The first of above, below, left and right that is inside the slide area and lies on no other object; then the
    // top or bottom edge of the slide area (rows of full-width text leave no gap the bar fits in, but the margin round the slide does).
    const middle = Math.min(Math.max((top + bottom) / 2 - h / 2, area.top + 4), area.bottom - h - 4)
    const spots: Array<[number, number]> = [
      [x, above],
      [x, below],
      [left - GAP - w, middle],
      [right + GAP, middle],
      [x, area.top + 4],
      [x, area.bottom - h - 4]
    ]
    const free = spots.find(([px, py]) => fitsAt(px, py) && !overlaps(others, px, py))
    // None is free: above when it fits, else below, else the top of the slide area (as before W1).
    const [bx, y] = free ?? [x, fits(above) ? above : fits(below) ? below : Math.max(area.top + 4, above)]
    el.dataset['spot'] = free ? String(spots.indexOf(free)) : 'fallback'
    const next = { left: Math.round(bx), top: Math.round(y) }
    setPos((old) => (old && old.left === next.left && old.top === next.top ? old : next))
  })
  // The window or the panels beside the slide changed size: measure again.
  const stage = document.querySelector('main.canvas .stage-outer')
  useLayoutEffect(() => {
    const area = document.querySelector('main.canvas')
    if (!area) return
    const ro = new ResizeObserver(() => redraw((n) => n + 1))
    ro.observe(area)
    // The slide itself gets smaller and larger with the timeline under it, without the area changing size.
    if (stage) ro.observe(stage)
    return () => ro.disconnect()
  }, [stage])

  const items = ctx.items
  if (items.length === 0) return null
  const one = items.length === 1 ? items[0]! : null
  const texts = items.filter((c): c is TextLike => c.type === 'text' || c.type === 'shape')
  const allText = texts.length === items.length
  const shapes = items.filter((c) => c.type === 'shape')
  const setBox = (patch: Record<string, unknown>, what: string): void =>
    ctx.replace(texts.map((c) => ({ ...c, props: { ...c.props, ...patch, content: contentAfterBoxChange(c.props.content, Object.keys(patch)) } }) as Component), keyOf(texts, what))
  const under = (e: React.MouseEvent): [number, number] => {
    const b = e.currentTarget.getBoundingClientRect()
    return [Math.round(b.left), Math.round(b.bottom + 4)]
  }

  const fill = shared<string>(shapes, 'props.fill')
  const color = shared<string>(texts, 'props.color')
  const bold = shared<boolean>(texts, 'props.bold') === true
  const size = shared<number>(texts, 'props.fontSize')
  const alignNow = shared<'left' | 'center' | 'right'>(texts, 'props.align')
  const sizes = size !== null && !SIZES.includes(size) ? [...SIZES, size].sort((a, b) => a - b) : SIZES
  const swatch = (v: string | null): React.CSSProperties => ({ background: v === null ? 'transparent' : resolveColor(v, theme) })

  return (
    <div ref={bar} className="mini-toolbar" role="toolbar" aria-label="Quick actions for the selection" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }} onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      {allText && shapes.length === items.length && (
        <ColorPicker className="ui-btn icon-only mini-color" title="Fill color" value={fill} onChange={(v) => ctx.update(shapes, [{ path: 'props.fill', value: v }], keyOf(shapes, 'props.fill'))} onClear={() => ctx.update(shapes, [{ path: 'props.fill', value: 'transparent' }], keyOf(shapes, 'props.fill'))}>
          <Icon of={PaintBucket} />
          <span className="mini-swatch" style={swatch(fill)} />
        </ColorPicker>
      )}
      {allText && (
        <>
          <ColorPicker className="ui-btn icon-only mini-color" title="Text color" value={color} onChange={(v) => setBox({ color: v }, 'color')}>
            <Icon of={Type} />
            <span className="mini-swatch" style={swatch(color)} />
          </ColorPicker>
          <IconButton label="Bold" shortcut={shortcutKey('bold')} selected={bold} aria-pressed={bold} icon={<Icon of={Bold} />} onClick={() => setBox({ bold: !bold }, 'bold')} />
          <Tooltip text="Font size">
            <select className="mini-size" aria-label="Font size" value={size ?? ''} onChange={(e) => setBox({ fontSize: Number(e.target.value) }, 'size')} onKeyDown={(e) => e.stopPropagation()}>
              <option value="" hidden />
              {sizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Tooltip>
          {shapes.length === 0 && (
            <IconButton
              label={alignNow ? `Text is ${alignNow === 'left' ? 'left-aligned' : alignNow === 'center' ? 'centered' : 'right-aligned'}. Click to change.` : 'Text alignment'}
              icon={<Icon of={ALIGN_ICONS[alignNow ?? 'left']!} />}
              onClick={() => {
                setBox({ align: NEXT_ALIGN[alignNow ?? 'right']! }, 'align')
              }}
            />
          )}
        </>
      )}
      {one?.type === 'image' && (
        <>
          <IconButton label="Crop" selected={ctx.media.cropping} icon={<Icon of={Crop} />} onClick={ctx.media.startCrop} />
          <IconButton label="Replace image…" icon={<Icon of={Replace} />} onClick={ctx.media.replace} />
          <ColorPicker
            className="ui-btn icon-only mini-color"
            title="Border color"
            value={one.props.border.color}
            // A border nobody can see is no border: choosing a colour gives it a width.
            onChange={(v) => ctx.update([one], [{ path: 'props.border.color', value: v }, ...(one.props.border.width === 0 ? [{ path: 'props.border.width', value: 4 }] : [])], keyOf([one], 'props.border.color'))}
            onClear={() => ctx.update([one], [{ path: 'props.border.width', value: 0 }], keyOf([one], 'props.border.width'))}
          >
            <Icon of={Square} />
            <span className="mini-swatch" style={swatch(one.props.border.width === 0 ? null : one.props.border.color)} />
          </ColorPicker>
        </>
      )}
      {one?.type === 'video' && (
        <>
          <IconButton label={ctx.media.previewing ? 'Stop preview' : 'Play preview'} selected={ctx.media.previewing} icon={<Icon of={ctx.media.previewing ? Square : Play} />} onClick={ctx.media.togglePreview} />
          <IconButton label="Trim…" icon={<Icon of={Scissors} />} onClick={props.onShowMedia} />
        </>
      )}
      {items.length >= 2 && (
        <>
          <IconButton label="Align and distribute" icon={<Icon of={AlignStartVertical} />} onClick={(e) => props.onAlignMenu(...under(e))} />
          {!ctx.inGroup && <IconButton label="Group" shortcut={shortcutKey('group')} icon={<Icon of={Group} />} onClick={ctx.act.group} />}
        </>
      )}
      {one?.type === 'group' && !ctx.inGroup && <IconButton label="Ungroup" shortcut={shortcutKey('ungroup')} icon={<Icon of={Ungroup} />} onClick={ctx.act.ungroup} />}
      <span className="mini-sep" />
      <IconButton label="Duplicate" shortcut={shortcutKey('duplicate')} icon={<Icon of={CopyPlus} />} onClick={ctx.act.duplicate} />
      <IconButton label="More" icon={<Icon of={Ellipsis} />} onClick={(e) => props.onMore(...under(e))} />
    </div>
  )
}
