/**
 * The deck-code runtime (spec I 7.2): what runs before an imported deck's own scripts, in the slide show's
 * sandboxed frame and (spec I6) in the exported HTML file. One function, with no imports and nothing from
 * outside it, so it can be sent as text (`deckRuntimeScript`) and the exported player can include it unchanged.
 *
 * What it does:
 * - SciStage owns navigation. Key, wheel, touch and click listeners that deck code adds to window, document
 *   or body (and their on… properties) are kept but never called. Listeners on elements inside slides work,
 *   so a demo's buttons and sliders work. Mouse and pointer moves and up/down stay too: sliders drag with them.
 * - Frame stubs (spike finding 6): a hidden placeholder for an id the import removed from the frame
 *   (#prev, #progress…: deck.codeStubs), made when the deck's code looks it up (getElementById, or
 *   querySelector('#id')) and the page has none, so the
 *   code runs without errors. Nothing is invented for other ids, so `if (getElementById('x'))` stays honest;
 *   a missing id the code asks for is reported once.
 * - Keys, wheel turns and clicker presses inside the frame are passed to the app, which owns navigation:
 *   a focused frame would otherwise keep them. Typing in a field of a demo stays in the field. A click that
 *   no demo control took is passed on too, so a click moves the show forward as on any other slide.
 * - Lifecycle: the slide root being left gets `ss:leave`, the one being shown `ss:enter` (both bubble), and
 *   `window.scistage` offers { slide, step, onEnter(fn), onLeave(fn) }.
 * - Errors in deck code are caught and passed on (to the presenter view), never shown as dialogs.
 *
 * The page it runs in has one frame chain with every slide root inside it, each root marked
 * `data-ss-root`. Only the current one shows: the others carry `data-ss-off`. Steps within a slide are the
 * player's (spec I 7.4): the runtime only keeps `scistage.step` and fires `ss:goto` on window for it.
 * Spec: design/spec-i-html-decks.md sections 7.2 to 7.4.
 */

/** What the runtime tells its host. */
export type RuntimeMessage =
  | { type: 'ss:ready'; slides: number }
  /**
   * Something went wrong in the deck's code. kind 'missing': it looked for an element id (message) the page
   * does not have. kind 'error': message is the error text, where its file:line or what ran it. slide: 0-based, -1 before the first.
   */
  | { type: 'ss:error'; kind: 'error' | 'missing'; message: string; where: string; slide: number }
  | { type: 'ss:shown'; slide: number; step: number }
  | { type: 'ss:key'; key: string; code: string; shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }
  | { type: 'ss:wheel'; deltaY: number }
  /** A click (or right click) on the slide that no demo control took: the app goes forward (or back), as on any slide. */
  | { type: 'ss:click'; button: 'left' | 'right' }
  /** The pointer moved (at most every 100 ms): the app shows its controls, as over any slide. */
  | { type: 'ss:move'; screenX: number; screenY: number }

/** A problem in the deck's code, as the presenter view lists it. */
export type CodeProblem = Omit<Extract<RuntimeMessage, { type: 'ss:error' }>, 'type'>

/** Check a problem that arrived from a window. */
export function parseCodeProblem(raw: unknown): CodeProblem | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if ((r['kind'] !== 'error' && r['kind'] !== 'missing') || typeof r['message'] !== 'string' || typeof r['where'] !== 'string' || typeof r['slide'] !== 'number' || !Number.isFinite(r['slide'])) return null
  return { kind: r['kind'], message: r['message'].slice(0, 300), where: r['where'].slice(0, 120), slide: Math.trunc(r['slide']) }
}

/** What the host tells the runtime. */
export type HostMessage = { type: 'ss:goto'; slide: number; step: number }

/** What the runtime gives back to a host on the same page (the exported player). */
export interface DeckRuntime {
  goto(slide: number, step: number): void
  /** Listeners on window, document or body that SciStage keeps from being called, by event type. Used by tests. */
  blocked(): Record<string, number>
}

export interface RuntimeOptions {
  /** Where messages for the host go. In the app's frame this posts to the parent window. */
  post: (m: RuntimeMessage) => void
  /** Listen for goto messages from the parent window, and pass keys and wheel turns to it (the app's frame). The exported player does not. */
  listen: boolean
  /** Ids that get hidden placeholders: the elements the import removed from the frame (deck.codeStubs). */
  stubs?: string[]
}

