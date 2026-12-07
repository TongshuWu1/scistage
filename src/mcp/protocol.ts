/**
 * How the SciStage MCP bridge and the running app talk over the local pipe.
 *
 * One JSON message per line. The bridge's first line is `{ "hello": 1, "token": "…" }`; the app answers
 * `{ "ok": true }` or `{ "ok": false, "error": "…" }` and closes. After that each request is
 * `{ "id", "tool", "args" }` and each answer `{ "id", "content", "isError"? }`, where `content` is already
 * MCP tool-result content (text and image blocks), so the bridge passes it on unchanged.
 *
 * Shared by the bridge (src/mcp/bridge.ts) and the app (src/main/mcp.ts). Plain TypeScript, no Electron.
 */

/**
 * Raised ONLY when the relay itself changes in a way an older bridge cannot follow: the line framing, the
 * greeting and its answer, or the shape of a request `{ id, tool, args }` or an answer `{ id, content, isError? }`.
 * NOT for a new or changed tool, a new guide, or new commands: the app sends the tool list and instructions
 * itself (TOOLS_QUERY), and a bridge relays any tool name. A bump makes every installed bridge refuse to work
 * until the user installs the extension again, so it should almost never happen.
 */
export const PROTOCOL_VERSION = 1

/** A line longer than this is refused: no tool call needs more, and it keeps a stuck client from filling memory. */
export const MAX_LINE_BYTES = 8 * 1024 * 1024

/** What `connection.json` in the app's data folder says, while AI access is on and SciStage runs. */
export interface ConnectionInfo {
  /** The named pipe (Windows) or Unix socket (elsewhere) to connect to. */
  pipe: string
  /** A new random secret at every start of the app. */
  token: string
  /** The app's process, so a bridge can tell a stale file from a running app. */
  pid: number
  protocol: number
}

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface ToolRequest {
  id: number
  tool: string
  args: Record<string, unknown>
}

export interface ToolAnswer {
  id: number
  content: Content[]
  isError?: boolean
}

export interface Hello {
  hello: number
  token: string
}

/** Check the bridge's first line. Returns the token it carries, or null when the line is not a greeting. */
export function parseHello(line: string): string | null {
  try {
    const v: unknown = JSON.parse(line)
    if (typeof v !== 'object' || v === null) return null
    const h = v as Record<string, unknown>
    return typeof h['hello'] === 'number' && typeof h['token'] === 'string' && h['token'].length > 0 && h['token'].length <= 256 ? h['token'] : null
  } catch {
    return null
  }
}

/** What a bridge says about itself in its greeting (spec M3). Older bridges say nothing; every field is optional. */
export interface HelloMeta {
  /** The bridge's own name and version, e.g. "scistage-mcp 0.24.0". */
  client?: string
  /** The AI app that started the bridge, from MCP's initialize (Claude Desktop says "claude-ai"). */
  mcpClient?: string
  /** How the bridge was set up: "claude-desktop-config" when SciStage added it to Claude Desktop's settings. */
  route?: string
  /**
   * The bridge relays the app's own tool list and instructions (TOOLS_QUERY) instead of a list of its own.
   * Bridges built before this say nothing; an extension copy of one never learns new tools (BRIDGE_RELAY).
   */
  relay?: number
}

/** The `relay` a bridge that takes its tools from the app sends. */
export const BRIDGE_RELAY = 1

/** The version in a bridge's `client` ("scistage-mcp 0.23.22"), or null. */
export const bridgeVersion = (client: string | undefined): string | null => /^scistage-mcp (\d+\.\d+\.\d+\S*)$/.exec(client ?? '')?.[1] ?? null

export function parseHelloMeta(line: string): HelloMeta {
  try {
    const h = JSON.parse(line) as Record<string, unknown>
    const str = (k: string): string | undefined => (typeof h[k] === 'string' && (h[k] as string).length <= 200 ? (h[k] as string) : undefined)
    return { client: str('client'), mcpClient: str('mcpClient'), route: str('route'), ...(typeof h['relay'] === 'number' ? { relay: h['relay'] } : {}) }
  } catch {
    return {}
  }
}

/** Check a request line. Returns the request, or a message saying what is wrong with it. */
export function parseRequest(line: string): ToolRequest | { error: string; id: number | null } {
  let v: unknown
  try {
    v = JSON.parse(line)
  } catch {
    return { error: 'The request is not valid JSON.', id: null }
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { error: 'The request must be a JSON object.', id: null }
  const r = v as Record<string, unknown>
  const id = typeof r['id'] === 'number' && Number.isInteger(r['id']) ? r['id'] : null
  if (id === null) return { error: 'The request has no whole-number "id".', id: null }
  if (typeof r['tool'] !== 'string' || r['tool'] === '') return { error: 'The request names no "tool".', id }
  const args = r['args'] ?? {}
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { error: '"args" must be a JSON object.', id }
  return { id, tool: r['tool'], args: args as Record<string, unknown> }
}

/**
 * Splits a stream of bytes into lines. `push` returns the complete lines so far; a line longer than
 * MAX_LINE_BYTES makes it throw, and the connection should then be closed.
 */
export class LineReader {
  private buf = ''
  push(chunk: string): string[] {
    this.buf += chunk
    const lines = this.buf.split('\n')
    this.buf = lines.pop() ?? ''
    if (this.buf.length > MAX_LINE_BYTES) throw new Error('line too long')
    return lines.map((l) => l.replace(/\r$/, '')).filter((l) => l !== '')
  }
}

/** Compare in time that does not depend on where the strings differ, so the token cannot be guessed piece by piece. */
export function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Is this first line a greeting with the right token? */
export const helloAccepted = (line: string, token: string): boolean => {
  const given = parseHello(line)
  return given !== null && sameToken(given, token)
}

// ---- what the app's window is told about the connection ----

export interface McpState {
  /** The user's setting: AI apps may connect. */
  enabled: boolean
  /** The pipe is open. */
  listening: boolean
  /** Connected AI apps that gave the right token. */
  clients: number
  /** Stop was pressed: closed until the user reconnects, even though the setting is on. */
  stopped: boolean
  error: string | null
  /**
   * Claude Desktop has connected since SciStage started (spec M3): through SciStage's entry in its settings, or
   * through the extension. Settings wins when both have.
   */
  desktop: 'settings' | 'extension' | null
  /** "Keep SciStage in the tray when I close the window" (spec M4). */
  keepInTray: boolean
  /** The connected AI apps, one entry per connection (spec M4: the tray's status line). */
  apps: ('desktop' | 'code' | 'other')[]
  /**
   * The Claude Desktop extension that connected is from before the bridge took its tools from the app, so it
   * keeps an old tool list until it is installed again (drag the .mcpb in once more).
   */
  desktopOld: boolean
}

export interface McpInfo extends McpState {
  /** The line to paste into a terminal for Claude Code. */
  claudeCode: string
  /** The Claude Desktop extension file exists (it is built with the app). */
  bundle: boolean
}

/** The Claude Desktop card in Help > Connect an AI app (spec M3). */
export interface DesktopInfo {
  /** Which Claude Desktop is installed: the Microsoft Store build, the classic one, both, or none found. */
  install: 'msix' | 'classic' | 'both' | 'none'
  /** SciStage's entry is in one of Claude Desktop's settings files. */
  added: boolean
  /** Claude Desktop has connected since SciStage started, and how. */
  connected: McpState['desktop']
  /** The SciStage extension is installed in Claude Desktop (then SciStage never adds a settings entry too). */
  extension: boolean
  /** How long to wait for Claude Desktop, once it is open again, before offering the extension instead. */
  waitMs: number
}
