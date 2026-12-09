import { describe, expect, it } from 'vitest'
import { toolsToMove } from '@core/toolbar'

const tools = [
  { key: 'open', group: 'file', width: 30 },
  { key: 'new', group: 'slide', width: 100, stays: true },
  { key: 'text', group: 'add', width: 60 },
  { key: 'image', group: 'add', width: 70 },
  { key: 'undo', group: 'history', width: 30, stays: true },
  { key: 'design', group: 'look', width: 80 }
]
const order = ['design', 'image', 'text', 'open']
// All shown: 370 of tools + 4 separators of 10 = 410.

describe('toolsToMove (W6)', () => {
  it('moves nothing when everything fits, More included or not', () => {
    expect(toolsToMove(tools, 10, order, 410, 50)).toEqual([])
  })
  it('moves from the right in the given order, counting the More button', () => {
    // Without Design: 290 + 3 seps = 320, + More 50 = 370.
    expect(toolsToMove(tools, 10, order, 409, 50)).toEqual(['design'])
    expect(toolsToMove(tools, 10, order, 370, 50)).toEqual(['design'])
    // Without Image too: 220 + 30 + 50 = 300.
    expect(toolsToMove(tools, 10, order, 369, 50)).toEqual(['design', 'image'])
  })
  it('drops the separator of a group that moved whole', () => {
    // Without Design, Image, Text: open 30 + new 100 + undo 30 = 160, 2 seps = 180, + More = 230.
    expect(toolsToMove(tools, 10, order, 230, 50)).toEqual(['design', 'image', 'text'])
  })
  it('never moves a tool that stays, even when nothing fits', () => {
    expect(toolsToMove(tools, 10, order, 10, 50)).toEqual(['design', 'image', 'text', 'open'])
  })
})
