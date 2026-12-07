/**
 * scistage-mcp: the bridge between an AI app (Claude Desktop, Claude Code) and a running SciStage.
 *
 * The AI app starts this as a subprocess and speaks MCP over stdin/stdout. The bridge holds no deck
 * logic: it relays. The tool list and the instructions come from the running app (TOOLS_QUERY), each call
 * goes over SciStage's local pipe whatever its name, and the answer comes back unchanged. Claude Desktop runs
 * its own copy of this file (from the extension) that a SciStage update does not replace, so nothing that
 * changes with the app may live here: the copy of the tool list in this file is used only while the app
 * can't be reached.
 * Built into one file, resources/mcp/scistage-mcp.js, with no other dependencies (spec M1, section 1).
 *
 * Where SciStage is: `--dir <folder>` or SCISTAGE_MCP_DIR name the folder with connection.json;
 * otherwise the app's usual data folder is used.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, InitializeRequestSchema, ListToolsRequestSchema, type CallToolResult, type InitializeRequest, type InitializeResult } from '@modelcontextprotocol/sdk/types.js'
import { readFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BRIDGE_RELAY, LineReader, PROTOCOL_VERSION, type ConnectionInfo, type ToolAnswer } from './protocol'
import { parseToolsAnswer, type ToolsAnswer } from './tools'
import { toolsFor, TOOLS_CHANGED, TOOLS_QUERY } from './imported'

declare const __BRIDGE_VERSION__: string
const VERSION = typeof __BRIDGE_VERSION__ === 'string' ? __BRIDGE_VERSION__ : '0.0.0'

/** A tool call that takes longer than this is given up (a screenshot of a heavy slide takes a few seconds). */
const CALL_TIMEOUT_MS = 90_000

function dataDirs(): string[] {
  const i = process.argv.indexOf('--dir')
  if (i >= 0 && process.argv[i + 1]) return [process.argv[i + 1]!]
  if (process.env['SCISTAGE_MCP_DIR']) return [process.env['SCISTAGE_MCP_DIR']]
  // Electron's userData folder is named after the app: "scistage" from package.json. "SciStage" is checked too,
  // in case a build names it after the product (on Windows and macOS both are the same folder anyway).
  const base =
    process.platform === 'win32'
      ? (process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming'))
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : (process.env['XDG_CONFIG_HOME'] ?? join(homedir(), '.config'))
  return ['scistage', 'SciStage'].map((n) => join(base, n, 'mcp'))
}

const NOT_RUNNING = 'SciStage is not reachable. Ask the user to open SciStage and turn on "Allow AI apps on this PC to edit my presentations" (Help > Connect an AI app…).'

function readConnection(): ConnectionInfo | null {
  for (const dir of dataDirs()) {
    try {
      const info = JSON.parse(readFileSync(join(dir, 'connection.json'), 'utf8')) as ConnectionInfo
      if (typeof info.pipe === 'string' && typeof info.token === 'string') return info
    } catch {
      // Not there: try the next place.
    }
  }
  return null
}

class Link {
  /** Sent with the greeting, so SciStage knows which AI app started this bridge and how (spec M3). */
  meta: { mcpClient?: string; route?: string; relay: number } = { route: process.env['SCISTAGE_MCP_ROUTE'] || undefined, relay: BRIDGE_RELAY }
  private socket: Socket | null = null
  private next = 1
  private waiting = new Map<number, (a: ToolAnswer) => void>()
  /** SciStage says the tool list changed (another kind of deck was opened), or SciStage was reached again. */
  onToolsChanged: () => void = () => undefined

  /**
   * Connect now, without a tool call, so SciStage can show "Connected" as soon as the AI app has started this bridge
   * (spec M3). If SciStage isn't there, nothing is said: it is tried again later, and a tool call explains.
   */
  stayConnected(): void {
    const tryOpen = (): void => void this.open().catch(() => undefined)
    tryOpen()
    setInterval(() => {
      if (!this.socket || this.socket.destroyed) tryOpen()
    }, 10_000).unref()
  }

  private opening: Promise<Socket> | null = null

  private open(): Promise<Socket> {
    if (this.socket && !this.socket.destroyed) return Promise.resolve(this.socket)
    // A tool call and the background retry must not open two connections.
    this.opening ??= this.connect().finally(() => (this.opening = null))
    return this.opening
  }

  private async connect(): Promise<Socket> {
    const info = readConnection()
    if (!info) throw new Error(NOT_RUNNING)
    if (info.protocol !== PROTOCOL_VERSION) throw new Error(`This SciStage connector and the SciStage app are different versions (protocol ${PROTOCOL_VERSION} and ${info.protocol}). Ask the user to reinstall the connector from Help > Connect an AI app….`)
    const socket = await new Promise<Socket>((resolve, reject) => {
      const s = connect(info.pipe)
      s.setEncoding('utf8')
      const reader = new LineReader()
      let greeted = false
      const fail = (message: string): void => {
        s.destroy()
        reject(new Error(message))
      }
      s.once('error', () => fail(NOT_RUNNING))
      s.on('data', (chunk: string) => {
        let lines: string[]
        try {
          lines = reader.push(chunk)
        } catch {
          return void s.destroy()
        }
        for (const line of lines) {
          let msg: Record<string, unknown>
          try {
            msg = JSON.parse(line) as Record<string, unknown>
          } catch {
            continue
          }
          if (!greeted) {
            if (msg['ok'] === true) {
              greeted = true
              s.removeAllListeners('error')
              s.on('error', () => undefined)
              resolve(s)
            } else fail(typeof msg['error'] === 'string' ? `SciStage refused the connection: ${msg['error']}` : NOT_RUNNING)
            continue
          }
          if (msg['event'] === TOOLS_CHANGED) {
            this.onToolsChanged()
            continue
          }
          const a = msg as unknown as ToolAnswer
          this.waiting.get(a.id)?.(a)
        }
      })
      s.on('close', () => {
        if (!greeted) reject(new Error('SciStage closed the connection. AI access may have been stopped in SciStage.'))
        if (this.socket === s) this.socket = null
        // Calls still waiting will not be answered.
        for (const [id, done] of this.waiting) done({ id, isError: true, content: [{ type: 'text', text: 'SciStage closed the connection before answering (the user may have pressed Stop, or closed SciStage).' }] })
        this.waiting.clear()
      })
      s.write(JSON.stringify({ hello: PROTOCOL_VERSION, token: info.token, client: `scistage-mcp ${VERSION}`, ...this.meta }) + '\n')
    })
    this.socket = socket
    // SciStage was reached (again): the AI app may hold the list from while it wasn't, so it is told to ask again.
    this.onToolsChanged()
    return socket
  }

  /** Is SciStage there right now? Tries once, without waiting long. */
  async reachable(ms: number): Promise<boolean> {
    if (this.socket && !this.socket.destroyed) return true
    if (!readConnection()) return false
    return Promise.race([this.open().then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), ms).unref())])
  }

  async call(tool: string, args: Record<string, unknown>): Promise<ToolAnswer> {
    const socket = await this.open()
    const id = this.next++
    return new Promise<ToolAnswer>((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        resolve({ id, isError: true, content: [{ type: 'text', text: 'SciStage did not answer in time.' }] })
      }, CALL_TIMEOUT_MS)
      this.waiting.set(id, (a) => {
        clearTimeout(timer)
        this.waiting.delete(id)
        resolve(a)
      })
      socket.write(JSON.stringify({ id, tool, args }) + '\n')
    })
  }
}