export function deckRuntime(w: Window & typeof globalThis, opts: RuntimeOptions): DeckRuntime {
  const doc = w.document
  const BLOCKED = ['keydown', 'keyup', 'keypress', 'wheel', 'mousewheel', 'DOMMouseScroll', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'click', 'dblclick', 'contextmenu']
  const counts: Record<string, number> = {}
  // The window's addEventListener from its prototype chain, which the shim never wraps (it wraps the object itself).
  let proto: object | null = Object.getPrototypeOf(w) as object | null
  while (proto && !Object.prototype.hasOwnProperty.call(proto, 'addEventListener')) proto = Object.getPrototypeOf(proto) as object | null
  const add = (proto as EventTarget | null)?.addEventListener ?? w.addEventListener
  const on = (type: string, fn: (e: Event) => void, capture = false): void => add.call(w, type, fn as EventListener, capture)

  // ---- errors: before anything else, so even the shim's own failures are reported
  // The slide showing when it happened (api.slide once the lifecycle below exists).
  let current = -1
  const report = (message: string, where: string, kind: 'error' | 'missing' = 'error'): void => opts.post({ type: 'ss:error', kind, message, where, slide: current })
  on('error', (e) => {
    const ev = e as ErrorEvent
    report(ev.message || String(ev.error ?? 'Error'), ev.filename ? `${ev.filename.split('/').pop() ?? ''}:${ev.lineno}` : '')
  })
  on('unhandledrejection', (e) => {
    const r = (e as PromiseRejectionEvent).reason as { message?: string } | undefined
    report(r?.message ?? String(r), 'promise')
  })

  // ---- navigation belongs to SciStage
  const guard = (target: EventTarget): void => {
    const add = target.addEventListener
    Object.defineProperty(target, 'addEventListener', {
      configurable: true,
      value: function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
        if (BLOCKED.includes(type)) {
          counts[type] = (counts[type] ?? 0) + 1
          return
        }
        return add.call(this, type, fn, o)
      }
    })
    for (const type of BLOCKED) {
      // Reads give null, so nothing (an engine included) can call a handler set this way.
      Object.defineProperty(target, 'on' + type.toLowerCase(), {
        configurable: true,
        get: () => null,
        set: (v: unknown) => {
          if (v) counts[type] = (counts[type] ?? 0) + 1
        }
      })
    }
  }
  guard(w)
  guard(doc)
  // The runtime runs in <head>, before <body> exists: guard every body through its prototype.
  const BodyProto = (w as unknown as { HTMLBodyElement?: { prototype: EventTarget } }).HTMLBodyElement?.prototype
  if (BodyProto) guard(BodyProto)
  if (doc.body) guard(doc.body)

  // Elements that deck code gave a click or press listener: a click on them is the demo's, not "next slide".
  const pressable = new WeakSet<EventTarget>()
  const PRESS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu']
  const ElProto = (w as unknown as { Element?: { prototype: EventTarget } }).Element?.prototype
  if (ElProto) {
    const elAdd = ElProto.addEventListener
    Object.defineProperty(ElProto, 'addEventListener', {
      configurable: true,
      writable: true,
      value: function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
        if (PRESS.includes(type) && this !== doc.body) pressable.add(this)
        return elAdd.call(this, type, fn, o)
      }
    })
  }

  // ---- frame stubs: only the ids the import removed from the frame, and only when a lookup finds nothing.
  // Lazy, because the list also holds ids the deck's own scripts create (a progress bar added at load): a
  // placeholder made up front would shadow the real element.
  const stubIds = new Set((opts.stubs ?? []).filter((id) => typeof id === 'string' && id !== ''))
  let holder: HTMLElement | null = null
  const stub = (id: string): HTMLElement => {
    if (!holder) {
      holder = doc.createElement('ss-stubs')
      holder.setAttribute('hidden', '')
      holder.style.display = 'none'
    }
    // Back in the page if code replaced what held it, so each id gets one placeholder that lookups find again.
    if (!holder.isConnected) (doc.body ?? doc.documentElement).appendChild(holder)
    const el = doc.createElement('div')
    el.id = id
    el.setAttribute('data-ss-stub', '')
    holder.appendChild(el)
    return el
  }
  // A missing id outside the list is reported once, as a hint for the presenter view: the code may still handle a null itself.
  const missing = new Set<string>()
  const byId = doc.getElementById.bind(doc)
  doc.getElementById = (id: string): HTMLElement | null => {
    const el = byId(id)
    if (el || typeof id !== 'string') return el
    if (stubIds.has(id)) return stub(id)
    if (!missing.has(id)) {
      missing.add(id)
      report(id, 'getElementById', 'missing')
    }
    return null
  }
  // The same lookup written as a selector: $('#parts') is document.querySelector('#parts').
  const query = doc.querySelector.bind(doc) as (s: string) => Element | null
  doc.querySelector = ((sel: string): Element | null => {
    const el = query(sel)
    if (el || typeof sel !== 'string') return el
    const m = /^\s*#([A-Za-z_][\w-]*)\s*$/.exec(sel)
    return m && stubIds.has(m[1]!) ? stub(m[1]!) : null
  }) as typeof doc.querySelector

  // ---- lifecycle
  // Slides are counted in page order. That is the deck's order with one frame chain; a deck with several frames
  // writes its slides frame by frame, so there a slide number can name a different slide (a known limit, spec I3).
  const roots = (): HTMLElement[] => Array.from(doc.querySelectorAll<HTMLElement>('[data-ss-root]'))
  const enterFns: ((slide: number) => void)[] = []
  const leaveFns: ((slide: number) => void)[] = []
  const api = {
    slide: -1,
    step: 0,
    onEnter(fn: (slide: number) => void): void {
      if (typeof fn === 'function') enterFns.push(fn)
    },
    onLeave(fn: (slide: number) => void): void {
      if (typeof fn === 'function') leaveFns.push(fn)
    }
  }
  Object.defineProperty(w, 'scistage', { value: api, configurable: true, writable: false })
  const call = (fns: ((slide: number) => void)[], slide: number, what: string): void => {
    for (const fn of fns) {
      try {
        fn(slide)
      } catch (err) {
        report((err as Error)?.message ?? String(err), what)
      }
    }
  }
  const fire = (el: HTMLElement | undefined, type: 'ss:enter' | 'ss:leave', slide: number): void => {
    if (!el) return
    try {
      el.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: { slide } }))
    } catch (err) {
      report((err as Error)?.message ?? String(err), type)
    }
  }
  const goto = (slide: number, step: number): void => {
    const all = roots()
    const to = Math.max(0, Math.min(all.length - 1, Math.floor(slide)))
    const from = api.slide
    api.step = step
    if (to !== from) {
      if (from >= 0) {
        fire(all[from], 'ss:leave', from)
        call(leaveFns, from, 'onLeave')
      }
      // data-ss-current is the player's mark (src/player/doc.tsx): set here too, so the slide already shows when the deck's enter code measures it.
      all.forEach((r, i) => {
        if (i === to) {
          r.removeAttribute('data-ss-off')
          r.setAttribute('data-ss-current', '')
        } else {
          r.setAttribute('data-ss-off', '')
          r.removeAttribute('data-ss-current')
        }
      })
      api.slide = to
      current = to
      fire(all[to], 'ss:enter', to)
      call(enterFns, to, 'onEnter')
    }
    // The player shows the click steps (spec I 7.4); it hears about the position here.
    try {
      w.dispatchEvent(new CustomEvent('ss:goto', { detail: { slide: to, step } }))
    } catch (err) {
      report((err as Error)?.message ?? String(err), 'ss:goto')
    }
    opts.post({ type: 'ss:shown', slide: to, step })
  }

  if (opts.listen) {
    on('message', (e) => {
      const ev = e as MessageEvent
      if (ev.source !== w.parent) return
      const m = ev.data as HostMessage | null
      if (m && m.type === 'ss:goto' && typeof m.slide === 'number' && typeof m.step === 'number') goto(m.slide, m.step)
    })
    // Navigation keys and wheel turns go to the app, which owns navigation. Typing in a demo's field stays there.
    const typing = (t: EventTarget | null): boolean => {
      const el = t as HTMLElement | null
      if (!el || typeof el.closest !== 'function') return false
      return el.isContentEditable || el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null
    }
    on(
      'keydown',
      (e) => {
        const k = e as KeyboardEvent
        if (typing(k.target)) return
        // Enter or Space on an object with a click trigger plays it (the player's), and does not move the show.
        const el = k.target as Element | null
        if ((k.key === 'Enter' || k.key === ' ') && el && typeof el.closest === 'function' && el.closest('[data-ss-trigger]')) return
        k.preventDefault()
        opts.post({ type: 'ss:key', key: k.key, code: k.code, shift: k.shiftKey, ctrl: k.ctrlKey, alt: k.altKey, meta: k.metaKey })
      },
      true
    )
    on('wheel', (e) => opts.post({ type: 'ss:wheel', deltaY: (e as WheelEvent).deltaY }), true)
    let lastMove = 0
    on(
      'mousemove',
      (e) => {
        const now = Date.now()
        if (now - lastMove < 100) return
        lastMove = now
        const m = e as MouseEvent
        opts.post({ type: 'ss:move', screenX: m.screenX, screenY: m.screenY })
      },
      true
    )
    // A click that nothing in the deck took moves the show, as a click on any slide does. Bubble phase, so
    // the demo's own listeners have run (and may have called preventDefault).
    const INTERACTIVE = 'a[href], button, input, select, textarea, label, summary, details, video, audio, canvas, [onclick], [role="button"], [role="slider"], [tabindex], [contenteditable=""], [contenteditable="true"]'
    const taken = (e: Event): boolean => {
      if (e.defaultPrevented) return true
      for (const n of e.composedPath()) {
        if (n === doc.body || n === doc || n === w) break
        if (pressable.has(n)) return true
        const el = n as Element
        if (typeof el.matches === 'function' && el.matches(INTERACTIVE)) return true
      }
      return false
    }
    on('click', (e) => {
      if ((e as MouseEvent).button === 0 && !taken(e)) opts.post({ type: 'ss:click', button: 'left' })
    })
    on('contextmenu', (e) => {
      if (taken(e)) return
      e.preventDefault()
      opts.post({ type: 'ss:click', button: 'right' })
    })
  }
  // The host shows the first slide once the deck's code has run. On SciStage's page the player runs it during its
  // boot and says so with ss:code-ran (docs/export-load-order.md); on any other page, it has run at load.
  const ready = (): void => opts.post({ type: 'ss:ready', slides: roots().length })
  on('ss:code-ran', ready)
  on('load', () => {
    if (!doc.getElementById('ss-player')) ready()
  })

  return { goto, blocked: () => ({ ...counts }) }
}

