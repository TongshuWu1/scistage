import { app, BrowserWindow, clipboard, ipcMain, nativeImage, shell } from 'electron'
import log from 'electron-log/main'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, promises as fs } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { describeCommands } from '../core/commands'
import { forAgent, stylesForAgent } from '../core/htmlOut'
import { blocksOf, moduleDef } from '../core/modules'
import { toPlain } from '../core/richtext'
import { blankDeck } from '../core/sample'
import { mediaPlaces } from '../core/layouts'
import { parseDeck, type Component, type Deck, type Slide } from '../core/schema'
import { slideTitle } from './slideTitle'
import { BUILT_IN_THEMES } from '../core/theme'
import { checkSlide, describeProblems, limitsInGuide } from '../mcp/check'
import { staleText, type Stale } from '../mcp/seen'
import { findText } from '../core/textFind'
import guide from '../mcp/guide.md?raw'
import { guideNow, importedOnlyCommand, moduleCommand, toolsFor, TOOLS_CHANGED, TOOLS_QUERY } from '../mcp/imported'
import { BRIDGE_RELAY, bridgeVersion, helloAccepted, LineReader, parseHelloMeta, parseRequest, PROTOCOL_VERSION, type ConnectionInfo, type Content, type DesktopInfo, type McpInfo, type McpState, type ToolAnswer } from '../mcp/protocol'
import { checkFile, decodeData, listMedia, realFolder, sameFolder } from '../mcp/media'
import { importBytes, importFile, type ImportedAsset } from './assets'
import {
  addToConfigs,
  desktopPids,
  DESKTOP_ROUTE,
  detect,
  hasEntry,
  isDesktopClient,
  listClaudeProcesses,
  extensionInstalled,
  liveFolder,
  userDataDirOf,
  type Look,
  parseProcesses,
  realFiles,
  removeFromConfigs,
  serverEntry,
  type Places,
  type ProcessLook
} from './claudeDesktop'
import type { Presentations } from './presentation'
import type { SlideLook } from './exportPrint'
import { appKind, type AppKind } from '../core/tray'

/**
 * The app's end of the AI connection (spec M1): a local pipe that the bridge (src/mcp/bridge.ts) connects to.
 *
 * - It exists only while SciStage runs and the user has turned AI access on.
 * - A client must first send the token written to connection.json in the user's own data folder; it is new
 *   at every start. Until then nothing is answered, and after 3 seconds without it the connection is closed.
 * - Reads are answered here from the deck the page holds. Writes go to the page, which runs them through the
 *   same command layer, undo history and autosave as the menus, as one undo step.
 */

/** What the page says about the presentation on screen. */
type Snapshot =
  | { open: false }
  | { open: true; folder: string; deckJson: string; slideIndex: number; selectedIds: string[]; groupId: string | null; readOnly: boolean; viewing: string | null; presenting: boolean }

type RunReply = { ok: true; deckJson: string; results: unknown[]; touched: string[]; removedUses?: { slideId: string; useId: string; name: string; where: string }[] } | { ok: false; error: string; stale?: Stale[]; deckJson?: string }
/** A refused change as Claude's answer: a stale-object refusal shows the objects as they are now (mcp/seen.ts). */
function refusal(reply: Extract<RunReply, { ok: false }>): string {
  if (!reply.stale || !reply.deckJson) return reply.error
  const parsed = parseDeck(reply.deckJson)
  return parsed.ok ? staleText(parsed.deck, reply.stale) : reply.error
}

/** find_text lists at most this many hits (and says how many there are). */
const FIND_LIMIT = 100
const HELLO_MS = 3000
/** A stand-in picture under the pointer when the extension file is dragged out and the system has no icon for .mcpb. */
const DRAG_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const PAGE_TIMEOUT_MS = 20_000
/**
 * How long the folder question waits for the person (spec M2, 1.2). The spec says 60 s; this is a little less so that the
 * answer reaches Claude before an AI app gives up on the call itself (the MCP SDK's default wait is 60 s).
 * Tests set SCISTAGE_AI_CONSENT_MS.
 */
const CONSENT_MS = Number(process.env['SCISTAGE_AI_CONSENT_MS']) > 0 ? Number(process.env['SCISTAGE_AI_CONSENT_MS']) : 50_000

const text = (t: string): Content => ({ type: 'text', text: t })
const fail = (t: string): Omit<ToolAnswer, 'id'> => ({ isError: true, content: [text(t)] })
/** The Studio switch (spec A4a): animation modules are offered to Claude only with it on, as to people. */
/** The module library (spec A4b): on unless SCISTAGE_MODULES=0. Module commands and get_blocks follow it. */
const modulesOn = (): boolean => process.env['SCISTAGE_MODULES'] !== '0'
const NOT_YET = 'Animation modules are turned off in this SciStage. Use click animations (motion.*) and triggers instead.'
/** A slide for Claude: each module use says which module it is by name ("Reveal"), not only by id. */
function withModuleNames(slide: Slide, deck: Deck): Slide {
  if (!slide.uses || slide.uses.length === 0) return slide
  return { ...slide, uses: slide.uses.map((u) => ({ ...u, moduleName: moduleDef(u.module, deck)?.name ?? '(missing module)' })) }
}
const NOTHING_OPEN = 'No presentation is open in SciStage (the user is on the Home screen). Ask the user to open one, or make a new one with create_presentation.'

