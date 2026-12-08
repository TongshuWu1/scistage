import { describe, expect, it } from 'vitest'
import {
  assetFileName,
  assetNameFromUrlPath,
  clampBoxToFrame,
  cropFromBox,
  extensionForMime,
  fitInsideSlide,
  kindOf,
  mediaBarText,
  parseRange,
  uncroppedFrame
} from '@core/assets'
import { AssetRef } from '@core/schema'

const canvas = { width: 1920, height: 1080 }

describe('asset names', () => {
  it('recognises supported images and video by extension, whatever the case', () => {
    expect(kindOf('photo.PNG')).toBe('image')
    expect(kindOf('fig.svg')).toBe('image')
    expect(kindOf('run.mp4')).toBe('video')
    expect(kindOf('run.webm')).toBe('video')
    expect(kindOf('notes.txt')).toBeNull()
    expect(kindOf('movie.mov')).toBeNull()
    expect(kindOf('noextension')).toBeNull()
  })

  it('builds names from the hash and a cleaned original name that are always valid asset references', () => {
    const hash = '3f9a1c2e'.padEnd(64, '0')
    expect(assetFileName(hash, 'robot arm (final).PNG')).toBe('3f9a1c2e-robot-arm-final.png')
    for (const nasty of ['..\\..\\evil.png', '../../etc/passwd.png', 'a/b/c.jpg', '图片.png', '.png', 'x'.repeat(300) + '.mp4']) {
      const name = assetFileName(hash, nasty)
      expect(AssetRef.safeParse(`assets/${name}`).success, name).toBe(true)
      expect(name).not.toContain('..')
      expect(name).not.toMatch(/[\\/]/)
    }
  })

  it('maps pasted MIME types to an extension', () => {
    expect(extensionForMime('image/png')).toBe('png')
    expect(extensionForMime('image/jpeg')).toBe('jpg')
    expect(extensionForMime('text/html')).toBeNull()
  })
})

describe('asset:// requests', () => {
  it('accepts only a plain file directly inside assets/', () => {
    expect(assetNameFromUrlPath('/assets/3f9a1c2e-robot.png')).toBe('3f9a1c2e-robot.png')
  })

  it('rejects path traversal, nested folders, hidden files and other folders', () => {
    for (const bad of [
      '/assets/../project.json',
      '/assets/..%2Fproject.json',
      '/assets/%2e%2e/secret',
      '/assets/sub/file.png',
      '/assets/sub%2Ffile.png',
      '/assets/a%5Cb.png',
      '/assets/.hidden',
      '/assets/a..b.png',
      '/assets/',
      '/project.json',
      '/assets/C:%5CWindows%5Cwin.ini',
      '/assets/%E0%A4%A'
    ]) {
      expect(assetNameFromUrlPath(bad), bad).toBeNull()
    }
  })
})

