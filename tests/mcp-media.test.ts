// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCommand } from '@core/commands'
import { parseDeck } from '@core/schema'
import { sanitizeSvg, type Removed } from '@core/skin'
import { bytesMatch, checkFile, decodeData, isNetworkPath, listMedia, realFolder, sameFolder, sniff } from '../src/mcp/media'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'

let root: string
let allowed: string
let other: string
beforeAll(() => {
  // The code compares real paths (fs.realpath, the operating system's own answer). The temp folder may be named
  // differently: on Windows os.tmpdir() can be an 8.3 short name (C:\\Users\\RUNNER~1\\…) whose real path is the long
  // one. So the expected paths are made real the same way.
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'scistage-media-')))
  allowed = join(root, 'figures')
  other = join(root, 'private')
  mkdirSync(allowed)
  mkdirSync(other)
  mkdirSync(join(allowed, 'inner'))
  writeFileSync(join(allowed, 'fig.png'), PNG)
  writeFileSync(join(allowed, 'photo.jpg'), JPG)
  writeFileSync(join(allowed, 'chart.svg'), SVG)
  writeFileSync(join(allowed, 'fake.png'), 'not a picture at all')
  writeFileSync(join(allowed, 'notes.txt'), 'hello')
  writeFileSync(join(allowed, 'empty.png'), '')
  writeFileSync(join(allowed, 'inner', 'deep.png'), PNG)
  writeFileSync(join(other, 'secret.png'), PNG)
  symlinkSync(join(other, 'secret.png'), join(allowed, 'link.png'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('first bytes', () => {
  it('knows each type by its contents', () => {
    expect(sniff(PNG)).toBe('png')
    expect(sniff(JPG)).toBe('jpg')
    expect(sniff(Buffer.from('GIF89a......'))).toBe('gif')
    expect(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp')
    expect(sniff(Buffer.from('\0\0\0\x18ftypmp42'))).toBe('mp4')
    expect(sniff(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe('webm')
    expect(sniff(Buffer.from(SVG))).toBe('svg')
    expect(sniff(Buffer.from('<html><body>hi</body></html>'))).toBe(null)
    expect(sniff(Buffer.from('hello'))).toBe(null)
  })
  it('jpeg and jpg are the same; a PNG named .jpg is not', () => {
    expect(bytesMatch('jpeg', JPG)).toBe(true)
    expect(bytesMatch('jpg', PNG)).toBe(false)
  })
})

describe('files Claude names', () => {
  it('a picture inside the folder', async () => {
    const r = await checkFile(join(allowed, 'fig.png'), 'image')
    expect(r.ok && r.folder).toBe(allowed)
    expect(r.ok && r.kind).toBe('image')
  })
  it('the real place of a link is what counts', async () => {
    const r = await checkFile(join(allowed, 'link.png'), 'image')
    expect(r.ok && r.folder).toBe(other)
    expect(r.ok && sameFolder(r.folder, allowed)).toBe(false)
  })
  it('".." is resolved before the folder is compared', async () => {
    const r = await checkFile(join(allowed, '..', 'private', 'secret.png'), 'image')
    expect(r.ok && r.folder).toBe(other)
  })
  it('another name for the same folder (a link, or an 8.3 short name on Windows) is the same folder', async () => {
    const alias = join(root, 'figures-alias')
    symlinkSync(allowed, alias, 'junction')
    const viaAlias = await checkFile(join(alias, 'fig.png'), 'image')
    const direct = await checkFile(join(allowed, 'fig.png'), 'image')
    const folder = await realFolder(alias)
    expect(viaAlias.ok && direct.ok && folder.ok && sameFolder(viaAlias.folder, direct.folder) && sameFolder(folder.real, direct.folder)).toBe(true)
    rmSync(alias)
  })
  it('a folder inside an allowed one is a different folder', async () => {
    const r = await checkFile(join(allowed, 'inner', 'deep.png'), 'image')
    expect(r.ok && sameFolder(r.folder, allowed)).toBe(false)
  })
  it('refuses network shares, relative paths, missing files and folders', async () => {
    expect(isNetworkPath('\\\\server\\share\\a.png')).toBe(true)
    expect(isNetworkPath('//server/share/a.png')).toBe(true)
    expect(isNetworkPath('\\\\?\\UNC\\server\\a.png')).toBe(true)
    expect(isNetworkPath('C:\\Users\\a.png')).toBe(false)
    const unc = await checkFile('\\\\server\\share\\a.png', 'image')
    expect(!unc.ok && unc.error).toMatch(/network share/)
    const rel = await checkFile('fig.png', 'image')
    expect(!rel.ok && rel.error).toMatch(/not a full path/)
    const none = await checkFile(join(allowed, 'nope.png'), 'image')
    expect(!none.ok && none.error).toMatch(/no file/)
    const dir = await checkFile(join(allowed, 'inner'), 'image')
    expect(dir.ok).toBe(false)
  })
  it('refuses wrong first bytes, other kinds, empty and too big files', async () => {
    const fake = await checkFile(join(allowed, 'fake.png'), 'image')
    expect(!fake.ok && fake.error).toMatch(/not really a \.png/)
    const txt = await checkFile(join(allowed, 'notes.txt'), 'image')
    expect(!txt.ok && txt.error).toMatch(/not a picture or video/)
    const empty = await checkFile(join(allowed, 'empty.png'), 'image')
    expect(!empty.ok && empty.error).toMatch(/empty/)
    const video = await checkFile(join(allowed, 'fig.png'), 'video')
    expect(!video.ok && video.error).toMatch(/use add_image/)
    const big = join(allowed, 'big.png')
    writeFileSync(big, Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]))
    const r = await checkFile(big, 'image')
    expect(!r.ok && r.error).toMatch(/at most 10 MB/)
    rmSync(big)
  })
  it('compares folders without trailing slashes, and without case on Windows', () => {
    expect(sameFolder('C:\\Data\\Figs\\', 'c:\\data\\figs', 'win32')).toBe(true)
    expect(sameFolder('/data/Figs', '/data/figs', 'linux')).toBe(false)
  })
})

describe('pictures Claude sends', () => {
  it('takes base64 of a matching type', () => {
    const r = decodeData(PNG.toString('base64'), 'image/png')
    expect(r.ok && r.ext).toBe('png')
    const url = decodeData('data:image/png;base64,' + PNG.toString('base64'), 'image/png')
    expect(url.ok).toBe(true)
  })
  it('refuses a wrong type, bad base64, video and too much', () => {
    expect(decodeData(PNG.toString('base64'), 'image/jpeg').ok).toBe(false)
    expect(decodeData('***', 'image/png').ok).toBe(false)
    expect(decodeData(PNG.toString('base64'), 'video/mp4').ok).toBe(false)
    const r = decodeData(Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]).toString('base64'), 'image/png')
    expect(!r.ok && r.error).toMatch(/larger than 10 MB/)
  })
})

describe('list_media', () => {
  it('lists pictures and videos directly in the folder', async () => {
    const files = await listMedia(allowed)
    expect(files.map((f) => f.name)).toEqual(['chart.svg', 'empty.png', 'fake.png', 'fig.png', 'photo.jpg'])
    const f = await realFolder(join(allowed, '..', 'figures'))
    expect(f.ok && f.real).toBe(allowed)
  })
})

describe('SVG from Claude', () => {
  const clean = (svg: string): { out: string | null; removed: Removed } => {
    const removed: Removed = {}
    return { out: sanitizeSvg(svg, removed), removed }
  }
  it('keeps a plain drawing', () => {
    const { out, removed } = clean(SVG)
    expect(out).toContain('<rect')
    expect(removed).toEqual({})
  })
  it('takes out scripts, handlers, javascript: links and outside files', () => {
    const { out, removed } = clean(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)"><script>alert(2)</script>' +
        '<a xlink:href="javascript:alert(3)"><rect onclick="x()" width="5" height="5"/></a>' +
        '<image href="https://example.com/a.png"/><image href="data:image/png;base64,AAAA"/>' +
        '<style>rect { fill: url(https://example.com/x.svg#g) }</style><foreignObject><iframe src="https://x"/></foreignObject></svg>'
    )
    expect(out).not.toMatch(/script|onload|onclick|javascript|example\.com|iframe/i)
    expect(out).toContain('data:image/png')
    expect(removed.script).toBe(1)
    expect(removed.handler).toBe(2)
    expect(removed.jsUrl).toBe(1)
    expect(removed.outside).toBe(2)
    expect(removed.element).toBe(1)
  })
  it('is still an SVG file, with its namespace', () => {
    const { out } = clean(SVG)
    expect(out).toMatch(/^<\?xml[^>]*>\n<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  })
  it('refuses what is not an SVG', () => {
    expect(clean('<html><body/></html>').out).toBe(null)
    expect(clean('<svg><unclosed></svg>').out).toBe(null)
  })
})

describe('objects.add without props (spec M2, 2.1)', () => {
  const p = parseDeck(JSON.stringify({ schemaVersion: 1, title: 'x', slides: [{ id: 's1', components: [] }] }))
  if (!p.ok) throw new Error(p.error)
  const deck = p.deck
  const add = (o: unknown) => runCommand(deck, 'objects.add', { slideId: 's1', objects: [o] })
  it('a text box from just its type and box gets what Insert gives', () => {
    const r = add({ type: 'text', layout: { x: 100, y: 100, w: 400, h: 100 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'text' && c.props.fontSize).toBe(40)
    expect(c.type === 'text' && c.props.color).toBe('theme:text')
  })
  it('a text box with no box at all is placed like Insert', () => {
    const r = add({ type: 'text' })
    expect(r.ok && (r.deck.slides[0]!.components[0] as { layout: unknown }).layout).toEqual({ x: 460, y: 480, w: 1000, h: 120 })
  })
  it('shapes and lines get the toolbar look; given props win', () => {
    const r = add({ type: 'shape', layout: { x: 0, y: 0, w: 100, h: 100 }, props: { shape: 'ellipse' } })
    if (!r.ok) throw new Error(r.error)
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'shape' && [c.props.shape, c.props.fill]).toEqual(['ellipse', 'theme:accent1'])
    const l = add({ type: 'line', props: { points: [[0, 0], [10, 10]] } })
    expect(l.ok).toBe(true)
  })
  it('content is never made up', () => {
    const eq = add({ type: 'latex', layout: { x: 0, y: 0, w: 100, h: 100 } })
    expect(!eq.ok && eq.error).toMatch(/latex/)
    const img = add({ type: 'image', layout: { x: 0, y: 0, w: 100, h: 100 } })
    expect(!img.ok && img.error).toMatch(/src/)
  })
})

describe('the folder question (spec M2, 1.2)', () => {
  it('is never asked during a slide show, and one at a time', async () => {
    const { consentRefusal } = await import('../src/mcp/consent')
    expect(consentRefusal({ presenting: true, asking: false })).toBe('presenting')
    expect(consentRefusal({ presenting: true, asking: true })).toBe('presenting')
    expect(consentRefusal({ presenting: false, asking: true })).toBe('busy')
    expect(consentRefusal({ presenting: false, asking: false })).toBe(null)
  })
  it('says how long Claude waits, and counts down in the last 10 seconds', async () => {
    const { waitText } = await import('../src/mcp/consent')
    expect(waitText(50_000, 50_000)).toBe('Claude waits 50 s for your answer')
    expect(waitText(50_000, 10_500)).toBe('Claude waits 50 s for your answer')
    expect(waitText(50_000, 10_000)).toBe('Claude stops waiting in 10 s')
    expect(waitText(50_000, 2_100)).toBe('Claude stops waiting in 3 s')
    expect(waitText(50_000, -500)).toBe('Claude stops waiting in 0 s')
  })
})
