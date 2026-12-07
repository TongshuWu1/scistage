/**
 * Deck code waits for the deck's fonts (exported page, spec I 9; design 16:50 UTC, Dec 7). A deck that draws
 * text on a canvas once at load (RL's demos) draws it in whatever font is ready then. When the deck has
 * @font-face families of its own, its running scripts are written inert (type="text/x-ss-code", the real type
 * kept in data-ss-type), and this loader, the last script on the page, runs them once those families are loaded
 * or 1.5 s have passed. Without deck fonts the page has no loader and the scripts run as written.
 *
 * The scripts still see a normal load: they run in the order written, each external file after the one before
 * has run; listeners for DOMContentLoaded and load that they add (and window.onload) are held and called after
 * the last script, DOMContentLoaded first. Then window gets `ss:code-ran`.
 *
 * Like the deck runtime, one function with nothing from outside it, written into the page as text.
 */

/** The window event fired once the deck's code has run (also when the loader had nothing to run). */
export const CODE_RAN = 'ss:code-ran'
/** The inert type of a deck script that waits for the loader. */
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

export function codeLoader(w: Window & typeof globalThis, families: string[], limitMs = 1500): Promise<void> {
  const doc = w.document
  const fontsReady = Promise.all(families.map((f) => doc.fonts.load(`16px "${f.replace(/"/g, '\\"')}"`).catch(() => [])))
  const later = new Promise((r) => setTimeout(r, limitMs))

  // Listeners for the load events, held while the deck's scripts run (they have passed already).
  type Held = { target: EventTarget; type: string; fn: EventListenerOrEventListenerObject }
  const held: Held[] = []
  const restore: (() => void)[] = []
  const hold = (target: EventTarget, types: string[]): void => {
    const own = Object.getOwnPropertyDescriptor(target, 'addEventListener')
    const add = target.addEventListener
    Object.defineProperty(target, 'addEventListener', {
      configurable: true,
      writable: true,
      value: function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
        if (types.includes(type) && fn) {
          held.push({ target: this, type, fn })
          return
        }
        return add.call(this, type, fn, o)
      }
    })
    restore.push(() => {
      if (own) Object.defineProperty(target, 'addEventListener', own)
      else delete (target as unknown as Record<string, unknown>)['addEventListener']
    })
  }
  let onload: unknown = null
  const holdOnload = (): void => {
    const own = Object.getOwnPropertyDescriptor(w, 'onload')
    Object.defineProperty(w, 'onload', { configurable: true, get: () => onload, set: (v: unknown) => (onload = v) })
    restore.push(() => {
      if (own) Object.defineProperty(w, 'onload', own)
      else delete (w as unknown as Record<string, unknown>)['onload']
    })
  }
  const call = (h: { target: EventTarget; fn: unknown }, type: string): void => {
    try {
      const ev = new Event(type)
      if (typeof h.fn === 'function') (h.fn as (e: Event) => void).call(h.target, ev)
      else if (h.fn && typeof (h.fn as EventListenerObject).handleEvent === 'function') (h.fn as EventListenerObject).handleEvent(ev)
    } catch (err) {
      // As an error in an event listener would be: reported, and the next one still runs.
      if (typeof w.reportError === 'function') w.reportError(err)
      else setTimeout(() => {
        throw err
      })
    }
  }

  let modules = 0
  const run = (inert: HTMLScriptElement): Promise<void> =>
    new Promise((done) => {
      const s = doc.createElement('script')
      for (const a of Array.from(inert.attributes)) if (a.name !== 'type' && a.name !== 'data-ss-type') s.setAttribute(a.name, a.value)
      const type = inert.getAttribute('data-ss-type')
      if (type) s.type = type
      const external = inert.hasAttribute('src')
      const module = (type ?? '').trim().toLowerCase() === 'module'
      if (external) {
        s.async = false
        s.addEventListener('load', () => done())
        s.addEventListener('error', () => done())
      }
      if (!external) s.text = inert.text
      if (!external && module) {
        // An inline module fires no load event: it tells the loader itself when it has run (an error in it
        // never gets there, so the loader goes on after a while, as the browser would go on past it).
        const name = `ss:module-ran-${++modules}`
        s.text += `\n;window.dispatchEvent(new Event(${JSON.stringify(name)}))\n`
        const timer = setTimeout(() => done(), 3000)
        w.addEventListener(name, () => (clearTimeout(timer), done()), { once: true })
      }
      inert.replaceWith(s)
      // An inline classic script has run by now.
      if (!external && !module) done()
    })

  return Promise.race([fontsReady, later]).then(async () => {
    hold(w, ['DOMContentLoaded', 'load'])
    hold(doc, ['DOMContentLoaded'])
    holdOnload()
    try {
      for (const inert of Array.from(doc.querySelectorAll<HTMLScriptElement>('script[type="text/x-ss-code"]'))) await run(inert)
    } finally {
      for (const r of restore.reverse()) r()
    }
    // What the code set stays readable, as on a page that loaded with it (load has passed, so it fires no more).
    if (onload) w.onload = onload as typeof w.onload
    for (const h of held) if (h.type === 'DOMContentLoaded') call(h, 'DOMContentLoaded')
    for (const h of held) if (h.type === 'load') call(h, 'load')
    if (onload) call({ target: w, fn: onload }, 'load')
    w.dispatchEvent(new Event('ss:code-ran'))
  })
}

/** The loader as the text of the page's last script. */
export function codeLoaderScript(families: string[], limitMs = 1500): string {
  return `;(${codeLoader.toString()})(window, ${JSON.stringify(families).replace(/</g, '\\u003c')}, ${limitMs});`
}