describe('parseRange', () => {
  it('parses the forms a video player sends', () => {
    expect(parseRange('bytes=0-', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseRange('bytes=200-299', 1000)).toEqual({ start: 200, end: 299 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
  })

  it('returns null for absent or unsatisfiable ranges', () => {
    expect(parseRange(null, 1000)).toBeNull()
    expect(parseRange('bytes=1000-', 1000)).toBeNull()
    expect(parseRange('bytes=5-2', 1000)).toBeNull()
    expect(parseRange('bytes=-', 1000)).toBeNull()
    expect(parseRange('items=0-5', 1000)).toBeNull()
  })
})

describe('fitInsideSlide', () => {
  it('shrinks a large picture to 80% of the slide, keeping its shape, centred', () => {
    const l = fitInsideSlide({ width: 4000, height: 3000 }, canvas)
    expect(l.h).toBe(864)
    expect(l.w).toBe(1152)
    expect(l.x).toBe((1920 - 1152) / 2)
    expect(l.y).toBe((1080 - 864) / 2)
  })

  it('limits a wide picture by width', () => {
    const l = fitInsideSlide({ width: 3840, height: 400 }, canvas)
    expect(l.w).toBe(1536)
    expect(l.h).toBe(160)
  })

  it('never enlarges a small picture', () => {
    expect(fitInsideSlide({ width: 300, height: 200 }, canvas)).toEqual({ x: 810, y: 440, w: 300, h: 200 })
  })
})

describe('crop maths', () => {
  const box = { x: 500, y: 300, w: 400, h: 300 }

  it('an uncropped picture fills exactly its box', () => {
    expect(uncroppedFrame(box, { l: 0, t: 0, r: 0, b: 0 })).toEqual(box)
  })

  it('finds where the whole picture sits for a cropped one', () => {
    // Half the width is hidden (a quarter on each side), and the top half.
    expect(uncroppedFrame(box, { l: 0.25, t: 0.5, r: 0.25, b: 0 })).toEqual({ x: 300, y: 0, w: 800, h: 600 })
  })

  it('cropFromBox is the inverse of uncroppedFrame', () => {
    const crop = { l: 0.1, t: 0.2, r: 0.3, b: 0.05 }
    const back = cropFromBox(uncroppedFrame(box, crop), box)
    for (const k of ['l', 't', 'r', 'b'] as const) expect(back[k]).toBeCloseTo(crop[k], 4)
  })

  it('keeps the crop box inside the picture', () => {
    const frame = { x: 100, y: 100, w: 800, h: 600 }
    expect(clampBoxToFrame({ x: 0, y: 50, w: 2000, h: 2000 }, frame)).toEqual(frame)
    const tiny = clampBoxToFrame({ x: 895, y: 695, w: 1, h: 1 }, frame)
    expect(tiny).toEqual({ x: 880, y: 680, w: 20, h: 20 })
  })
})

describe('filePathsFromUriList', () => {
  it('reads Linux, Windows and network file addresses, and skips the rest', async () => {
    const { filePathsFromUriList } = await import('../src/core/assets')
    const list = ['# copied files', 'file:///home/me/My%20Talk/a.png', 'file:///C:/Users/Me/b%20c.mp4', 'file://server/share/d.png', 'https://example.org/x.png', ''].join('\r\n')
    expect(filePathsFromUriList(list)).toEqual(['/home/me/My Talk/a.png', 'C:\\Users\\Me\\b c.mp4', '\\\\server\\share\\d.png'])
  })
})

describe('the bar about media that cannot be shown (W9.5)', () => {
  it('nothing wrong: no text', () => {
    expect(mediaBarText([], [])).toBe('')
    expect(mediaBarText([], ['assets/a.png'])).toBe('')
  })
  it('missing files keep the words they had', () => {
    expect(mediaBarText(['assets/a.png'], [])).toBe('1 media file is missing. Use Relink… on each one to find it again.')
    expect(mediaBarText(['assets/a.png', 'assets/b.mp4'], [])).toBe('2 media files are missing. Use Relink… on each one to find it again.')
  })
  it('a file that is there but is not a picture cannot be read, it is not missing', () => {
    expect(mediaBarText(['assets/a.png'], ['assets/a.png'])).toBe('1 picture cannot be read. Use Relink… on each one to choose another file.')
    expect(mediaBarText(['assets/a.png', 'assets/b.svg'], ['assets/b.svg', 'assets/a.png'])).toBe('2 pictures cannot be read. Use Relink… on each one to choose another file.')
    expect(mediaBarText(['assets/v.mp4'], ['assets/v.mp4'])).toBe('1 video cannot be read. Use Relink… on each one to choose another file.')
    expect(mediaBarText(['assets/v.mp4', 'assets/a.png'], ['assets/v.mp4', 'assets/a.png'])).toBe('2 media files cannot be read. Use Relink… on each one to choose another file.')
  })
  it('both kinds of trouble at once', () => {
    expect(mediaBarText(['assets/a.png', 'assets/b.png', 'assets/c.png'], ['assets/b.png'])).toBe('2 media files are missing and 1 picture cannot be read. Use Relink… on each one.')
    expect(mediaBarText(['assets/a.png', 'assets/b.png'], ['assets/b.png'])).toBe('1 media file is missing and 1 picture cannot be read. Use Relink… on each one.')
  })
  it('a file that was relinked no longer counts, even if it was once unreadable', () => {
    expect(mediaBarText(['assets/a.png'], ['assets/gone-from-the-list.png'])).toBe('1 media file is missing. Use Relink… on each one to find it again.')
  })
})
