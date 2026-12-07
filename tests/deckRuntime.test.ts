// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { Window as HappyWindow } from 'happy-dom'
import { deckPageRuntimeScript, deckRuntime, deckRuntimeScript, listenAlways, PAGE_RUNTIME, type DeckRuntime, type RuntimeMessage } from '../src/core/deckRuntime'

/** A page as the show's frame has it: one frame chain, three slide roots inside it. */
function page(): void {
  document.body.innerHTML = `<div id="app"><div id="viewport"><div id="stage">
    <section class="slide" data-ss-root data-ss-slide="0"><p>One</p></section>
    <section class="slide" data-ss-root data-ss-slide="1"><button id="go">Go</button><p data-ss-step="1">Later</p></section>
    <section class="slide" data-ss-root data-ss-slide="2"><p>Three</p></section>
  </div></div></div>`
}

let messages: RuntimeMessage[] = []
let rt: ReturnType<typeof deckRuntime>
beforeEach(() => {
  page()
  // Each runtime reports to its own list: one installed by an earlier test still wraps the page.
  const mine: RuntimeMessage[] = []
  messages = mine
  rt = deckRuntime(window as unknown as Window & typeof globalThis, { post: (m) => mine.push(m), listen: false, stubs: ['progress', 'prev', 'stage'] })
})

describe('deck runtime: SciStage owns navigation', () => {
  it('does not call key, wheel and click listeners on window, document and body', () => {
    let called = 0
    window.addEventListener('keydown', () => called++)
    document.addEventListener('keydown', () => called++)
    document.body.addEventListener('click', () => called++)
    window.addEventListener('wheel', () => called++)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(called).toBe(0)
    expect(rt.blocked()).toEqual({ keydown: 2, click: 1, wheel: 1 })
  })
  it('swallows on… properties too', () => {
    let called = 0
    document.onkeydown = () => called++
    window.onwheel = () => called++
    document.dispatchEvent(new KeyboardEvent('keydown'))
    expect(called).toBe(0)
    expect(rt.blocked()).toMatchObject({ keydown: 1, wheel: 1 })
  })
  it('keeps listeners on elements inside slides, and mouse moves on the document (sliders drag with them)', () => {
    let clicks = 0
    let moves = 0
    document.getElementById('go')!.addEventListener('click', () => clicks++)
    document.addEventListener('mousemove', () => moves++)
    document.getElementById('go')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('mousemove'))
    expect([clicks, moves]).toEqual([1, 1])
  })
})

describe('deck runtime: frame stubs', () => {
  it('gives hidden placeholders for the ids the import removed from the frame', () => {
    const el = document.getElementById('progress')
    expect(el?.hasAttribute('data-ss-stub')).toBe(true)
    expect(el!.closest('ss-stubs')?.hasAttribute('hidden')).toBe(true)
  })
  it('makes a placeholder only when the lookup finds nothing: one the deck creates itself stays the real one', () => {
    expect(document.querySelectorAll('#prev')).toHaveLength(0)
    const real = document.createElement('div')
    real.id = 'prev'
    document.body.appendChild(real)
    expect(document.getElementById('prev')).toBe(real)
    expect(document.querySelectorAll('#prev')).toHaveLength(1)
    expect(messages.filter((m) => m.type === 'ss:error')).toEqual([])
  })
  it("answers the same lookup written as a selector, $('#id'), and only for a bare id", () => {
    // A window of its own: the runtimes the other tests installed are still wrapped around this page.
    const win = new HappyWindow()
    win.document.body.innerHTML = '<section data-ss-root><p>One</p></section>'
    deckRuntime(win as unknown as Window & typeof globalThis, { post: () => undefined, listen: false, stubs: ['parts', 'bar'] })
    const doc = win.document
    const q = doc.querySelector('#parts')
    expect(q?.hasAttribute('data-ss-stub')).toBe(true)
    expect(doc.querySelector(' #parts ')).toBe(q)
    expect(doc.getElementById('parts')).toBe(q)
    expect(doc.querySelector('div#bar')).toBeNull()
    expect(doc.querySelector('#chart')).toBeNull()
    expect(doc.querySelectorAll('[data-ss-stub]')).toHaveLength(1)
  })
  it('never stubs an id the page has', () => {
    expect(document.getElementById('stage')?.hasAttribute('data-ss-stub')).toBe(false)
    expect(document.querySelectorAll('#stage')).toHaveLength(1)
  })
  it('invents nothing for other ids, so checks in deck code stay honest, and reports the miss once', () => {
    expect(document.getElementById('chart')).toBeNull()
    expect(document.getElementById('chart')).toBeNull()
    expect(messages.filter((m) => m.type === 'ss:error')).toEqual([{ type: 'ss:error', kind: 'missing', message: 'chart', where: 'getElementById', slide: -1 }])
  })
})

