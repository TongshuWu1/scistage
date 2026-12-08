import { promises as fs } from 'node:fs'

/**
 * Write to a temp file, then rename, so a crash mid-save never leaves a half-written file.
 *
 * With `flush`, the temp file is also pushed to the disk before the rename (W9.3): without that, a power cut
 * at the wrong moment can leave the renamed file empty on some file systems. It is asked for the files that
 * hold a person's work (the presentation and its versions); thumbnails and lists can be made again.
 */
export async function atomicWrite(file: string, data: string | Uint8Array, opts: { flush?: boolean } = {}): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}`
  try {
    if (opts.flush) {
      const handle = await fs.open(tmp, 'w')
      try {
        await handle.writeFile(data)
        await handle.sync()
      } finally {
        await handle.close()
      }
    } else {
      await fs.writeFile(tmp, data)
    }
    await fs.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
}

/** Write a new file (never over an existing one) and push it to the disk before returning. */
export async function writeNewFlushed(file: string, data: string): Promise<void> {
  const handle = await fs.open(file, 'wx')
  try {
    await handle.writeFile(data, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
}
