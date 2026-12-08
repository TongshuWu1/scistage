import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { atomicWrite, writeNewFlushed } from '../src/main/atomicWrite'

const dir = (): string => mkdtempSync(join(tmpdir(), 'scistage-atomic-'))

describe('atomicWrite (W9.3)', () => {
  for (const flush of [false, true]) {
    const how = flush ? 'flushed' : 'plain'
    it(`${how}: writes the file and leaves no temp file`, async () => {
      const d = dir()
      await atomicWrite(join(d, 'a.scistage'), 'first', { flush })
      await atomicWrite(join(d, 'a.scistage'), 'second, longer than the first', { flush })
      expect(readFileSync(join(d, 'a.scistage'), 'utf8')).toBe('second, longer than the first')
      expect(readdirSync(d)).toEqual(['a.scistage'])
    })
    it(`${how}: bytes are written as they are`, async () => {
      const d = dir()
      const bytes = new Uint8Array([0, 255, 10, 13, 137])
      await atomicWrite(join(d, 'p.png'), bytes, { flush })
      expect([...readFileSync(join(d, 'p.png'))]).toEqual([...bytes])
    })
    it(`${how}: a write that cannot start throws with its code and changes nothing`, async () => {
      const d = dir()
      await expect(atomicWrite(join(d, 'gone', 'a.scistage'), 'x', { flush })).rejects.toMatchObject({ code: 'ENOENT' })
      expect(readdirSync(d)).toEqual([])
    })
    it(`${how}: a rename that fails keeps the old file whole and removes the temp file`, async () => {
      const d = dir()
      // A folder where the file should go: the temp file is written, the rename is refused.
      mkdirSync(join(d, 'a.scistage'))
      writeFileSync(join(d, 'a.scistage', 'inside.txt'), 'kept')
      await expect(atomicWrite(join(d, 'a.scistage'), 'x', { flush })).rejects.toThrow()
      expect(readdirSync(d)).toEqual(['a.scistage'])
      expect(readFileSync(join(d, 'a.scistage', 'inside.txt'), 'utf8')).toBe('kept')
    })
  }
})

describe('writeNewFlushed', () => {
  it('writes a new file and never over one that is there', async () => {
    const d = dir()
    await writeNewFlushed(join(d, 'a-1.json'), 'one')
    await expect(writeNewFlushed(join(d, 'a-1.json'), 'two')).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(join(d, 'a-1.json'), 'utf8')).toBe('one')
  })
})