describe('deck runtime: lifecycle', () => {
  it('shows one slide, with ss:leave and ss:enter on the roots and the onEnter/onLeave callbacks', () => {
    const seen: string[] = []
    document.addEventListener('ss:enter', (e) => seen.push(`enter ${(e as CustomEvent).detail.slide}`))
    document.addEventListener('ss:leave', (e) => seen.push(`leave ${(e as CustomEvent).detail.slide}`))
    const ss = (window as unknown as { scistage: { onEnter: (f: (s: number) => void) => void; onLeave: (f: (s: number) => void) => void; slide: number } }).scistage
    ss.onEnter((s) => seen.push(`onEnter ${s}`))
    ss.onLeave((s) => seen.push(`onLeave ${s}`))
    rt.goto(0, 0)
    rt.goto(2, 0)
    expect(seen).toEqual(['enter 0', 'onEnter 0', 'leave 0', 'onLeave 0', 'enter 2', 'onEnter 2'])
    expect(ss.slide).toBe(2)
    const off = [...document.querySelectorAll('[data-ss-root]')].map((r) => r.hasAttribute('data-ss-off'))
    expect(off).toEqual([true, true, false])
  })
  it('a step on the same slide fires no enter or leave; the player hears ss:goto with the step', () => {
    rt.goto(1, 0)
    let events = 0
    const steps: number[] = []
    document.addEventListener('ss:enter', () => events++)
    window.addEventListener('ss:goto', (e) => steps.push((e as CustomEvent).detail.step))
    rt.goto(1, 1)
    expect(events).toBe(0)
    expect(steps).toEqual([1])
    expect((window as unknown as { scistage: { step: number } }).scistage.step).toBe(1)
    expect(messages.at(-1)).toEqual({ type: 'ss:shown', slide: 1, step: 1 })
  })
  it('an error in deck code that reacts to a slide is reported, and the show goes on', () => {
    const ss = (window as unknown as { scistage: { onEnter: (f: () => void) => void } }).scistage
    ss.onEnter(() => {
      throw new Error('chart is not defined')
    })
    rt.goto(1, 0)
    expect(messages).toContainEqual({ type: 'ss:error', kind: 'error', message: 'chart is not defined', where: 'onEnter', slide: 1 })
    expect(document.querySelector('[data-ss-slide="1"]')!.hasAttribute('data-ss-off')).toBe(false)
  })
})

describe('deck runtime in the show frame', () => {
  it('passes navigation keys to the app, but not typing in a demo field', () => {
    // A page of its own: the runtimes of the tests above still wrap this one's listeners.
    const win = new HappyWindow()
    win.document.body.innerHTML = '<section data-ss-root><input id="n"></section>'
    const out: RuntimeMessage[] = []
    deckRuntime(win as unknown as Window & typeof globalThis, { post: (m) => out.push(m), listen: true })
    const right = new win.KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true })
    win.document.body.dispatchEvent(right)
    win.document.getElementById('n')!.dispatchEvent(new win.KeyboardEvent('keydown', { key: '5', bubbles: true }))
    expect(out.filter((m) => m.type === 'ss:key')).toEqual([{ type: 'ss:key', key: 'ArrowRight', code: 'ArrowRight', shift: false, ctrl: false, alt: false, meta: false }])
    expect(right.defaultPrevented).toBe(true)
  })
  it('a click on the slide moves the show, a click on a demo control does not', () => {
    const win = new HappyWindow()
    win.document.body.innerHTML = '<section data-ss-root><p id="t">text</p><div id="knob"><span id="in">x</span></div><button id="b">Run</button></section>'
    const out: RuntimeMessage[] = []
    deckRuntime(win as unknown as Window & typeof globalThis, { post: (m) => out.push(m), listen: true })
    // Deck code after the runtime: a listener on an element marks it as the demo's.
    win.document.getElementById('knob')!.addEventListener('mousedown', () => undefined)
    const click = (id: string, type = 'click'): void => void win.document.getElementById(id)!.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, composed: true }))
    click('t')
    click('in')
    click('b')
    click('t', 'contextmenu')
    expect(out.filter((m) => m.type === 'ss:click')).toEqual([
      { type: 'ss:click', button: 'left' },
      { type: 'ss:click', button: 'right' }
    ])
  })
})

describe('deck runtime as a script', () => {
  it('is self-contained: its text runs on its own', () => {
    const text = deckRuntimeScript()
    expect(text).toContain('ss:goto')
    // Nothing from outside: the function body may only use its parameters and globals.
    expect(() => new Function(text)).not.toThrow()
  })
})

describe('deck runtime in an exported page (spec I6)', () => {
  it('runs as text: stubs for the removed frame ids, and goto for the player on the page', () => {
    const w = new HappyWindow()
    w.document.body.innerHTML = '<section data-ss-root><p>One</p></section><section data-ss-root><p>Two</p></section>'
    w.eval(deckPageRuntimeScript(['parts']))
    w.eval("document.getElementById('parts').appendChild(document.createElement('i'))")
    expect(w.document.querySelector('[data-ss-stub]#parts')?.children.length).toBe(1)
    const rt = (w as unknown as Record<string, DeckRuntime>)[PAGE_RUNTIME]!
    w.eval("window.entered = []; scistage.onEnter((n) => window.entered.push(n))")
    rt.goto(1, 0)
    expect((w as unknown as { entered: number[] }).entered).toEqual([1])
  })

  it('never drops the player\'s own listeners', () => {
    let deck = 0
    let player = 0
    document.addEventListener('keydown', () => deck++)
    const off = listenAlways(document, 'keydown', () => player++)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    off()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect([deck, player]).toEqual([0, 1])
  })
})
