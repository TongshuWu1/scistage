import { renameSync, rmSync } from 'node:fs'
import { join, parse } from 'node:path'

/** How many log files are kept: main.log, main.1.log, main.2.log. */
export const LOG_FILES = 3

/** Rename main.log → main.1.log → main.2.log; the oldest falls off. */
export function rotate(file: string, keep = LOG_FILES): void {
  const { dir, name, ext } = parse(file)
  const nth = (n: number): string => (n === 0 ? file : join(dir, `${name}.${n}${ext}`))
  rmSync(nth(keep - 1), { force: true })
  for (let n = keep - 2; n >= 0; n--) {
    try {
      renameSync(nth(n), nth(n + 1))
    } catch {
      /* that file does not exist yet */
    }
  }
}

