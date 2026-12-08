import { describe, expect, it } from 'vitest'
import { getPath, pathProblem, setPath, sharedValue } from '@core/paths'
import { Component, type Component as Comp } from '@core/schema'

const rect = Component.parse({ id: 'shape-1', type: 'shape', layout: { x: 10, y: 20, w: 300, h: 200 }, props: { fill: '#ff0000' } })
const line = Component.parse({ id: 'line-1', type: 'line', props: { points: [[100, 100], [300, 200]] } })
const group = Component.parse({
  id: 'group-1',
  type: 'group',
  layout: { x: 100, y: 100, w: 400, h: 200 },
  children: [
    { id: 'shape-2', type: 'shape', layout: { x: 0, y: 0, w: 200, h: 200 }, props: {} },
    { id: 'shape-3', type: 'shape', layout: { x: 200, y: 0, w: 200, h: 200 }, props: {} }
  ]
})

describe('property paths', () => {
  it('reads plain objects', () => {
    expect(getPath(rect, 'layout.x')).toBe(10)
    expect(getPath(rect, 'props.fill')).toBe('#ff0000')
    expect(getPath(rect, 'props.stroke.width')).toBe(2)
    expect(getPath(rect, 'locked')).toBe(false)
    expect(getPath(rect, 'props.nothing')).toBeUndefined()
    expect(getPath(rect, 'props.fill.deeper')).toBeUndefined()
  })
  it('writes plain objects without touching the original', () => {
    const next = setPath(rect, 'props.stroke.width', 6) as Extract<Comp, { type: 'shape' }>
    expect(next.props.stroke).toEqual({ ...(rect as typeof next).props.stroke, width: 6 })
    expect(getPath(rect, 'props.stroke.width')).toBe(2)
    expect(getPath(setPath(rect, 'layout.w', 500)!, 'layout.w')).toBe(500)
    expect(getPath(setPath(rect, 'locked', true)!, 'locked')).toBe(true)
  })
  it('gives a line a box, and moves and sizes it through that box', () => {
    expect(getPath(line, 'layout.x')).toBe(100)
    expect(getPath(line, 'layout.w')).toBe(200)
    const moved = setPath(line, 'layout.x', 150) as Extract<Comp, { type: 'line' }>
    expect(moved.props.points).toEqual([[150, 100], [350, 200]])
    const wider = setPath(line, 'layout.w', 400) as Extract<Comp, { type: 'line' }>
    expect(wider.props.points).toEqual([[100, 100], [500, 200]])
    expect('layout' in wider).toBe(false)
  })
  it('sizes a group with its children', () => {
    const wider = setPath(group, 'layout.w', 800) as Extract<Comp, { type: 'group' }>
    expect(wider.layout.w).toBe(800)
    expect(wider.children.map((c) => getPath(c, 'layout.x'))).toEqual([0, 400])
    expect(wider.children.map((c) => getPath(c, 'layout.w'))).toEqual([400, 400])
    expect(getPath(setPath(group, 'layout.x', 0)!, 'layout.x')).toBe(0)
  })
  it('refuses what is not a property', () => {
    for (const bad of ['id', 'type', 'children', 'props', 'layout', 'layout.z', 'layout.x.y', '', 'props..fill', 'props.__proto__.x', 'locked.x', 'step']) {
      expect(pathProblem(bad), bad).not.toBeNull()
      expect(setPath(rect, bad, 1), bad).toBeNull()
      expect(getPath(rect, bad), bad).toBeUndefined()
    }
    expect(pathProblem('props.fill')).toBeNull()
    // No place to put it: a text colour has nothing inside it, a line has no props.fill parent problem but a group has no props at all.
    expect(setPath(rect, 'props.fill.deeper', 1)).toBeNull()
    expect(setPath(group, 'props.fill', '#000000')).toBeNull()
    // Except its opacity (format 11): a group without props gets them.
    expect(setPath(group, 'props.opacity', 0.5)).toMatchObject({ props: { arrange: 'free', opacity: 0.5 } })
    expect(setPath(rect, 'layout.x', 'left')).toBeNull()
    expect(setPath(rect, 'layout.x', Number.NaN)).toBeNull()
  })
  it('finds mixed values', () => {
    const other = setPath(rect, 'props.fill', '#00ff00')!
    expect(sharedValue([rect, other], 'props.fill')).toEqual({ mixed: true })
    expect(sharedValue([rect, other], 'layout.x')).toEqual({ mixed: false, value: 10 })
    expect(sharedValue([rect, other], 'props.stroke')).toEqual({ mixed: false, value: { color: '#1b1f24', width: 2, dash: 'solid' } })
    expect(sharedValue([rect, line], 'props.fill')).toEqual({ mixed: true })
    expect(sharedValue([], 'props.fill')).toEqual({ mixed: false, value: undefined })
  })
})
