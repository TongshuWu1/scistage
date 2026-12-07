/**
 * Running an imported deck's own scripts in the exported page (spec I 9) at a fixed point of the page's boot
 * (docs/export-load-order.md, src/player/boot.ts). The page writes every running script inert
 * (type="text/x-ss-code", the real type kept in data-ss-type), so nothing runs while the page is parsed; the
 * player runs them once the page is ready for them: CSS prepared, the deck's fonts loaded, kept copies of
 * code-made elements taken out.
 *
 * The scripts still see a load like a browser's:
 * - in the browser's order: first the plain scripts as written, then the deferred ones (external scripts
 *   with defer or async, modules) as written;
 * - each external file after the one before it has run; document.currentScript is the script running
 *   (null in modules, as in a browser);
 * - listeners for DOMContentLoaded and load that they add, and window.onload, are called after the last
 *   script, DOMContentLoaded first;
 * - document.write puts its markup right after the script that called it, as during parsing (a script in
 *   that markup does not run, and that is reported).
 */

/** The window event fired once the deck's code has run (also on a page without code). */
export const CODE_RAN = 'ss:code-ran'

/** How long the loader waits for one external deck script before it reports it and goes on. */
export const SCRIPT_WAIT_MS = 10_000
/** The inert type of a deck script that the player runs. */
export const INERT_CODE = 'text/x-ss-code'

/** Script types that run (everything else, such as application/json, is a data block and stays as written). */
export function runsAsCode(type: string | undefined): boolean {
  const t = (type ?? '').trim().toLowerCase()
  return t === '' || t === 'module' || /^(text|application)\/(x-)?(java|ecma)script$/.test(t)
}

/** The families a stylesheet declares with @font-face, without quotes, each once. */
export function fontFaceFamilies(css: string): string[] {
  const out = new Set<string>()
  for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const f = /font-family\s*:\s*([^;]+)/i.exec(m[1]!)
    const name = f?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2').trim()
    if (name) out.add(name)
  }
  return [...out]
}

/** Wait until these families are loaded, or `limitMs` has passed. True when they all loaded in time. */
export function waitForFonts(doc: Document, families: string[], limitMs = 1500): Promise<boolean> {
  if (families.length === 0) return Promise.resolve(true)
  const fonts = Promise.all(families.map((f) => doc.fonts.load(`16px "${f.replace(/"/g, '\\"')}"`).catch(() => []))).then(() => true)
  return Promise.race([fonts, new Promise<boolean>((r) => setTimeout(() => r(false), limitMs))])
}

export interface CodeRun {
  /** Scripts run, in the order they ran (their data-ss-file, src or id, else "inline N"). */
  ran: string[]
  /** What could not be done as a browser would, for the console. */
  problems: string[]
}

