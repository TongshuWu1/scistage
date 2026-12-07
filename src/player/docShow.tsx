import { leavesOn, isVisibleAt } from '@core/motion'
import { pageStateAt } from '@core/pageState'
import { clickables, clickTrigger, enteringByTrigger, openTrigger } from '@core/triggers'
import type { Deck, Slide } from '@core/schema'
import { createRoot, type Root } from 'react-dom/client'
import { staticSlideMarkup } from '../renderer/src/html/staticSlide'
import { Stage } from '../renderer/src/components/Stage'
import { AssetUrlContext } from '../renderer/src/components/Theme'
import { listenAlways, PAGE_RUNTIME, type DeckRuntime } from '@core/deckRuntime'
import { playClick, playTrigger, type Playing, type TriggerRun } from '../renderer/src/motion/play'

/**
 * Clicks and triggers in the exported page (spec I 9, step 3c). The page holds each slide as the editor draws
 * it with everything showing. At each click the same components draw the slide again as it is then (the
 * app's own computation, core/pageState), and only what changed between the two drawings is written onto the
 * page's elements. The rest of the page is never touched, so what the deck's own code did to its elements
 * stays. A click forward plays with the app's own animation code (motion/play.ts); any other move jumps.
 */

/** Attributes the player itself puts on the page; a drawing never takes them away. */
const OWN = new Set(['data-ss-current', 'data-ss-trigger', 'tabindex', 'role', 'aria-label'])

function parse(markup: string): Element | null {
  const tpl = document.createElement('template')
  tpl.innerHTML = markup
  return tpl.content.firstElementChild
}

/** Inline style as declarations, so a change to one leaves the others (and the deck code's) alone. */
function decls(style: string | null): Map<string, string> {
  const d = document.createElement('div').style
  d.cssText = style ?? ''
  const out = new Map<string, string>()
  for (let i = 0; i < d.length; i++) {
    const k = d.item(i)
    out.set(k, `${d.getPropertyValue(k)}${d.getPropertyPriority(k) ? ' !important' : ''}`)
  }
  return out
}

/** Write onto `live` what changed from drawing `was` to drawing `now` (the three have the same shape). */
function patch(live: Element, was: Element, now: Element): void {
  const names = new Set([...was.getAttributeNames(), ...now.getAttributeNames()])
  for (const n of names) {
    if (OWN.has(n)) continue
    const [a, b] = [was.getAttribute(n), now.getAttribute(n)]
    if (a === b) continue
    if (n === 'style' && (live instanceof HTMLElement || live instanceof SVGElement)) {
      const [da, db] = [decls(a), decls(b)]
      const style = live.style
      for (const k of da.keys()) if (!db.has(k)) style.removeProperty(k)
      for (const [k, v] of db) {
        if (da.get(k) === v) continue
        const important = v.endsWith(' !important')
        style.setProperty(k, important ? v.slice(0, -11) : v, important ? 'important' : '')
      }
      continue
    }
    if (b === null) live.removeAttribute(n)
    else live.setAttribute(n, b)
  }
  const [wk, nk] = [[...was.children], [...now.children]]
  if (wk.length !== nk.length || wk.some((k, i) => k.tagName !== nk[i]!.tagName)) {
    // The drawing itself changed shape (a Change set new words): only text without elements inside is redrawn.
    if (wk.length === 0 && nk.length === 0 && was.textContent !== now.textContent) live.textContent = now.textContent
    return
  }
  if (wk.length === 0) {
    if (was.textContent !== now.textContent && live.children.length === 0) live.textContent = now.textContent
    return
  }
  const lk = [...live.children]
  // The deck's code may have added or taken away elements: then the children are found by identity, or left as they are.
  const same = lk.length === wk.length && lk.every((k, i) => k.tagName === wk[i]!.tagName)
  wk.forEach((w, i) => {
    const id = w.getAttribute('data-ss-id')
    const l = same ? lk[i] : id ? live.querySelector(`[data-ss-id="${CSS.escape(id)}"]`) : null
    if (l) patch(l, w, nk[i]!)
  })
}

