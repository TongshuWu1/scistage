/** Media rules shared by the main process and the page. No Node or DOM code here. */

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'] as const
export const VIDEO_EXTENSIONS = ['mp4', 'webm'] as const

export type MediaKind = 'image' | 'video'

export const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  // Fonts an imported HTML deck brings with it (deck.fonts, @font-face in deck.styles)
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf'
}

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name)
  return m ? m[1]!.toLowerCase() : ''
}

export function kindOf(name: string): MediaKind | null {
  const ext = extensionOf(name)
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return 'image'
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return 'video'
  return null
}

/** Extension for a pasted blob, which has a MIME type but no file name. */
export function extensionForMime(mime: string): string | null {
  const found = Object.entries(MIME).find(([ext, m]) => m === mime && ext !== 'jpeg')
  return found ? found[0] : null
}

/**
 * File name inside assets/: first 8 hex digits of the content hash, then a cleaned-up
 * version of the original name. Only [A-Za-z0-9._-] survive, so the result is always a
 * valid AssetRef and can never contain a path separator.
 */
export function assetFileName(hashHex: string, originalName: string): string {
  const ext = extensionOf(originalName)
  const stem = originalName
    .replace(/\.[A-Za-z0-9]+$/, '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `${hashHex.slice(0, 8)}-${stem || 'file'}.${ext}`
}

/** Resolve an asset:// request path to a file name, or null if it is not a plain file in assets/. */
export function assetNameFromUrlPath(pathname: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const m = /^\/assets\/([A-Za-z0-9._-]+)$/.exec(decoded)
  if (!m || m[1]!.includes('..') || m[1]!.startsWith('.')) return null
  return m[1]!
}

/** Parse an HTTP Range header for a file of the given size. null = not satisfiable or absent. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  let start: number
  let end: number
  if (m[1] === '') {
    // suffix range: last N bytes
    const n = Number(m[2])
    if (n === 0) return null
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (start > end || start >= size) return null
  return { start, end }
}

/** Size and position for newly inserted media: keep the aspect ratio, fit inside 80% of the slide, centred. */
export function fitInsideSlide(natural: { width: number; height: number }, canvas: { width: number; height: number }): { x: number; y: number; w: number; h: number } {
  const nw = natural.width > 0 ? natural.width : 16
  const nh = natural.height > 0 ? natural.height : 9
  const scale = Math.min((canvas.width * 0.8) / nw, (canvas.height * 0.8) / nh, 1)
  // Tiny images are shown at natural size; nothing is ever enlarged beyond it.
  const w = Math.max(20, Math.round(nw * scale))
  const h = Math.max(20, Math.round(nh * scale))
  return { x: Math.round((canvas.width - w) / 2), y: Math.round((canvas.height - h) / 2), w, h }
}

interface Box { x: number; y: number; w: number; h: number }
interface CropFractions { l: number; t: number; r: number; b: number }

/** Where the whole, uncropped picture would sit on the slide, given the visible box and its crop. */
export function uncroppedFrame(box: Box, crop: CropFractions): Box {
  const w = box.w / (1 - crop.l - crop.r)
  const h = box.h / (1 - crop.t - crop.b)
  return { x: box.x - crop.l * w, y: box.y - crop.t * h, w, h }
}

/** The crop that shows exactly the part of the uncropped frame covered by box. */
export function cropFromBox(frame: Box, box: Box): CropFractions {
  const clamp = (v: number): number => Math.min(1, Math.max(0, Math.round(v * 1e5) / 1e5))
  return {
    l: clamp((box.x - frame.x) / frame.w),
    t: clamp((box.y - frame.y) / frame.h),
    r: clamp((frame.x + frame.w - box.x - box.w) / frame.w),
    b: clamp((frame.y + frame.h - box.y - box.h) / frame.h)
  }
}

/** Keep a crop box inside the picture's frame, and at least min pixels wide and tall. */
export function clampBoxToFrame(box: Box, frame: Box, min = 20): Box {
  const x1 = Math.min(Math.max(box.x, frame.x), frame.x + frame.w - min)
  const y1 = Math.min(Math.max(box.y, frame.y), frame.y + frame.h - min)
  const x2 = Math.max(Math.min(box.x + box.w, frame.x + frame.w), x1 + min)
  const y2 = Math.max(Math.min(box.y + box.h, frame.y + frame.h), y1 + min)
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

/**
 * The local files in a text/uri-list (one address per line, "#" lines are comments), as paths.
 * Windows addresses become Windows paths: file:///C:/My%20Talk/a.png → C:\My Talk\a.png. Other addresses are skipped.
 */
export function filePathsFromUriList(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#') || !/^file:\/\//i.test(t)) continue
    let url: URL
    try {
      url = new URL(t)
    } catch {
      continue
    }
    let p: string
    try {
      p = decodeURIComponent(url.pathname)
    } catch {
      continue
    }
    if (/^\/[A-Za-z]:\//.test(p)) out.push(p.slice(1).replace(/\//g, '\\'))
    else if (url.host && url.host !== 'localhost') out.push(`\\\\${url.host}${p.replace(/\//g, '\\')}`)
    else out.push(p)
  }
  return out
}

/**
 * The bar over the slide about pictures and video that cannot be shown. `missing` holds every file that did not
 * load; `unreadable` those of them that are on disk all the same, so their contents are the problem (W9.5).
 */
export function mediaBarText(missing: readonly string[], unreadable: readonly string[]): string {
  const bad = missing.filter((src) => unreadable.includes(src))
  const gone = missing.length - bad.length
  if (missing.length === 0) return ''
  const kinds = new Set(bad.map((src) => kindOf(src)))
  const noun = kinds.size === 1 && kinds.has('image') ? 'picture' : kinds.size === 1 && kinds.has('video') ? 'video' : 'media file'
  const goneText = gone === 1 ? '1 media file is missing' : `${gone} media files are missing`
  const badText = `${bad.length} ${noun}${bad.length === 1 ? '' : 's'} cannot be read`
  if (bad.length === 0) return `${goneText}. Use Relink… on each one to find it again.`
  if (gone === 0) return `${badText}. Use Relink… ${bad.length === 1 ? '' : 'on each one '}to choose another file.`
  return `${goneText} and ${badText}. Use Relink… on each one.`
}
