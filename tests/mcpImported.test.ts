import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { guideFor, guideNow, importedOnlyCommand, moduleCommand, toolsFor } from '../src/mcp/imported'
import { INSTRUCTIONS, parseToolsAnswer, TOOLS } from '../src/mcp/tools'
import { bridgeVersion, parseHelloMeta } from '../src/mcp/protocol'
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

describe('animation modules only with the module library on (spec A4b, MODULES_ON)', () => {
  it('the guide leaves out its modules section with the switch off, and nothing else', () => {
    const off = guideNow(guide, true, false)
    expect(off).not.toMatch(/## Animation modules|modules\.|get_blocks/)
    expect(off).toContain('## Presentations imported from HTML')
    expect(guideNow(guide, true, true)).toBe(guide)
    expect(guideNow(guide, false, true)).toBe(guideFor(guide, false))
  })
  it('the commands are modules.*', () => {
    const only = COMMAND_IDS.filter(moduleCommand)
    expect(only).toEqual(['modules.apply', 'modules.setKnobs', 'modules.setSlots', 'modules.separatePart', 'modules.fromItems', 'modules.remove', 'modules.move', 'modules.unlink', 'modules.define', 'modules.updateDef', 'modules.deleteDef', 'modules.copyDef'])
    expect(COMMAND_IDS.filter((id) => id.includes('module') && !moduleCommand(id))).toEqual([])
  })
})

describe('the app sends the bridge its tools (thin bridge)', () => {
  it('lists every tool for an imported deck, and all but get_styles for one made in SciStage', () => {
    expect(toolsFor(true, true).tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name))
    expect(toolsFor(false, true).tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name).filter((n) => n !== 'get_styles'))
    // get_blocks only with the module library on, which is the default (SCISTAGE_MODULES=0 turns it off).
    expect(toolsFor(true).tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name))
    expect(toolsFor(true, false).tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name).filter((n) => n !== 'get_blocks'))
    expect(toolsFor(false, false).tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name).filter((n) => n !== 'get_styles' && n !== 'get_blocks'))
    expect(toolsFor(false).instructions).toBe(INSTRUCTIONS)
    const t = toolsFor(false).tools[0]!
    expect(t.inputSchema['type']).toBe('object')
    expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false })
  })
  it('the bridge reads an answer back, and refuses what is not one (an older app says "no tool called")', () => {
    const a = toolsFor(true)
    expect(parseToolsAnswer(JSON.stringify(a))).toEqual(a)
    expect(parseToolsAnswer('SciStage has no tool called "__tools".')).toBeNull()
    expect(parseToolsAnswer(JSON.stringify({ hide: ['get_styles'] }))).toBeNull()
    expect(parseToolsAnswer(JSON.stringify({ tools: [], instructions: 'x' }))).toBeNull()
    expect(parseToolsAnswer(JSON.stringify({ tools: [{ name: 'a', inputSchema: { type: 'object' } }, { name: 2 }], instructions: 'x' }))?.tools.map((t) => t.name)).toEqual(['a'])
  })
  it('a bridge says in its greeting that it relays, and its version is read from its name', () => {
    expect(parseHelloMeta(JSON.stringify({ hello: 1, token: 't', client: 'scistage-mcp 0.23.22', mcpClient: 'claude-ai' }))).toEqual({ client: 'scistage-mcp 0.23.22', mcpClient: 'claude-ai', route: undefined })
    expect(parseHelloMeta(JSON.stringify({ hello: 1, token: 't', relay: 1 })).relay).toBe(1)
    expect(bridgeVersion('scistage-mcp 0.23.22')).toBe('0.23.22')
    expect(bridgeVersion('something else')).toBeNull()
  })
})
