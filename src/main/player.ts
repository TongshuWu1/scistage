import { protocol } from 'electron'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { deckRuntimeScript } from '../core/deckRuntime'
import { extensionOf } from '../core/assets'
import { serveAsset } from './assets'
import { playerFontFile } from './exportHtml'
import { dirname } from 'node:path'

/**
 * The slide show's frame for decks with code (spec I 7.4).
 *
 * A deck's own code runs only here: in an iframe with sandbox="allow-scripts" (opaque origin, no preload,
 * no access to the app page), loaded from player://show/<token>/ so that it has a CSP of its own. A srcdoc
 * frame would inherit the app page's CSP (script-src 'self') and the deck's inline code would not run.
 *
 * player://show/<token>/              the document, with the deck runtime injected first in <head>
 * player://show/<token>/assets/<name> a file of the current project (pictures, fonts, video)
 * player://show/<token>/assets/code/<name>  a script file the import kept (deck.code[].file)
 * player://show/<token>/fonts/<name>  SciStage's own fonts (woff2)
 *
 * The CSP lets the deck run its inline scripts and its own script files (eval too: libraries use it, as
 * in any browser), and load pictures, fonts, media and fetch from its own files only. No other network.
 */

/** Documents being shown, by token. A window registers one per show and drops it when the show ends. */
const docs = new Map<string, string>()

const sources = (token: string): string => `player://show/${token}/`

export function playerCsp(token: string): string {
  const self = sources(token)
  return [
    "default-src 'none'",
    `script-src ${self} 'unsafe-inline' 'unsafe-eval'`,
    `style-src ${self} 'unsafe-inline'`,
    `img-src ${self} data: blob:`,
    `font-src ${self} data:`,
    `media-src ${self} data: blob:`,
    `connect-src ${self}`,
    "frame-src 'none'",
    "worker-src blob:",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}

/** The document with the runtime as the very first script, so it is in place before any deck code. */
export function withRuntime(html: string, stubs: string[]): string {
  // SciStage's own page (main/exportHtml.ts showPage) carries the runtime already, before the deck's code: one per page.
  if (/<script id="ss-runtime">/.test(html)) return html
  const tag = `<script>${deckRuntimeScript(stubs)}</script>`
  const head = /<head(\s[^>]*)?>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length)
  const htmlTag = /<html(\s[^>]*)?>/i.exec(html)
  if (htmlTag) return html.slice(0, htmlTag.index + htmlTag[0].length) + `<head>${tag}</head>` + html.slice(htmlTag.index + htmlTag[0].length)
  return tag + html
}

/** Register a document for a show; returns the URL the frame loads. */
export function openPlayerDocument(html: string, stubs: string[]): string {
  const token = randomUUID()
  docs.set(token, withRuntime(html, stubs))
  return sources(token)
}

export function closePlayerDocument(url: string): void {
  const m = /^player:\/\/show\/([0-9a-f-]+)\//.exec(url)
  if (m) docs.delete(m[1]!)
}

/** Until the exported page (spec I6 step 3) can be built, tests show a fixture document: SCISTAGE_PLAYER_FIXTURE=<file>. */
export async function fixtureDocument(): Promise<string | null> {
  const path = process.env['SCISTAGE_PLAYER_FIXTURE']
  if (!path) return null
  return fs.readFile(path, 'utf8').catch(() => null)
}

const SCRIPT_TYPES: Record<string, string> = { js: 'text/javascript', mjs: 'text/javascript' }

export function handlePlayerProtocol(): void {
  protocol.handle('player', async (request) => {
    const url = new URL(request.url)
    const m = /^\/([0-9a-f-]+)\/(.*)$/.exec(url.pathname)
    const html = m && url.host === 'show' ? docs.get(m[1]!) : undefined
    if (!m || html === undefined) return new Response('Not found', { status: 404 })
    const rest = m[2]!
    if (rest === '' || rest === 'index.html') {
      return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': playerCsp(m[1]!), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
      })
    }
    let path: string
    try {
      path = decodeURIComponent(rest)
    } catch {
      return new Response('Not found', { status: 404 })
    }
    // SciStage's own fonts, which the page's @font-face rules ask for (main/exportHtml.ts showPage).
    const font = /^fonts\/([A-Za-z0-9_-][A-Za-z0-9._-]*\.woff2)$/.exec(path)
    if (font) {
      const res = await serveAsset(font[1]!, request, dirname(playerFontFile(font[1]!)))
      res.headers.set('Access-Control-Allow-Origin', '*')
      return res
    }
    const file = /^assets\/((?:code\/)?[A-Za-z0-9._-]+)$/.exec(path)
    if (!file || file[1]!.split('/').some((p) => p.startsWith('.'))) return new Response('Not found', { status: 404 })
    const res = await serveAsset(file[1]!, request)
    const type = SCRIPT_TYPES[extensionOf(file[1]!)]
    if (type && res.ok) res.headers.set('Content-Type', type)
    // The frame's origin is opaque ("null"), so fonts and fetch are cross-origin requests: allow them.
    res.headers.set('Access-Control-Allow-Origin', '*')
    return res
  })
}