/** Run the page's inert deck scripts as described above. */
export async function runDeckScripts(w: Window & typeof globalThis, report: (problem: string) => void = () => undefined, scriptsDone: () => void = () => undefined): Promise<CodeRun> {
  const doc = w.document
  const out: CodeRun = { ran: [], problems: [] }
  const problem = (p: string): void => {
    out.problems.push(p)
    report(p)
  }

  // ---- held while the scripts run: listeners for the load events (they have passed), and document.write
  type Held = { target: EventTarget; type: string; fn: unknown }
  const held: Held[] = []
  const restore: (() => void)[] = []
  const replace = (target: object, key: string, value: unknown): void => {
    const own = Object.getOwnPropertyDescriptor(target, key)
    Object.defineProperty(target, key, { configurable: true, writable: true, value })
    restore.push(() => {
      if (own) Object.defineProperty(target, key, own)
      else delete (target as Record<string, unknown>)[key]
    })
  }
  const hold = (target: EventTarget, types: string[]): void => {
    const add = target.addEventListener
    replace(target, 'addEventListener', function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
      if (types.includes(type) && fn) {
        held.push({ target: this, type, fn })
        return
      }
      return add.call(this, type, fn, o)
    })
  }
  let onload: unknown = null
  {
    const own = Object.getOwnPropertyDescriptor(w, 'onload')
    Object.defineProperty(w, 'onload', { configurable: true, get: () => onload, set: (v: unknown) => (onload = v) })
    restore.push(() => {
      if (own) Object.defineProperty(w, 'onload', own)
      else delete (w as unknown as Record<string, unknown>)['onload']
    })
  }
  hold(w, ['DOMContentLoaded', 'load'])
  hold(doc, ['DOMContentLoaded'])
  let running: HTMLScriptElement | null = null
  const write = (...parts: string[]): void => {
    const html = parts.join('')
    if (!running?.isConnected) {
      problem('document.write outside a script was left out')
      return
    }
    running.insertAdjacentHTML('afterend', html)
    if (/<script[\s>]/i.test(html)) problem('a script written with document.write does not run')
  }
  replace(doc, 'write', write)
  replace(doc, 'writeln', (...parts: string[]) => write(...parts, '\n'))

  const call = (h: { target: EventTarget; fn: unknown }, type: string): void => {
    try {
      const ev = new Event(type)
      if (typeof h.fn === 'function') (h.fn as (e: Event) => void).call(h.target, ev)
      else if (h.fn && typeof (h.fn as EventListenerObject).handleEvent === 'function') (h.fn as EventListenerObject).handleEvent(ev)
    } catch (err) {
      // As an error in an event listener would be: reported, and the next one still runs.
      w.reportError(err)
    }
  }

  let modules = 0
  let inline = 0
  const run = (inert: HTMLScriptElement): Promise<void> =>
    new Promise((done) => {
      const s = doc.createElement('script')
      for (const a of Array.from(inert.attributes)) if (a.name !== 'type' && a.name !== 'data-ss-type') s.setAttribute(a.name, a.value)
      const type = inert.getAttribute('data-ss-type')
      if (type) s.type = type
      const external = inert.hasAttribute('src')
      const module = (type ?? '').trim().toLowerCase() === 'module'
      out.ran.push(inert.getAttribute('data-ss-file') ?? inert.getAttribute('src') ?? (inert.id || `inline ${++inline}`))
      if (external) {
        s.async = false
        // Opened from disk, a crossorigin script is refused outright (file:// has no CORS); without it the file
        // runs, and its errors read only "Script error.", the browser's own rule for such pages.
        if (w.location.protocol === 'file:') s.removeAttribute('crossorigin')
        // A file that never answers (neither load nor error) would hold the boot for good: after
        // SCRIPT_WAIT_MS the loader reports it and goes on, so the show still starts.
        const timer = setTimeout(() => {
          problem(`${inert.getAttribute('src') ?? ''} did not load within ${SCRIPT_WAIT_MS / 1000} s`)
          done()
        }, SCRIPT_WAIT_MS)
        s.addEventListener('load', () => (clearTimeout(timer), done()))
        s.addEventListener('error', () => {
          clearTimeout(timer)
          problem(`${inert.getAttribute('src') ?? ''} could not be loaded`)
          done()
        })
      } else {
        s.text = inert.text
        if (module) {
          // An inline module fires no load event: it tells the loader itself when it has run (an error in
          // it never gets there, so the loader goes on after a while, as the browser goes on past it).
          const name = `ss:module-ran-${++modules}`
          s.text += `\n;window.dispatchEvent(new Event(${JSON.stringify(name)}))\n`
          const timer = setTimeout(() => done(), 3000)
          w.addEventListener(name, () => (clearTimeout(timer), done()), { once: true })
        }
      }
      running = s
      inert.replaceWith(s)
      // An inline classic script has run by now.
      if (!external && !module) done()
    })

  try {
    const all = Array.from(doc.querySelectorAll<HTMLScriptElement>(`script[type="${INERT_CODE}"]`))
    const deferred = (s: HTMLScriptElement): boolean =>
      (s.getAttribute('data-ss-type') ?? '').trim().toLowerCase() === 'module' || (s.hasAttribute('src') && (s.hasAttribute('defer') || s.hasAttribute('async')))
    for (const s of all.filter((x) => !deferred(x))) await run(s)
    for (const s of all.filter(deferred)) await run(s)
  } finally {
    running = null
    for (const r of restore.reverse()) r()
  }
  scriptsDone()
  for (const h of held) if (h.type === 'DOMContentLoaded') call(h, 'DOMContentLoaded')
  for (const h of held) if (h.type === 'load') call(h, 'load')
  if (onload) {
    call({ target: w, fn: onload }, 'load')
    // What the code set stays readable, as on a page that loaded with it (load has passed: it fires no more).
    w.onload = onload as typeof w.onload
  }
  return out
}
