import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rotate } from '../src/main/logRotate'

describe('log rotation', () => {
  it('keeps three files, newest first, and drops the oldest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scistage-log-'))
    const log = join(dir, 'main.log')
    for (const n of [1, 2, 3, 4]) {
      writeFileSync(log, `run ${n}`)
      rotate(log)
    }
    expect(existsSync(log)).toBe(false)
    expect(readFileSync(join(dir, 'main.1.log'), 'utf8')).toBe('run 4')
    expect(readFileSync(join(dir, 'main.2.log'), 'utf8')).toBe('run 3')
    expect(existsSync(join(dir, 'main.3.log'))).toBe(false)
  })
})
