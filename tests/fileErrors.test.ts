import { describe, expect, it } from 'vitest'
import { describeFileError, fileErrorCode, fileErrorSentence } from '../src/core/fileErrors'

const errno = (code: string, message: string): Error => Object.assign(new Error(message), { code })

describe('plain words for file errors (W9.2)', () => {
  it('a folder that cannot be written to: EPERM, EACCES, EROFS', () => {
    for (const code of ['EPERM', 'EACCES', 'EROFS']) {
      expect(fileErrorSentence(code, 'write')).toBe('The folder cannot be written to. It may be read-only or in use by another program.')
    }
  })
  it('a full disk and a file in use', () => {
    expect(fileErrorSentence('ENOSPC', 'write')).toBe('The disk is full.')
    expect(fileErrorSentence('EBUSY', 'write')).toBe('The file is in use by another program.')
    expect(fileErrorSentence('EBUSY', 'read')).toBe('The file is in use by another program.')
  })
  it('ENOENT depends on what was being done', () => {
    expect(fileErrorSentence('ENOENT', 'write')).toBe('The folder is no longer there. A drive may have been removed.')
    expect(fileErrorSentence('ENOENT', 'read', 'robot.png')).toBe('That file is no longer there: robot.png.')
    expect(fileErrorSentence('ENOENT', 'read')).toBe('That file is no longer there.')
  })
  it('anything else', () => {
    expect(fileErrorSentence('EIO', 'write')).toBe('The file could not be written.')
    expect(fileErrorSentence('', 'write')).toBe('The file could not be written.')
    expect(fileErrorSentence('EIO', 'read')).toBe('The file could not be read.')
    expect(fileErrorSentence('', 'read')).toBe('The file could not be read.')
  })
  it('reads the code from what was thrown, and from nothing else', () => {
    expect(fileErrorCode(errno('EPERM', 'x'))).toBe('EPERM')
    expect(fileErrorCode(new Error('EPERM: looks like a code but has none'))).toBe('')
    expect(fileErrorCode(null)).toBe('')
    expect(fileErrorCode('ENOSPC')).toBe('')
    expect(fileErrorCode({ code: 13 })).toBe('')
  })
  it('the sentence never holds the path; the detail keeps the raw text', () => {
    const raw = "EPERM: operation not permitted, open 'C:\\Users\\tony\\Documents\\SciStage\\Talk\\Talk.scistage.tmp-2952'"
    const d = describeFileError(errno('EPERM', raw), 'write')
    expect(d.error).not.toMatch(/tony|C:\\|Talk/)
    expect(d.detail).toBe(raw)
    const gone = describeFileError(errno('ENOENT', "ENOENT: no such file or directory, open '/home/tony/pics/robot.png'"), 'read', 'robot.png')
    expect(gone.error).toBe('That file is no longer there: robot.png.')
    expect(gone.error).not.toMatch(/home|pics/)
  })
  it('something thrown that is not an Error still gives a sentence', () => {
    expect(describeFileError('boom', 'read')).toEqual({ error: 'The file could not be read.', detail: 'boom' })
    expect(describeFileError(undefined, 'write').error).toBe('The file could not be written.')
  })
})