/** The list from SciStage when it was last reached; until then, the copy built into this file. */
let lastKnown: ToolsAnswer | null = null
/** Without SciStage: the copy built into this bridge, as for a deck made in SciStage (also when an older app can't answer). */
const builtIn = (): ToolsAnswer => toolsFor(false)

/** The tools and instructions to offer now: asked of SciStage; the last list it gave, or the built-in copy, when it can't answer. */
async function appTools(link: Link, ms = 2000): Promise<ToolsAnswer> {
  try {
    if (!(await link.reachable(ms))) return lastKnown ?? builtIn()
    const a = await Promise.race([link.call(TOOLS_QUERY, {}), new Promise<null>((r) => setTimeout(() => r(null), ms).unref())])
    const first = a && !a.isError ? a.content[0] : undefined
    const got = first && first.type === 'text' ? parseToolsAnswer(first.text) : null
    if (got) lastKnown = got
    return got ?? lastKnown ?? builtIn()
  } catch {
    return lastKnown ?? builtIn()
  }
}

async function main(): Promise<void> {
  const link = new Link()
  const server = new Server({ name: 'scistage', title: 'SciStage', version: VERSION }, { capabilities: { tools: { listChanged: true } }, instructions: builtIn().instructions })
  // The instructions come from SciStage too. They are sent once, in the answer to initialize, so SciStage is
  // asked first (briefly: when it isn't running, the built-in text goes). The SDK's own answer is kept.
  // _oninitialize is PRIVATE to the MCP SDK, which is why package.json pins @modelcontextprotocol/sdk to an exact
  // version (no ^): an SDK update must be a deliberate change, gated by e2e/mcpthin (it checks the instructions).
  const sdkInitialize = (server as unknown as { _oninitialize(r: InitializeRequest): Promise<InitializeResult> })._oninitialize.bind(server)
  server.setRequestHandler(InitializeRequestSchema, async (req) => {
    link.meta.mcpClient = req.params.clientInfo?.name
    const answer = await sdkInitialize(req)
    const { instructions } = await appTools(link, 1500)
    return { ...answer, instructions }
  })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await appTools(link)).tools }))
  // Not before the AI app has said it is ready (initialized): SciStage may be reached while initialize is answered.
  let ready = false
  link.onToolsChanged = () => void (ready ? server.sendToolListChanged().catch(() => undefined) : undefined)
  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    // Any name goes to SciStage, which knows its own tools (and says so when there is no such tool).
    try {
      const a = await link.call(req.params.name, (req.params.arguments ?? {}) as Record<string, unknown>)
      return { content: a.content, ...(a.isError ? { isError: true } : {}) }
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: (e as Error).message }] }
    }
  })
  server.oninitialized = () => {
    ready = true
    link.stayConnected()
  }
  await server.connect(new StdioServerTransport())
}

main().catch((e) => {
  console.error('scistage-mcp:', e)
  process.exit(1)
})
