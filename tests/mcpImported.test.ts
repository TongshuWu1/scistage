import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { guideFor, importedOnlyCommand } from '../src/mcp/imported'
import { COMMAND_IDS } from '../src/core/commands'

const guide = readFileSync(join(__dirname, '../src/mcp/guide.md'), 'utf8')

describe('what Claude is offered for a deck made in SciStage (N2)', () => {
  it('the guide leaves out the section about imported decks, and nothing else', () => {
    const native = guideFor(guide, false)
    expect(native).not.toContain('## Presentations imported from HTML')
    expect(native).not.toMatch(/get_styles|html\.set|css\.set/)
    expect(native).toContain('## Pictures and video')
    expect(guide.length - native.length).toBeLessThan(4000)
    expect(guideFor(guide, true)).toBe(guide)
  })
  it('the commands for imported decks are html.*, css.* and the two flow-layout ones', () => {
    const only = COMMAND_IDS.filter(importedOnlyCommand)
    expect(only.length).toBeGreaterThan(4)
    expect(only.every((id) => /^(html|css)\./.test(id) || id === 'objects.moveInFlow' || id === 'objects.setArrange')).toBe(true)
    expect(importedOnlyCommand('objects.add')).toBe(false)
  })
})
