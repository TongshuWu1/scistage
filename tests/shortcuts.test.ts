import { describe, expect, it } from 'vitest'
import { acceleratorFor, matchShortcut, parseCombo, searchShortcuts, SHORTCUTS } from '../src/core/shortcuts'

const editor = { slideshow: false, typing: false, selection: false }
const key = (k: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; code?: string } = {}) => ({ key: k, code: mods.code, ctrlKey: mods.ctrl, shiftKey: mods.shift, altKey: mods.alt })

describe('shortcut table', () => {
  it('every key of every keyboard shortcut can be read', () => {
    for (const sc of SHORTCUTS) {
      if (sc.when === 'mouse') continue
      for (const k of sc.keys) expect(parseCombo(k), `${sc.id}: ${k}`).not.toBeNull()
    }
  })

  it('no key means two things in the same place', () => {
    const contexts = [
      { slideshow: false, typing: false, selection: false },
      { slideshow: false, typing: false, selection: true },
      { slideshow: false, typing: true, selection: true },
      { slideshow: true, typing: false, selection: false }
    ]
    for (const ctx of contexts) {
      const seen = new Map<string, string>()
      for (const sc of SHORTCUTS) {
        for (const k of sc.keys) {
          const c = parseCombo(k)
          if (!c) continue
          if (matchShortcut({ key: c.byCode ? 'x' : c.key, code: c.byCode ? c.key : undefined, ctrlKey: c.ctrl, shiftKey: c.shift, altKey: c.alt }, ctx)?.id !== sc.id) continue
          const sig = JSON.stringify(c)
          expect(seen.get(sig), `${k} in ${JSON.stringify(ctx)}`).toBeUndefined()
          seen.set(sig, sc.id)
        }
      }
    }
  })

  it('matches presses as the editor sees them', () => {
    expect(matchShortcut(key('z', { ctrl: true }), editor)?.id).toBe('undo')
    expect(matchShortcut(key('Z', { ctrl: true, shift: true }), editor)?.id).toBe('redo')
    // Ctrl+Shift+] is matched by the key's place: with Shift, e.key is "}".
    expect(matchShortcut(key('}', { ctrl: true, shift: true, code: 'BracketRight' }), editor)?.id).toBe('bringFront')
    expect(matchShortcut(key('ArrowLeft'), { ...editor, selection: true })?.id).toBe('nudgeLeft')
    expect(matchShortcut(key('ArrowLeft', { shift: true }), { ...editor, selection: true })?.id).toBe('nudgeLeft1')
    expect(matchShortcut(key('ArrowDown'), editor)?.id).toBe('nextSlideArrow')
    expect(matchShortcut(key('F1'), editor)?.id).toBe('shortcuts')
  })

  it('leaves typing alone, except for the few keys that work everywhere', () => {
    const typing = { slideshow: false, typing: true, selection: true }
    expect(matchShortcut(key('z', { ctrl: true }), typing)).toBeNull()
    expect(matchShortcut(key('Delete'), typing)).toBeNull()
    expect(matchShortcut(key('s', { ctrl: true }), typing)?.id).toBe('saveVersion')
    expect(matchShortcut(key('F5'), typing)?.id).toBe('present')
  })

  it('keeps editor and slide show keys apart', () => {
    const show = { slideshow: true, typing: false, selection: false }
    expect(matchShortcut(key('Escape'), show)?.id).toBe('show.exit')
    expect(matchShortcut(key('b'), show)?.id).toBe('show.black')
    expect(matchShortcut(key('z', { ctrl: true }), show)).toBeNull()
  })

  it('gives the menu bar its labels', () => {
    expect(acceleratorFor('undo')).toBe('CmdOrCtrl+Z')
    expect(acceleratorFor('bringFront')).toBe('CmdOrCtrl+Shift+]')
    expect(acceleratorFor('delete')).toBe('Delete')
    expect(() => acceleratorFor('nope')).toThrow()
  })

  it('searches labels and keys', () => {
    expect(searchShortcuts('undo').flatMap((g) => g.items.map((i) => i.id))).toEqual(['undo'])
    expect(searchShortcuts('ctrl+shift+g').flatMap((g) => g.items.map((i) => i.id))).toEqual(['ungroup'])
    expect(searchShortcuts('').length).toBeGreaterThan(5)
    expect(searchShortcuts('zzzz')).toEqual([])
  })
})
