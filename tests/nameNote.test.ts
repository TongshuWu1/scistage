import { describe, expect, it } from 'vitest'
import { nameNote } from '@core/library'

// Audit I2 (design/audit/area-6-home-versions.md): a name changed on its way to disk is said in one line.
describe('nameNote', () => {
  it('a name used as typed says nothing', () => {
    expect(nameNote('Talk', 'Talk')).toBeNull()
    expect(nameNote('  Talk   one ', 'Talk one')).toBeNull()
  })
  it('a name already taken says which number it got, and the title takes the same number', () => {
    expect(nameNote('Talk', 'Talk 2')).toEqual({ text: 'Named “Talk 2” because “Talk” already exists.', title: 'Talk 2' })
    // A title keeps characters a file name cannot hold; only the number is added.
    expect(nameNote('Lecture 3: RL', 'Lecture 3 RL 2', false)).toEqual({ text: 'Named “Lecture 3 RL 2” because “Lecture 3 RL” already exists.', title: 'Lecture 3: RL 2' })
  })
  it('a name Windows refuses or changes is said on Home', () => {
    expect(nameNote('CON', 'presentation')?.text).toBe('That name cannot be used on Windows; named “presentation”.')
    expect(nameNote('a/b', 'a b')?.text).toBe('That name cannot be used on Windows; named “a b”.')
    expect(nameNote('x'.repeat(300), 'x'.repeat(80))?.text).toMatch(/^That name cannot be used on Windows/)
  })
  it('a title typed in the editor: only a refused device name is said, not characters a title may hold', () => {
    expect(nameNote('Lecture 3: RL', 'Lecture 3 RL', false)).toBeNull()
    expect(nameNote('CON', 'presentation', false)?.text).toBe('That name cannot be used on Windows; named “presentation”.')
  })
})