export interface ShowAt {
  slide: number
  step: number
}

export class PageShow {
  private readonly deck: Deck
  private readonly assetUrl: (src: string) => string
  /** The slide as last drawn onto the page, by slide id (at first: everything showing, as written). */
  private readonly drawn = new Map<string, Element>()
  private at: ShowAt | null = null
  private playing: Playing | null = null
  private left = new Set<string>()
  private opener: { slide: string; run: TriggerRun } | null = null
  private readonly runs = new Map<string, { run: TriggerRun; open: boolean }>()
  private marked: Element[] = []
  /** SciStage's own objects of each slide (step 4): drawn live by the show's own stage, in the slide's layer. */
  private readonly layers = new Map<string, Root>()

  /** Draw the layer of SciStage's own objects of a slide at a click; `fromStep` = the click before, when this one plays. */
  private drawLayer(slide: Slide, index: number, step: number, fromStep: number | null): void {
    const host = document.querySelector(`ss-layer[data-ss-layer="${CSS.escape(slide.id)}"]`)
    const shadow = host?.shadowRoot
    if (!shadow) return
    let root = this.layers.get(slide.id)
    if (!root) {
      // The markup the page was written with (the start of the slide) gives way to the live drawing; the stylesheet stays.
      for (const ch of [...shadow.childNodes]) if (!(ch instanceof HTMLStyleElement) && !(ch instanceof HTMLLinkElement)) ch.remove()
      const mount = document.createElement('div')
      mount.style.cssText = 'width: 100%; height: 100%'
      shadow.append(mount)
      root = createRoot(mount)
      this.layers.set(slide.id, root)
    }
    // The whole slide: the stage draws only SciStage's own objects (the page draws the rest), and a click trigger
    // on one of them finds the page objects it plays in the slide root.
    const page = this.rootOf(slide) ?? undefined
    root.render(
      <AssetUrlContext.Provider value={this.assetUrl}>
        <Stage deck={this.deck} slide={slide} number={index + 1} step={step} fromStep={fromStep} triggers {...(page ? { pageElsewhere: page } : {})} />
      </AssetUrlContext.Provider>
    )
  }

  constructor(deck: Deck, assetUrl: (src: string) => string) {
    this.deck = deck
    this.assetUrl = assetUrl
    // Past the deck runtime's guard, which drops the deck's own key and click listeners on the document.
    listenAlways(document, 'click', this.onClick as EventListener, true)
    listenAlways(document, 'keydown', this.onKey as EventListener, true)
    document.addEventListener('pointerover', this.onOver)
    document.addEventListener('focusin', this.onOver)
    document.addEventListener('pointerout', this.onOut)
    document.addEventListener('focusout', this.onOut)
  }

  // ---- the ring around a clickable object (spec A3): an element of its own over the page, so the deck's element is never styled
  private ringEl: HTMLElement | null = null
  private ringOn: Element | null = null
  private ringLoop = 0

  private ring(): HTMLElement {
    if (this.ringEl) return this.ringEl
    const host = document.createElement('ss-ring')
    host.style.cssText = 'display: contents'
    const shadow = host.attachShadow({ mode: 'open' })
    const div = document.createElement('div')
    div.style.cssText = 'position: fixed; pointer-events: none; z-index: 2147482000; display: none; box-sizing: border-box; zoom: calc(1 / var(--ss-zoom, 1)); outline: 2px solid var(--ss-trigger-ring); box-shadow: 0 0 14px 6px var(--ss-trigger-glow);'
    div.className = 'trigger-ring'
    shadow.append(div)
    document.documentElement.append(host)
    this.ringEl = div
    return div
  }

