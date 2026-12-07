import { promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'

/**
 * Pictures and videos for Claude (spec M2): the checks made before SciStage reads anything Claude names.
 * Main process only (Node). Nothing here asks the person; that is the caller's job, once these checks pass.
 */

export const IMAGE_LIMIT = 10 * 1024 * 1024
export const VIDEO_LIMIT = 500 * 1024 * 1024

/** What Claude may send or name, by extension. The same kinds the editor takes when a file is dropped in. */
export const MEDIA_TYPES: Record<string, { kind: 'image' | 'video'; mime: string }> = {
  png: { kind: 'image', mime: 'image/png' },
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  gif: { kind: 'image', mime: 'image/gif' },
  webp: { kind: 'image', mime: 'image/webp' },
  svg: { kind: 'image', mime: 'image/svg+xml' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  webm: { kind: 'video', mime: 'video/webm' }
}

const ext = (name: string): string => /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
const sizeText = (n: number): string => (n >= 1024 * 1024 ? `${Math.round(n / (1024 * 1024))} MB` : `${Math.round(n / 1024)} KB`)

/** What the first bytes of a file say it is, or null. jpg covers jpeg; mp4 covers every ISO media file (ftyp). */
export function sniff(head: Uint8Array): 'png' | 'jpg' | 'gif' | 'webp' | 'svg' | 'mp4' | 'webm' | null {
  const b = head
  const ascii = (from: number, to: number): string => String.fromCharCode(...b.subarray(from, to))
  if (b.length >= 8 && b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'gif'
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  if (b.length >= 12 && ascii(4, 8) === 'ftyp') return 'mp4'
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm'
  // SVG is text: no zero bytes, and an <svg element near the start (after an XML declaration, comments or a doctype).
  if (!b.includes(0)) {
    const t = new TextDecoder('utf-8', { fatal: false }).decode(b).replace(/^\uFEFF/, '').trimStart()
    if (t.startsWith('<') && /<svg[\s>]/i.test(t)) return 'svg'
  }
  return null
}

/** Do the first bytes match the extension (or MIME type) given? */
export function bytesMatch(extension: string, head: Uint8Array): boolean {
  const found = sniff(head)
  const want = extension === 'jpeg' ? 'jpg' : extension
  return found !== null && found === want
}

/** A network share such as \\server\share\a.png (or //server/share), refused in M2. Also \\?\UNC\… and \\.\ device paths. */
export function isNetworkPath(p: string): boolean {
  return /^[\\/]{2}/.test(p)
}

/** Is this folder one of the allowed ones? Exactly that folder, not one inside it. Case-insensitive on Windows. */
export function sameFolder(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const norm = (p: string): string => {
    const t = p.replace(/[\\/]+$/, '') || p
    return platform === 'win32' ? t.toLowerCase().replace(/\//g, '\\') : t
  }
  return norm(a) === norm(b)
}

export type CheckedFile = { ok: true; real: string; folder: string; name: string; ext: string; kind: 'image' | 'video'; size: number } | { ok: false; error: string }

/**
 * Everything checked before a file Claude names is read (spec M2, 1.2), except the person's consent:
 * an absolute path, not a network share, symlinks and ".." resolved, a picture or video by extension and by its
 * first bytes, under the size limit. `want` limits the kind (add_image takes pictures only).
 */
export async function checkFile(path: unknown, want: 'image' | 'video' | 'any'): Promise<CheckedFile> {
  if (typeof path !== 'string' || path.trim() === '') return { ok: false, error: 'Give "path": the full path of a file on this PC.' }
  if (isNetworkPath(path)) return { ok: false, error: 'Files on network shares can\'t be used. Ask the person to copy the file to a folder on this PC.' }
  if (!isAbsolute(path)) return { ok: false, error: `"${path}" is not a full path. Give the whole path, such as C:\\Users\\…\\figure.png.` }
  let real: string
  try {
    real = await fs.realpath(path)
  } catch {
    return { ok: false, error: `There is no file at "${path}".` }
  }
  // A link may lead somewhere else entirely, even to a share.
  if (isNetworkPath(real)) return { ok: false, error: 'That file is on a network share, which can\'t be used. Ask the person to copy it to a folder on this PC.' }
  const e = ext(real)
  const type = MEDIA_TYPES[e]
  if (!type) return { ok: false, error: `"${basename(real)}" is not a picture or video SciStage can use (pictures: png, jpg, gif, webp, svg; video: mp4, webm).` }
  if (want !== 'any' && type.kind !== want) return { ok: false, error: want === 'image' ? `"${basename(real)}" is a video: use add_video.` : `"${basename(real)}" is a picture: use add_image.` }
  let st
  try {
    st = await fs.stat(real)
  } catch {
    return { ok: false, error: `There is no file at "${path}".` }
  }
  if (!st.isFile()) return { ok: false, error: `"${path}" is not a file.` }
  const limit = type.kind === 'image' ? IMAGE_LIMIT : VIDEO_LIMIT
  if (st.size > limit) return { ok: false, error: `"${basename(real)}" is ${sizeText(st.size)}; ${type.kind === 'image' ? 'pictures' : 'videos'} can be at most ${sizeText(limit)}.` }
  if (st.size === 0) return { ok: false, error: `"${basename(real)}" is empty.` }
  const head = new Uint8Array(4096)
  const fh = await fs.open(real, 'r')
  let n: number
  try {
    n = (await fh.read(head, 0, head.length, 0)).bytesRead
  } finally {
    await fh.close()
  }
  if (!bytesMatch(e, head.subarray(0, n))) return { ok: false, error: `"${basename(real)}" is not really a .${e} file (its contents say otherwise).` }
  return { ok: true, real, folder: dirname(real), name: basename(real), ext: e, kind: type.kind, size: st.size }
}

export type DecodedData = { ok: true; bytes: Uint8Array; ext: string } | { ok: false; error: string }

/** Pictures Claude sends as base64 (spec M2, 1.1): one of the picture types, at most 10 MB, contents matching the type. */
export function decodeData(data: unknown, mime: unknown): DecodedData {
  if (typeof data !== 'string' || data === '') return { ok: false, error: 'Give "data": the picture as base64.' }
  const e = Object.entries(MEDIA_TYPES).find(([k, t]) => t.mime === mime && t.kind === 'image' && k !== 'jpeg')?.[0]
  if (!e) return { ok: false, error: 'Give "mime": image/png, image/jpeg, image/webp, image/gif or image/svg+xml.' }
  // A data: URL prefix is forgiven; other characters outside base64 are not.
  const b64 = data.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 === 1) return { ok: false, error: '"data" is not valid base64.' }
  if (b64.length * 0.75 > IMAGE_LIMIT + 3) return { ok: false, error: `The picture is larger than ${sizeText(IMAGE_LIMIT)}.` }
  const bytes = new Uint8Array(Buffer.from(b64, 'base64'))
  if (bytes.length === 0) return { ok: false, error: 'The picture is empty.' }
  if (!bytesMatch(e, bytes.subarray(0, 4096))) return { ok: false, error: `The data is not a ${String(mime)} picture (its first bytes say otherwise).` }
  return { ok: true, bytes, ext: e }
}

/** The picture and video files directly in a folder (spec M2, list_media). Not recursive; links are not followed. */
export async function listMedia(folder: string): Promise<{ name: string; kind: 'image' | 'video'; size: number; modified: string }[]> {
  const out: { name: string; kind: 'image' | 'video'; size: number; modified: string }[] = []
  for (const d of await fs.readdir(folder, { withFileTypes: true })) {
    const type = MEDIA_TYPES[ext(d.name)]
    if (!d.isFile() || !type) continue
    const st = await fs.stat(join(folder, d.name)).catch(() => null)
    if (st) out.push({ name: d.name, kind: type.kind, size: st.size, modified: st.mtime.toISOString() })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** The real path of a folder Claude names, or an error. */
export async function realFolder(folder: unknown): Promise<{ ok: true; real: string } | { ok: false; error: string }> {
  if (typeof folder !== 'string' || folder.trim() === '') return { ok: false, error: 'Give "folder": the full path of a folder.' }
  if (isNetworkPath(folder)) return { ok: false, error: 'Folders on network shares can\'t be used.' }
  if (!isAbsolute(folder)) return { ok: false, error: `"${folder}" is not a full path.` }
  try {
    const real = await fs.realpath(folder)
    if (!(await fs.stat(real)).isDirectory()) return { ok: false, error: `"${folder}" is not a folder.` }
    return { ok: true, real: real.endsWith(sep) && real.length > 3 ? real.slice(0, -1) : real }
  } catch {
    return { ok: false, error: `There is no folder "${folder}".` }
  }
}
