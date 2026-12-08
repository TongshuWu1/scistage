/**
 * Plain words for what the file system said (W9.2). The person reads one of these sentences; the raw text
 * ("EPERM: operation not permitted, open 'C:\…'") goes under Details and into the log, never into the sentence.
 * No sentence here names a folder of the person's computer.
 */

export type FileDoing = 'write' | 'read'

/** The error code of something a file operation threw ("EPERM", "ENOSPC"…), or '' when it has none. */
export function fileErrorCode(err: unknown): string {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : ''
}

/** What the error said, word for word: for Details and the log. */
export function fileErrorDetail(err: unknown): string {
  if (err instanceof Error) return err.message
  return typeof err === 'string' ? err : String(err)
}

/**
 * The sentence for an error code. `name` is the name (not the path) of a file the person picked;
 * it is only used for a file that is gone while reading.
 */
export function fileErrorSentence(code: string, doing: FileDoing, name?: string): string {
  switch (code) {
    case 'EPERM':
    case 'EACCES':
    case 'EROFS':
      return 'The folder cannot be written to. It may be read-only or in use by another program.'
    case 'ENOSPC':
      return 'The disk is full.'
    case 'EBUSY':
      return 'The file is in use by another program.'
    case 'ENOENT':
      if (doing === 'write') return 'The folder is no longer there. A drive may have been removed.'
      return name ? `That file is no longer there: ${name}.` : 'That file is no longer there.'
    default:
      return doing === 'write' ? 'The file could not be written.' : 'The file could not be read.'
  }
}

/** The sentence and the raw text for something a file operation threw. */
export function describeFileError(err: unknown, doing: FileDoing, name?: string): { error: string; detail: string } {
  return { error: fileErrorSentence(fileErrorCode(err), doing, name), detail: fileErrorDetail(err) }
}