export function setupMcp(o: {
  getMain: () => BrowserWindow | null
  presentations: Presentations
  lookAt: (deckJson: string, wanted: { slide: number; step: number | null; width: number | null }[]) => Promise<SlideLook[]>
  setting: () => boolean
  setSetting: (on: boolean) => void
  /** Folders the person always allows pictures and video from (spec M2). */
  folders: () => string[]
  setFolders: (folders: string[]) => void
  /** "Keep SciStage in the tray when I close the window" (spec M4). */
  keepInTray: () => boolean
  setKeepInTray: (on: boolean) => void
  /** The window is in the tray and a question needs the person: bring it back (spec M4, R8). */
  needPerson: () => void
  /** The menus show whether AI access is on. */
  onChange: () => void
}): { state: () => McpState; start: () => void; quit: () => void } {
  const dir = join(app.getPath('userData'), 'mcp')
  const connectionFile = join(dir, 'connection.json')
  /** New at every start of the app (spec M1, section 1). */
  const token = randomBytes(32).toString('hex')
  // On Windows a named pipe, named after the user and this data folder so two Windows users (or a test) never meet.
  // Elsewhere a Unix socket inside the data folder, which only this user can enter.
  const pipe =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\scistage-${createHash('sha256').update(`${userInfo().username}\n${app.getPath('userData')}`).digest('hex').slice(0, 24)}`
      : join(dir, 'scistage.sock')

  let server: Server | null = null
  const sockets = new Set<Socket>()
  const trusted = new Set<Socket>()
  /** Which AI app each trusted connection is, for the tray's status line (spec M4). */
  const kinds = new Map<Socket, AppKind>()
  let stopped = false
  let error: string | null = null
  /** Claude Desktop connected since SciStage started, and how (spec M3). */
  let desktop: McpState['desktop'] = null
  /** The Claude Desktop extension that last connected keeps its own old tool list (installed before the relay). */
  let desktopOld = false

  const state = (): McpState => ({ enabled: o.setting(), listening: server !== null, clients: trusted.size, stopped, error, desktop, desktopOld, keepInTray: o.keepInTray(), apps: [...kinds.values()] })
  const announce = (): void => {
    o.getMain()?.webContents.send('mcp:state', state())
    o.onChange()
  }

  // ---- talking to the page ----

  let nextRid = 1
  const waiting = new Map<number, (v: unknown) => void>()
  ipcMain.on('mcp:reply', (e, rid: unknown, value: unknown) => {
    if (e.sender !== o.getMain()?.webContents || typeof rid !== 'number') return
    waiting.get(rid)?.(value)
  })
  function askPage<T>(kind: string, args: unknown = null, wait = PAGE_TIMEOUT_MS): Promise<T | null> {
    const win = o.getMain()
    if (!win || win.webContents.isLoading()) return Promise.resolve(null)
    const rid = nextRid++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiting.delete(rid)
        resolve(null)
      }, wait)
      waiting.set(rid, (v) => {
        clearTimeout(timer)
        waiting.delete(rid)
        resolve(v as T)
      })
      win.webContents.send('mcp:request', rid, kind, args)
    })
  }

  /** Wait (briefly) until the page has opened `file`; then its first slide's id (null for none), or undefined if it did not. */
  async function waitOpen(file: string): Promise<string | null | undefined> {
    for (let t = 0; t < 40; t++) {
      await new Promise((r) => setTimeout(r, 250))
      const snap = await askPage<Snapshot>('snapshot')
      if (snap?.open && snap.folder === dirname(file)) {
        const d = parseDeck(snap.deckJson)
        return (d.ok ? d.deck.slides[0]?.id : undefined) ?? null
      }
    }
    return undefined
  }
  /** `seen`: the slides this read shows Claude (get_slide), so that it may change them (mcp/seen.ts). */
  async function openDeck(seen?: string[] | 'all'): Promise<{ snap: Extract<Snapshot, { open: true }>; deck: Deck } | string> {
    const snap = await askPage<Snapshot>('snapshot', seen ? { seen } : null)
    if (!snap || !snap.open) return NOTHING_OPEN
    const parsed = parseDeck(snap.deckJson)
    if (!parsed.ok) return `SciStage could not read its own presentation: ${parsed.error}`
    noteKind(!!parsed.deck.styles)
    return { snap, deck: parsed.deck }
  }
  /** Whether the open deck is an imported HTML deck, as the bridges last saw it (they assume a deck made in SciStage). */
  let importedOpen = false
  /** Another kind of deck is open: the bridges list other tools now, so they are told to ask again. */
  const noteKind = (imported: boolean): void => {
    if (importedOpen !== imported) for (const sk of trusted) if (!sk.destroyed) sk.write(JSON.stringify({ event: TOOLS_CHANGED }) + '\n')
    importedOpen = imported
  }
  /** Is an imported deck open? Asked of the page; a deck made in SciStage (or none) is the default. */
  const importedNow = async (): Promise<boolean> => {
    const r = await openDeck()
    return typeof r !== 'string' && !!r.deck.styles
  }
  const slideIndexOf = (deck: Deck, args: Record<string, unknown>): number | string => {
    const id = args['slideId']
    if (typeof id !== 'string') return 'Give a "slideId" (see get_deck).'
    const i = deck.slides.findIndex((s) => s.id === id)
    return i < 0 ? `There is no slide with the id "${id}". get_deck lists the slides.` : i
  }

  /** check_slide's problems for some slides, as text. Measuring needs the slides drawn, which takes a moment. */
  async function problemsText(deck: Deck, deckJson: string, slideIds: string[]): Promise<string> {
    const idx = slideIds.map((id) => deck.slides.findIndex((s) => s.id === id)).filter((i) => i >= 0)
    if (idx.length === 0) return ''
    const looks = await o.lookAt(deckJson, idx.map((slide) => ({ slide, step: null, width: null })))
    return idx.map((i, k) => describeProblems(deck.slides[i]!.id, checkSlide(deck, deck.slides[i]!, looks[k]!.overflow, looks[k]!.textBottom))).join('\n')
  }


  // ---- pictures and video (spec M2) ----

  type Box = { x: number; y: number; w: number; h: number }
  const boxOf = (v: unknown): Box | null | string => {
    if (v === undefined || v === null) return null
    const b = v as Record<string, unknown>
    const ok = typeof v === 'object' && ['x', 'y', 'w', 'h'].every((k) => typeof b[k] === 'number' && Number.isFinite(b[k]))
    if (!ok || (b['w'] as number) <= 0 || (b['h'] as number) <= 0) return '"box" must be { x, y, w, h } in slide pixels, with w and h above 0.'
    return { x: Math.round(b['x'] as number), y: Math.round(b['y'] as number), w: Math.round(b['w'] as number), h: Math.round(b['h'] as number) }
  }
  const cleanName = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : fallback)
  const removedText = (r: Record<string, number | undefined>): string => {
    const names: [string, string, string][] = [
      ['script', 'script', 'scripts'],
      ['handler', 'event handler', 'event handlers'],
      ['jsUrl', 'javascript: link', 'javascript: links'],
      ['element', 'element that could load or run something', 'elements that could load or run something'],
      ['outside', 'outside file or web address', 'outside files or web addresses'],
      ['import', '@import', '@imports']
    ]
    const parts = names.filter(([k]) => (r[k] ?? 0) > 0).map(([k, one, many]) => `${r[k]} ${r[k] === 1 ? one : many}`)
    return parts.length ? `Removed from the SVG: ${parts.join(', ')}.` : ''
  }

  /** Ask the person whether Claude may use a file from a folder that is not allowed yet. */
  async function askForFolder(name: string, folder: string): Promise<'once' | 'always' | string> {
    o.needPerson()
    const win = o.getMain()
    if (win && !win.isFocused()) {
      win.flashFrame(true)
      win.once('focus', () => win.flashFrame(false))
    }
    const answer = await askPage<string>('consent', { name, folder, ms: CONSENT_MS }, CONSENT_MS + 5000)
    win?.flashFrame(false)
    if (answer === 'once' || answer === 'always') return answer
    if (answer === 'no') return 'The person said no to that folder.'
    if (answer === 'presenting') return 'A slide show is running. Try again when it has ended.'
    if (answer === 'busy') return 'SciStage is already asking the person something. Try again in a moment.'
    return "The person didn't answer. Ask them in the chat first."
  }

  /** A file Claude names: checked, and allowed by the person, before anything is read. */
  async function allowedFile(path: unknown, want: 'image' | 'video' | 'any'): Promise<Extract<Awaited<ReturnType<typeof checkFile>>, { ok: true }> | string> {
    const f = await checkFile(path, want)
    if (!f.ok) return f.error
    if (o.folders().some((a) => sameFolder(a, f.folder))) return f
    const answer = await askForFolder(f.name, f.folder)
    if (answer === 'always') {
      if (!o.folders().some((a) => sameFolder(a, f.folder))) o.setFolders([...o.folders(), f.folder])
      announce()
    } else if (answer !== 'once') return answer
    return f
  }

  /** Bytes or a file into the presentation's assets/, as drag and drop does. SVG is cleaned first. */
  async function importMedia(args: Record<string, unknown>, want: 'image' | 'video' | 'any'): Promise<{ asset: ImportedAsset; name: string; note: string } | string> {
    const hasData = args['data'] !== undefined
    const hasPath = args['path'] !== undefined
    if (hasData === hasPath) return want === 'video' ? 'Give "path": the full path of the video file.' : 'Give either "data" (with "mime") or "path", not both.'
    let bytes: Uint8Array | null = null
    let ext: string
    let name: string
    let path: string | null = null
    if (hasData) {
      if (want === 'video') return 'Videos can only come from a file: give "path".'
      const d = decodeData(args['data'], args['mime'])
      if (!d.ok) return d.error
      bytes = d.bytes
      ext = d.ext
      name = cleanName(args['name'], 'picture')
    } else {
      const f = await allowedFile(args['path'], want)
      if (typeof f === 'string') return f
      ext = f.ext
      name = cleanName(args['name'], f.name.replace(/\.[^.]+$/, ''))
      path = f.real
    }
    let note = ''
    if (ext === 'svg') {
      const text = new TextDecoder().decode(bytes ?? (await fs.readFile(path!)))
      const clean = await askPage<{ svg: string | null; removed: Record<string, number> }>('sanitizeSvg', { svg: text })
      if (!clean) return NOTHING_OPEN
      if (clean.svg === null) return 'That is not a valid SVG picture.'
      bytes = new TextEncoder().encode(clean.svg)
      note = removedText(clean.removed)
      path = null
    }
    const fileName = `${name.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'picture'}.${ext}`
    const asset = path ? await importFile(path) : await importBytes(fileName, bytes!)
    return { asset, name, note }
  }

  /** The page's answer to a change, as the tool's answer, with check_slide's problems for the slide. */
  async function runAndReport(label: string, commands: unknown[], result: (r: unknown[]) => unknown, note: string): Promise<Omit<ToolAnswer, 'id'>> {
    const reply = await askPage<RunReply>('run', { label, commands })
    if (!reply) return fail(NOTHING_OPEN)
    if (!reply.ok) return fail(refusal(reply))
    const parsed = parseDeck(reply.deckJson)
    const checks = parsed.ok ? await problemsText(parsed.deck, reply.deckJson, reply.touched).catch((e: Error) => `(The check could not run: ${e.message})`) : ''
    return { content: [text(JSON.stringify(result(reply.results))), ...(note ? [text(note)] : []), ...(checks ? [text(checks)] : [])] }
  }

  /** Before reading or copying anything: is there a presentation Claude may change? */
  async function editableDeck(): Promise<{ deck: Deck; snap: Extract<Snapshot, { open: true }> } | string> {
    const r = await openDeck()
    if (typeof r === 'string') return r
    if (r.snap.viewing) return `${r.snap.viewing} (The user is looking at an old version; ask them to go back to the current one.)`
    if (r.snap.readOnly) return 'This presentation is read-only here, so changes could not be saved. Ask the user to save a copy first (File > Save a Copy).'
    return r
  }

  async function addMedia(args: Record<string, unknown>, kind: 'image' | 'video'): Promise<Omit<ToolAnswer, 'id'>> {
    const r = await editableDeck()
    if (typeof r === 'string') return fail(r)
    const i = slideIndexOf(r.deck, args)
    if (typeof i === 'string') return fail(i)
    const box = boxOf(args['box'])
    if (typeof box === 'string') return fail(box)
    const got = await importMedia(args, kind)
    if (typeof got === 'string') return fail(got)
    let layout = box
    let takes: string | null = null
    if (!layout) {
      // Placed as the person's Insert places it (W18.3): in the slide's empty body part, which goes, else under the title.
      const size = await askPage<{ width: number; height: number }>('measure', { kind: got.asset.kind, src: got.asset.src })
      const place = mediaPlaces(r.deck.slides[i]!, [size ?? { width: 1280, height: 720 }], r.deck.canvas)[0]!
      layout = place.box
      takes = place.takes
    }
    const slideId = r.deck.slides[i]!.id
    const object = { type: got.asset.kind, name: got.name, layout, props: { src: got.asset.src } }
    const label = `add ${got.asset.kind === 'image' ? 'picture' : 'video'} ${got.name}`
    const commands = [
      { id: 'objects.add', params: { slideId, objects: [object], ...(takes ? { avoidOverlap: false } : {}) } },
      ...(takes ? [{ id: 'objects.delete', params: { slideId, ids: [takes] } }] : [])
    ]
    return runAndReport(label, commands, (res) => ({ done: true, id: (res[0] as { ids: string[] }).ids[0], src: got.asset.src, layout, ...(takes ? { replacedEmptyPart: takes } : {}) }), got.note)
  }

  async function replaceMedia(args: Record<string, unknown>): Promise<Omit<ToolAnswer, 'id'>> {
    const r = await editableDeck()
    if (typeof r === 'string') return fail(r)
    const id = args['objectId']
    if (typeof id !== 'string') return fail('Give "objectId": the picture or video to replace.')
    // Directly on a slide, or inside a group.
    let found: { slideId: string; groupId?: string; c: Component } | null = null
    const visit = (slideId: string, items: Component[], groupId?: string): void => {
      for (const c of items) {
        if (found) return
        if (c.id === id) found = { slideId, ...(groupId ? { groupId } : {}), c }
        else if (c.type === 'group') visit(slideId, c.children, c.id)
      }
    }
    for (const s of r.deck.slides) visit(s.id, s.components)
    const hit = found as { slideId: string; groupId?: string; c: Component } | null
    if (!hit) return fail(`There is no object with the id "${id}".`)
    if (hit.c.type !== 'image' && hit.c.type !== 'video') return fail(`"${id}" is a ${hit.c.type}, not a picture or video.`)
    // Without a new "name", the file keeps the name it was added with (its object's name, else its old file name).
    const oldName = hit.c.name ?? hit.c.props.src.replace(/^assets\//, '').replace(/^[0-9a-f]{8}-/, '').replace(/\.[^.]+$/, '')
    const got = await importMedia(args['name'] === undefined ? { ...args, name: oldName } : args, hit.c.type)
    if (typeof got === 'string') return fail(got)
    if (got.asset.kind !== hit.c.type) return fail(`"${id}" is a ${hit.c.type === 'image' ? 'picture' : 'video'}; replace it with the same kind.`)
    // Same box and step; a crop made for the old picture no longer applies, nor does an old video's poster.
    const next =
      hit.c.type === 'image'
        ? { ...hit.c, props: { ...hit.c.props, src: got.asset.src, crop: { l: 0, t: 0, r: 0, b: 0 } } }
        : { ...hit.c, props: { ...hit.c.props, src: got.asset.src, poster: undefined } }
    const label = `replace ${hit.c.type === 'image' ? 'picture' : 'video'} ${hit.c.name ?? got.name}`
    return runAndReport(label, [{ id: 'objects.replace', params: { slideId: hit.slideId, ...(hit.groupId ? { groupId: hit.groupId } : {}), objects: [JSON.parse(JSON.stringify(next))] } }], () => ({ done: true, id, src: got.asset.src }), got.note)
  }

  async function listFolder(args: Record<string, unknown>): Promise<Omit<ToolAnswer, 'id'>> {
    const f = await realFolder(args['folder'])
    if (!f.ok) return fail(f.error)
    if (!o.folders().some((a) => sameFolder(a, f.real))) return fail('The person has not allowed that folder. Ask them in the chat, then add one picture from it with add_image or add_video: SciStage will ask them, and they can choose "Always allow this folder".')
    return { content: [text(JSON.stringify({ folder: f.real, files: await listMedia(f.real) }))] }
  }

  // ---- the tools ----

  async function handle(tool: string, args: Record<string, unknown>): Promise<Omit<ToolAnswer, 'id'>> {
    switch (tool) {
      case TOOLS_QUERY: {
        const imported = await importedNow()
        return { content: [text(JSON.stringify(toolsFor(imported, modulesOn())))] }
      }
      case 'get_guide':
        return { content: [text(guideNow(limitsInGuide(guide), await importedNow(), modulesOn()))] }
      case 'list_commands': {
        const imported = await importedNow()
        return { content: [text(JSON.stringify(describeCommands().filter((c) => (imported || !importedOnlyCommand(c.id)) && (modulesOn() || !moduleCommand(c.id)))))] }
      }
      case 'get_blocks': {
        if (!modulesOn()) return fail(NOT_YET)
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        return { content: [text(JSON.stringify(blocksOf(r.deck)))] }
      }
      case 'get_deck': {
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        const { deck, snap } = r
        return {
          content: [
            text(
              JSON.stringify({
                title: deck.title,
                theme: deck.theme.name,
                canvas: deck.canvas,
                footer: deck.footer,
                currentSlideId: deck.slides[snap.slideIndex]?.id ?? null,
                readOnly: snap.readOnly || snap.viewing !== null,
                slides: deck.slides.map((s, i) => ({ id: s.id, number: i + 1, title: slideTitle(s), objects: s.components.length, hasNotes: s.notes.trim() !== '' }))
              })
            )
          ]
        }
      }
      case 'get_slide': {
        const r = await openDeck(typeof args['slideId'] === 'string' ? [args['slideId']] : undefined)
        if (typeof r === 'string') return fail(r)
        const i = slideIndexOf(r.deck, args)
        if (typeof i === 'string') return fail(i)
        // Inline styles in the author's units (vh, rem); the commands take them back (spec I 9).
        return { content: [text(JSON.stringify(forAgent(withModuleNames(r.deck.slides[i]!, r.deck))))] }
      }
      case 'find_text': {
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        const query = typeof args['query'] === 'string' ? args['query'] : ''
        if (!query) return fail('Give a "query": the words to find.')
        const slideIds = Array.isArray(args['slideIds']) ? args['slideIds'].filter((x): x is string => typeof x === 'string') : undefined
        const hits = findText(r.deck, { find: query, matchCase: args['matchCase'] === true, wholeWord: args['wholeWord'] === true }, slideIds)
        return { content: [text(JSON.stringify({ total: hits.length, ...(hits.length > FIND_LIMIT ? { truncated: true } : {}), hits: hits.slice(0, FIND_LIMIT) }))] }
      }
      case 'get_styles': {
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        const selector = typeof args['selector'] === 'string' && args['selector'].trim() !== '' ? args['selector'] : undefined
        const styles = stylesForAgent(r.deck, selector)
        if (!styles) return fail('This presentation has no deck stylesheet: it was not imported from HTML. Its look comes from the theme (get_deck) and each object\'s props.')
        return { content: [text(JSON.stringify(styles))] }
      }
      case 'get_selection': {
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        return { content: [text(JSON.stringify({ slideId: r.deck.slides[r.snap.slideIndex]?.id ?? null, selectedIds: r.snap.selectedIds, insideGroupId: r.snap.groupId }))] }
      }
      case 'screenshot_slide': {
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        const i = slideIndexOf(r.deck, args)
        if (typeof i === 'string') return fail(i)
        const step = typeof args['step'] === 'number' && Number.isInteger(args['step']) && args['step'] >= 0 ? args['step'] : null
        const [look] = await o.lookAt(r.snap.deckJson, [{ slide: i, step, width: 960 }])
        return { content: [{ type: 'image', data: look!.png!.toString('base64'), mimeType: 'image/png' }, text(`Slide ${i + 1} (${r.deck.slides[i]!.id})${step !== null ? ` after ${step} click${step === 1 ? '' : 's'}` : ''}, 960 px wide; the slide is ${r.deck.canvas.width} px wide.`)] }
      }
      case 'check_slide': {
        const r = await openDeck()
        if (typeof r === 'string') return fail(r)
        const i = slideIndexOf(r.deck, args)
        if (typeof i === 'string') return fail(i)
        return { content: [text(await problemsText(r.deck, r.snap.deckJson, [r.deck.slides[i]!.id]))] }
      }
      case 'run_commands': {
        const commands = args['commands']
        if (!Array.isArray(commands) || commands.length === 0) return fail('Give "commands": a list of { id, params } (see list_commands).')
        if (!modulesOn() && commands.some((c) => typeof (c as { id?: unknown } | null)?.id === 'string' && moduleCommand((c as { id: string }).id))) return fail(NOT_YET)
        const reply = await askPage<RunReply>('run', { label: args['label'], commands })
        if (!reply) return fail(NOTHING_OPEN)
        if (!reply.ok) return fail(refusal(reply))
        const parsed = parseDeck(reply.deckJson)
        const checks = parsed.ok ? await problemsText(parsed.deck, reply.deckJson, reply.touched).catch((e: Error) => `(The check could not run: ${e.message})`) : ''
        // Animation modules that went with the change (spec A4 M3): named, so that Claude can tell the person.
        const removed = reply.removedUses && reply.removedUses.length > 0 ? { modulesRemoved: reply.removedUses.map((u) => ({ slideId: u.slideId, use: u.useId, what: `${u.name} ${u.where}` })) } : {}
        return { content: [text(JSON.stringify({ done: true, results: reply.results, slidesChanged: reply.touched, ...removed })), ...(checks ? [text(checks)] : [])] }
      }
      case 'undo': {
        const reply = await askPage<{ ok: true; undone: string; deckJson: string; touched: string[] } | { ok: false; error: string }>('undo', {})
        if (!reply) return fail(NOTHING_OPEN)
        if (!reply.ok) return fail(reply.error)
        const parsed = parseDeck(reply.deckJson)
        const checks = parsed.ok ? await problemsText(parsed.deck, reply.deckJson, reply.touched).catch((e: Error) => `(The check could not run: ${e.message})`) : ''
        return { content: [text(JSON.stringify({ done: true, undone: reply.undone, slidesChanged: reply.touched })), ...(checks ? [text(checks)] : [])] }
      }
      case 'select': {
        const reply = await askPage<{ ok: boolean; error?: string }>('select', { slideId: args['slideId'], ids: args['ids'] ?? [] })
        if (!reply) return fail(NOTHING_OPEN)
        return reply.ok ? { content: [text('Shown to the user.')] } : fail(reply.error ?? 'Could not show that.')
      }
      case 'create_presentation': {
        const title = typeof args['title'] === 'string' ? args['title'].trim().slice(0, 80) : ''
        if (!title) return fail('Give the new presentation a "title".')
        const wanted = typeof args['theme'] === 'string' ? args['theme'] : null
        const theme = wanted === null ? undefined : BUILT_IN_THEMES.find((t) => t.name.toLowerCase() === wanted.toLowerCase())
        if (wanted !== null && !theme) return fail(`There is no theme "${wanted}". Use one of: ${BUILT_IN_THEMES.map((t) => t.name).join(', ')}.`)
        const deck: Deck = { ...blankDeck(), title, ...(theme ? { theme } : {}) }
        // The page says whether the open presentation may be taken away now: never while the person types or drags,
        // never during a slide show (W15.1, W15.2). No answer (the page is loading): as before.
        const gate = await askPage<{ ok: true } | { ok: false; error: string }>('swap')
        if (gate && !gate.ok) return fail(gate.error)
        const made = await o.presentations.createAndOpen(deck)
        if (!made.ok) return fail(made.error)
        // The page first writes what it had open, then opens the new one. Wait for that, briefly.
        for (let t = 0; t < 40; t++) {
          await new Promise((r) => setTimeout(r, 250))
          const snap = await askPage<Snapshot>('snapshot')
          if (snap?.open && snap.folder === dirname(made.file)) {
            // Claude made it, so it has seen all of it (the title slide's boxes): it may fill them in.
            await askPage<Snapshot>('snapshot', { seen: 'all' })
            const d = parseDeck(snap.deckJson)
            const first = d.ok ? d.deck.slides[0]?.id : undefined
            return { content: [text(JSON.stringify({ created: made.name, open: true, firstSlideId: first ?? null }))] }
          }
        }
        return { content: [text(JSON.stringify({ created: made.name, open: false, note: 'SciStage was asked to open it; the user may need to answer a question in SciStage first. Call get_deck in a moment.' }))] }
      }
      case 'duplicate_presentation': {
        const reply = await askPage<{ ok: true; deckJson: string } | { ok: false; error: string }>('duplicate', {})
        if (!reply) return fail(NOTHING_OPEN)
        if (!reply.ok) return fail(reply.error)
        const parsed = parseDeck(reply.deckJson)
        if (!parsed.ok) return fail(`SciStage could not read its own presentation: ${parsed.error}`)
        const original = parsed.deck.title
        const wanted = typeof args['title'] === 'string' && args['title'].trim() ? args['title'].trim().slice(0, 80) : `${original} (copy)`.slice(0, 80)
        const made = await o.presentations.duplicateAndOpen(reply.deckJson, wanted)
        if (!made.ok) return fail(made.error)
        const first = await waitOpen(made.file)
        if (first === undefined) return { content: [text(JSON.stringify({ created: made.name, title: made.title, open: false, note: 'The copy was made; SciStage was asked to open it, and the user may need to answer a question in SciStage first. Call get_deck in a moment: until the copy is open, do not change anything.' }))] }
        // Claude made the copy, and all of it is still untouched in the original: it counts as seen (design, PR 68).
        await askPage<Snapshot>('snapshot', { seen: 'all' })
        await askPage('copied', { from: original, title: made.title })
        return { content: [text(JSON.stringify({ created: made.name, title: made.title, open: true, firstSlideId: first, original, note: `The presentation open now is the COPY "${made.title}". The original "${original}" is unchanged and no longer open. Before you rewrite an object, read its slide (get_slide): the user may edit the copy too.` }))] }
      }
      case 'add_image':
        return addMedia(args, 'image')
      case 'add_video':
        return addMedia(args, 'video')
      case 'replace_media':
        return replaceMedia(args)
      case 'list_media':
        return listFolder(args)
      default:
        return fail(`SciStage has no tool called "${tool}".`)
    }
  }

  // ---- the pipe ----

  function serve(socket: Socket): void {
    sockets.add(socket)
    socket.setEncoding('utf8')
    const reader = new LineReader()
    let authed = false
    let queue: Promise<unknown> = Promise.resolve()
    const hello = setTimeout(() => socket.destroy(), HELLO_MS)
    const send = (v: unknown): void => {
      if (!socket.destroyed) socket.write(JSON.stringify(v) + '\n')
    }
    socket.on('data', (chunk: string) => {
      let lines: string[]
      try {
        lines = reader.push(chunk)
      } catch {
        return void socket.destroy()
      }
      for (const line of lines) {
        if (!authed) {
          const ok = helloAccepted(line, token)
          clearTimeout(hello)
          if (!ok) {
            send({ ok: false, error: 'wrong token' })
            socket.end()
            return void setTimeout(() => socket.destroy(), 200)
          }
          authed = true
          trusted.add(socket)
          const meta = parseHelloMeta(line)
          log.info(`AI connection: ${meta.client ?? 'a bridge'} for ${meta.mcpClient ?? 'an unnamed app'}${meta.route ? ` (${meta.route})` : ''}`)
          // Only SciStage's entry in Claude Desktop's settings starts a bridge with this route, so the route alone says
          // Claude Desktop, whatever name it gives itself; the extension says so by its name.
          kinds.set(socket, appKind(meta, DESKTOP_ROUTE, isDesktopClient))
          if (meta.route === DESKTOP_ROUTE) desktop = 'settings'
          else if (isDesktopClient(meta.mcpClient)) {
            desktop = desktop ?? 'extension'
            // Connected through the extension: an entry SciStage put in the settings earlier would give Claude every
            // tool twice once Claude Desktop reads it, so SciStage takes its own entry out (only its own key).
            void dropSettingsEntry()
            // An extension's bridge is a copy that SciStage updates don't replace; one from before the relay keeps its own tool list.
            desktopOld = (meta.relay ?? 0) < BRIDGE_RELAY
            if (desktopOld) log.warn(`AI connection: the Claude Desktop extension's bridge (${bridgeVersion(meta.client) ?? 'unknown version'}) is older than this SciStage's (${app.getVersion()}) and keeps its own tool list; drag the extension into Claude Desktop again to update it`)
          }
          send({ ok: true, protocol: PROTOCOL_VERSION, app: app.getVersion() })
          announce()
          continue
        }
        const req = parseRequest(line)
        if ('error' in req) {
          if (req.id !== null) send({ id: req.id, ...fail(req.error) })
          continue
        }
        // One call at a time per connection, in order.
        queue = queue.then(async () => {
          const answer = await handle(req.tool, req.args).catch((e: Error) => fail(`SciStage hit an error: ${e.message}`))
          send({ id: req.id, ...answer })
        })
      }
    })
    socket.on('error', () => undefined)
    socket.on('close', () => {
      clearTimeout(hello)
      sockets.delete(socket)
      kinds.delete(socket)
      if (trusted.delete(socket)) announce()
    })
  }

  async function open(): Promise<void> {
    if (server) return
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      if (process.platform !== 'win32') await fs.rm(pipe, { force: true })
      const s = createServer(serve)
      await new Promise<void>((resolve, reject) => {
        s.once('error', reject)
        s.listen(pipe, () => {
          s.removeListener('error', reject)
          resolve()
        })
      })
      server = s
      if (process.platform !== 'win32') await fs.chmod(pipe, 0o600)
      const info: ConnectionInfo = { pipe, token, pid: process.pid, protocol: PROTOCOL_VERSION }
      const tmp = `${connectionFile}.tmp-${process.pid}`
      await fs.writeFile(tmp, JSON.stringify(info), { mode: 0o600 })
      await fs.rename(tmp, connectionFile)
      error = null
    } catch (e) {
      error = `Could not open the connection for AI apps: ${(e as Error).message}`
      console.error(error)
    }
    announce()
  }

  function close(): void {
    for (const s of sockets) s.destroy()
    sockets.clear()
    trusted.clear()
    const s = server
    server = null
    s?.close()
    void fs.rm(connectionFile, { force: true }).catch(() => undefined)
    if (process.platform !== 'win32') void fs.rm(pipe, { force: true }).catch(() => undefined)
    announce()
  }

  // ---- what the page and the menus can do ----

  const bridgeFile = (): string => (app.isPackaged ? join(process.resourcesPath, 'mcp', 'scistage-mcp.js') : join(app.getAppPath(), 'resources', 'mcp', 'scistage-mcp.js'))
  const bundleFile = (): string => join(bridgeFile(), '..', 'scistage.mcpb')
  /**
   * The program and bridge file an AI app starts. A Linux AppImage runs from a folder mounted under /tmp that is
   * gone once SciStage quits (and named anew at each start), so there the AI app starts the .AppImage file itself
   * and a copy of the bridge kept in the data folder, refreshed at each call so an updated AppImage brings its own.
   */
  const launch = (): { exe: string; bridge: string } => {
    const appImage = process.platform === 'linux' && app.isPackaged ? process.env['APPIMAGE'] : undefined
    if (!appImage) return { exe: process.execPath, bridge: bridgeFile() }
    const copy = join(dir, 'scistage-mcp.js')
    try {
      mkdirSync(dir, { recursive: true })
      copyFileSync(bridgeFile(), copy)
      return { exe: appImage, bridge: copy }
    } catch (err) {
      log.warn(`Could not copy the AI bridge out of the AppImage: ${(err as Error).message}`)
      return { exe: appImage, bridge: bridgeFile() }
    }
  }
  /**
   * Claude Code starts the bridge with SciStage's own program acting as Node (ELECTRON_RUN_AS_NODE), so the user
   * needs nothing else installed. --scope user makes it available in every folder, not only the current one.
   */
  const claudeCode = (): string => {
    const { exe, bridge } = launch()
    return `claude mcp add --scope user scistage -e ELECTRON_RUN_AS_NODE=1 -- "${exe}" "${bridge}"`
  }

  ipcMain.handle('mcp:info', (): McpInfo => ({ ...state(), claudeCode: claudeCode(), bundle: existsSync(bundleFile()) }))
  ipcMain.handle('mcp:setEnabled', async (_e, on: unknown) => {
    o.setSetting(on === true)
    stopped = false
    if (on === true) await open()
    else close()
    return state()
  })
  ipcMain.handle('mcp:setKeepInTray', (_e, on: unknown) => {
    o.setKeepInTray(on === true)
    announce()
    return state()
  })
  ipcMain.handle('mcp:stop', () => {
    stopped = true
    close()
    return state()
  })
  ipcMain.handle('mcp:reconnect', async () => {
    stopped = false
    if (o.setting()) await open()
    return state()
  })
  // ---- Claude Desktop (spec M3): SciStage adds itself to Claude Desktop's settings file ----

  /**
   * Where Claude Desktop keeps its settings. SCISTAGE_CLAUDE_HOME (tests only) points both folders into a test
   * folder, and SCISTAGE_CLAUDE_PROCS names a file listing "pid|path" lines that stand in for the running processes.
   */
  const fakeHome = process.env['SCISTAGE_CLAUDE_HOME']
  const places = (): Places =>
    fakeHome ? { localAppData: join(fakeHome, 'Local'), appData: join(fakeHome, 'Roaming') } : { localAppData: process.env['LOCALAPPDATA'] ?? '', appData: app.getPath('appData') }
  const look: Look = {
    exists: existsSync,
    list: (dir) => {
      try {
        return readdirSync(dir)
      } catch {
        return []
      }
    },
    mtime: (f) => {
      try {
        return statSync(f).mtimeMs
      } catch {
        return null
      }
    }
  }
  let checking: Promise<{ pids: number[]; dataDir: string | null }> | null = null
  let lastLook = ''
  /** Claude Desktop's running processes, and the folder they were started with. One check at a time; logged when the answer changes. */
  const runningLook = (): Promise<{ pids: number[]; dataDir: string | null }> => {
    const get = async (): Promise<ProcessLook> => {
      const f = process.env['SCISTAGE_CLAUDE_PROCS']
      if (f) return { procs: parseProcesses((await fs.readFile(f, 'utf8').catch(() => '')) || ''), note: 'test list' }
      return listClaudeProcesses()
    }
    checking ??= get()
      .then((r) => {
        const pids = desktopPids(r.procs)
        const dataDir = r.procs.filter((x) => pids.includes(x.pid)).map((x) => userDataDirOf(x.cmd ?? '')).find((d) => !!d) ?? null
        const line = `Claude Desktop running check: ${pids.length ? `running (${pids.join(', ')})${dataDir ? `, data folder ${dataDir}` : ''}` : 'not seen'}; ${r.note}`
        // Logged when the answer changes (the timings alone don't count), so a two-minute wait adds a line or two.
        const key = line.replace(/ in \d+ ms/g, '')
        if (key !== lastLook) log.info(line)
        lastLook = key
        return { pids, dataDir }
      })
      .finally(() => (checking = null))
    return checking
  }
  const runningDesktop = async (): Promise<number[]> => (await runningLook()).pids
  const desktopInfo = async (): Promise<DesktopInfo> => {
    const found = detect(places(), look)
    const added = (await Promise.all(found.candidates.map((c) => realFiles.read(c)))).some(hasEntry)
    return { install: found.install, added, connected: desktop, extension: extensionInstalled(places(), look), waitMs: Number(process.env['SCISTAGE_DESKTOP_WAIT_MS']) || 120_000 }
  }
  ipcMain.handle('mcp:desktop', async () => {
    const info = await desktopInfo()
    log.info(`Claude Desktop check: ${info.install} install, SciStage ${info.added ? 'in' : 'not in'} its settings, ${info.connected ? 'connected' : 'not connected'}`)
    return info
  })
  ipcMain.handle('mcp:desktopConnect', async (_e, anyway: unknown) => {
    const p = places()
    const running = await runningLook()
    const live = liveFolder(p, look, running.dataDir, fakeHome ? null : (process.env['CLAUDE_USER_DATA_DIR'] ?? null))
    const found = detect(p, look, live?.folder ?? null)
    // One block of lines that answers "where did it go?" next time: every candidate and which exist, the live one, the targets.
    for (const c of found.candidates) log.info(`Claude Desktop settings file ${c}: ${existsSync(c) ? 'exists' : existsSync(dirname(c)) ? 'missing (its folder exists)' : 'missing'}`)
    log.info(live ? `Claude Desktop uses ${live.folder}: ${live.how}` : 'Claude Desktop: which folder it uses is not known (not running, no files seen)')
    log.info(`Claude Desktop: ${found.install} install; writing ${found.targets.join(' and ')}`)
    if (found.install === 'none' && anyway !== true) return { ok: false, error: 'none' }
    // The extension is there already: a settings entry as well would give Claude every tool twice.
    if (desktop === 'extension' || extensionInstalled(p, look, live?.folder ?? null)) {
      log.info('Claude Desktop: the SciStage extension is installed, so no settings entry is added')
      return { ok: false, error: 'extension' }
    }
    const run = launch()
    const r = await addToConfigs(found.targets, serverEntry(run.exe, run.bridge), realFiles)
    for (const w of r.written) log.info(`Claude Desktop: added SciStage to ${w} (checked: the entry is there)`)
    if (!r.ok) log.warn(`Claude Desktop: did not change ${r.path}: ${r.error === 'invalid' ? 'it is not valid JSON, so SciStage left it alone' : r.message}`)
    // Claude Desktop seen using a folder whose file wasn't written: say so now rather than after a two-minute wait.
    const liveFile = live ? join(live.folder, 'claude_desktop_config.json') : null
    const missedLive = !!liveFile && !r.written.includes(liveFile)
    if (missedLive) log.warn(`Claude Desktop reads ${liveFile}, which SciStage did not write`)
    return r.ok ? { ok: true, missedLive } : { ok: false, error: r.error }
  })
  async function dropSettingsEntry(): Promise<void> {
    const changed = await removeFromConfigs(detect(places(), look).candidates, realFiles).catch(() => [])
    for (const c of changed) log.info(`Claude Desktop: removed SciStage's settings entry from ${c}, because the extension is installed (two would show every tool twice)`)
  }
  ipcMain.handle('mcp:desktopRemove', async () => {
    const changed = await removeFromConfigs(detect(places(), look).candidates, realFiles)
    for (const c of changed) log.info(`Claude Desktop: removed SciStage from ${c} (the backup stays)`)
    // "Connected" again needs a new connection through a new entry.
    if (desktop === 'settings') {
      desktop = null
      announce()
    }
    return desktopInfo()
  })
  ipcMain.handle('mcp:desktopRunning', () => runningDesktop())
  ipcMain.handle('mcp:showBundle', () => {
    const f = bundleFile()
    if (existsSync(f)) shell.showItemInFolder(f)
    return existsSync(f)
  })
  ipcMain.on('mcp:dragBundle', (e) => {
    const f = bundleFile()
    if (!existsSync(f)) return
    void app
      .getFileIcon(f, { size: 'normal' })
      .catch(() => nativeImage.createFromDataURL(DRAG_ICON))
      .then((icon) => e.sender.startDrag({ file: f, icon: icon.isEmpty() ? nativeImage.createFromDataURL(DRAG_ICON) : icon }))
  })
  ipcMain.handle('mcp:getDesktop', () => shell.openExternal('https://claude.ai/download'))
  ipcMain.handle('mcp:folders', () => o.folders())
  ipcMain.handle('mcp:removeFolder', (_e, folder: unknown) => {
    if (typeof folder === 'string') o.setFolders(o.folders().filter((f) => f !== folder))
    return o.folders()
  })
  ipcMain.handle('mcp:copyCommand', () => {
    clipboard.writeText(claudeCode())
    return true
  })

  return {
    state,
    start: () => {
      if (o.setting()) void open()
    },
    quit: () => {
      if (server) close()
    }
  }
}