/**
 * The runtime as a script for the show's frame: it reports to the parent window and follows its goto messages.
 * The source of `deckRuntime` survives bundling because it uses nothing from outside itself.
 */
export function deckRuntimeScript(stubs: string[] = []): string {
  // Kept at window.__ssRuntime too, as on an exported page: the page's player tells it each move (the same goto, so nothing fires twice).
  return `;Object.defineProperty(window, ${JSON.stringify(PAGE_RUNTIME)}, { value: (${deckRuntime.toString()})(window, { listen: true, stubs: ${JSON.stringify(stubs).replace(/</g, '\\u003c')}, post: function (m) { window.parent.postMessage(m, '*') } }) });`
}

/** Where the exported page keeps its runtime, for the player on the same page (spec I6). */
export const PAGE_RUNTIME = '__ssRuntime'

/**
 * The runtime for an exported page (spec I6): the same function, run before the deck's own scripts, with the
 * deck's frame stubs. Nothing is passed on to a parent: problems in the deck's code go to the console, and the
 * player on the page tells it where the show is (window.__ssRuntime.goto), so ss:enter and ss:leave fire there too.
 */
export function deckPageRuntimeScript(stubs: string[] = []): string {
  return `;Object.defineProperty(window, ${JSON.stringify(PAGE_RUNTIME)}, { value: (${deckRuntime.toString()})(window, { listen: false, stubs: ${JSON.stringify(stubs).replace(/</g, '\\u003c')}, post: function (m) { if (m.type === 'ss:error') console.warn('Deck code:', m.kind === 'missing' ? 'no element #' + m.message : m.message, m.where) } }) });`
}

/**
 * Add a listener that the runtime's guard never drops. The runtime keeps the deck's key and click listeners on
 * window, document and body from being called (SciStage owns navigation); the player on the same page is SciStage.
 */
export function listenAlways(target: EventTarget, type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions): () => void {
  EventTarget.prototype.addEventListener.call(target, type, fn, o)
  return () => EventTarget.prototype.removeEventListener.call(target, type, fn, o)
}