  private placeRing = (): void => {
    const el = this.ringOn
    const ring = this.ring()
    if (!el || !el.isConnected || !el.hasAttribute('data-ss-trigger')) {
      ring.style.display = 'none'
      this.ringLoop = 0
      return
    }
    // Rectangles are in the window's pixels; the ring is counter-zoomed, so it is placed in them too.
    const r = el.getBoundingClientRect()
    const k = Number(getComputedStyle(document.documentElement).getPropertyValue('--ss-zoom')) || 1
    const radius = getComputedStyle(el).borderRadius
    Object.assign(ring.style, { display: 'block', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`, borderRadius: /^[\d.]+px$/.test(radius) ? `${parseFloat(radius) * k + 4}px` : radius })
    this.ringLoop = requestAnimationFrame(this.placeRing)
  }

  private readonly onOver = (e: Event): void => {
    const el = e.composedPath().find((n): n is Element => n instanceof Element && n.hasAttribute('data-ss-trigger')) ?? null
    if (el === this.ringOn) return
    this.ringOn = el
    cancelAnimationFrame(this.ringLoop)
    this.placeRing()
  }

  private readonly onOut = (e: Event): void => {
    const to = (e as PointerEvent | FocusEvent).relatedTarget
    if (to instanceof Element && this.ringOn?.contains(to)) return
    this.ringOn = null
    cancelAnimationFrame(this.ringLoop)
    this.placeRing()
  }

  private rootOf(slide: Slide): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[data-ss-root][data-ss-slide="${CSS.escape(slide.id)}"]`)
  }

  private reduced(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  /** Draw the slide as it is at `step` (with `leaving` objects still there) and write the difference onto the page. */
  private draw(slide: Slide, step: number, leaving: (id: string) => boolean): void {
    const root = this.rootOf(slide)
    if (!root) return
    const state = pageStateAt(slide, step, { leaving, waiting: enteringByTrigger(slide, step) })
    const now = parse(staticSlideMarkup(this.deck, state.view, this.assetUrl, { step, hidden: state.hidden, waiting: enteringByTrigger(slide, step), offsets: state.offsets, paragraphs: state.paragraphs, playVideos: true }))
    const was = this.drawn.get(slide.id) ?? parse(staticSlideMarkup(this.deck, slide, this.assetUrl))
    if (!now || !was) return
    patch(root, was, now)
    this.drawn.set(slide.id, now)
  }

  // The deck's code hears where the show is (ss:enter, ss:leave, window.scistage). The page boots the code
  // before the first position (docs/export-load-order.md), so it is there to hear the first slide too.
  private tellCode(to: ShowAt): void {
    try {
      ;(window as unknown as Record<string, DeckRuntime | undefined>)[PAGE_RUNTIME]?.goto(to.slide, to.step)
    } catch (err) {
      console.warn('Deck code:', err)
    }
  }

  /** Go to a slide and click. A single click forward on the same slide plays; anything else is there at once. */
  go(to: ShowAt): void {
    const slide = this.deck.slides[to.slide]
    const from = this.at
    if (from && from.slide === to.slide && from.step === to.step) return
    this.at = to
    this.playing?.stop()
    this.playing = null
    for (const r of this.runs.values()) r.run.cancel()
    this.runs.clear()
    const changedSlide = !from || from.slide !== to.slide
    if (changedSlide) {
      this.opener?.run.cancel()
      this.opener = null
    }
    for (const root of document.querySelectorAll<HTMLElement>('[data-ss-root]')) root.toggleAttribute('data-ss-current', root.dataset['ssSlide'] === slide?.id)
    for (const layer of document.querySelectorAll<HTMLElement>('ss-layer')) layer.toggleAttribute('data-ss-current', layer.dataset['ssLayer'] === slide?.id)
    document.documentElement.dataset['ssSlide'] = String(to.slide + 1)
    document.documentElement.dataset['ssStep'] = String(to.step)
    // The deck's code hears where the show is (ss:enter, ss:leave, window.scistage), as in the app's slide show.
    this.tellCode(to)
    if (!slide) return
    const root = this.rootOf(slide)
    const animate = !!from && !changedSlide && to.step === from.step + 1 && !this.reduced()
    this.left = new Set()
    const step = to.step
    const leaving = (id: string): boolean => animate && leavesOn(slide, id) === step && isVisibleAt(slide, id, step - 1) && !this.left.has(id)
    this.draw(slide, step, leaving)
    this.drawLayer(slide, to.slide, step, animate ? from!.step : null)
    if (animate && root) {
      const stage = document.createElement('div') // SciStage's own objects (step 4) are not on exported pages yet.
      this.playing = playClick(stage, slide, step, this.deck.theme, this.deck, (id) => {
        if (this.at !== to) return
        this.left.add(id)
        this.draw(slide, step, leaving)
    this.drawLayer(slide, to.slide, step, animate ? from!.step : null)
      }, root)
    }
    this.markTriggers(slide, step)
    // The slide's open trigger plays when the slide opens and loops across its clicks until the slide is left.
    const opener = openTrigger(slide)
    if (opener && root && !this.opener) {
      const loops = this.reduced() || opener.loop === false ? 1 : opener.loop === true ? Infinity : opener.loop
      this.opener = { slide: slide.id, run: playTrigger(document.createElement('div'), slide, step, opener.items, this.deck.theme, this.deck, loops, root) }
    }
  }

  private layerStage(slide: Slide): HTMLElement | null {
    return document.querySelector(`ss-layer[data-ss-layer="${CSS.escape(slide.id)}"]`)?.shadowRoot?.querySelector<HTMLElement>('.stage') ?? null
  }

  /** Objects with a click trigger on this click can be clicked, tabbed to and pressed with Enter. */
  private markTriggers(slide: Slide, step: number): void {
    for (const el of this.marked) for (const a of ['data-ss-trigger', 'tabindex', 'role']) el.removeAttribute(a)
    this.marked = []
    const root = this.rootOf(slide)
    if (!root) return
    for (const { id } of clickables(slide, step)) {
      const el = root.querySelector(`[data-ss-id="${CSS.escape(id)}"]`)
      if (!el) continue
      el.setAttribute('data-ss-trigger', '')
      el.setAttribute('tabindex', '0')
      el.setAttribute('role', 'button')
      this.marked.push(el)
    }
  }

  /** The presenter clicked (or pressed Enter on) an object with a click trigger. */
  press(id: string): void {
    const at = this.at
    const slide = at ? this.deck.slides[at.slide] : undefined
    const t = slide ? clickTrigger(slide, id) : null
    const root = slide ? this.rootOf(slide) : null
    if (!at || !slide || !t || !root) return
    const had = this.runs.get(id)
    if (t.mode === 'toggle' && had) {
      // Open → close, closing → open again: from wherever it is now, never queued.
      had.open = !had.open
      if (this.reduced()) {
        if (had.open) had.run.finishNow()
        else {
          had.run.cancel()
          this.runs.delete(id)
        }
        return
      }
      void had.run.reverse().then(() => {
        if (this.runs.get(id) === had && !had.open) {
          had.run.cancel()
          this.runs.delete(id)
        }
      })
      return
    }
    had?.run.cancel()
    // SciStage's own objects that the trigger plays are in the slide's layer (the stage's own element holds them).
    const run = playTrigger(this.layerStage(slide) ?? document.createElement('div'), slide, at.step, t.items, this.deck.theme, this.deck, 1, root)
    if (this.reduced()) run.finishNow()
    this.runs.set(id, { run, open: true })
  }

  private triggerOf(e: Event): string | null {
    const el = e.composedPath().find((n): n is Element => n instanceof Element && n.hasAttribute('data-ss-trigger'))
    return el?.getAttribute('data-ss-id') ?? null
  }

  /** A click on a trigger object plays it, and never moves the show on. */
  private readonly onClick = (e: MouseEvent): void => {
    if (e.button !== 0) return
    const id = this.triggerOf(e)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    this.press(id)
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const id = this.triggerOf(e)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    this.press(id)
  }
}
