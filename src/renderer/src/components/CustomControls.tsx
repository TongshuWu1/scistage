import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { progressOf, sectionAt, sectionLabel } from '@core/controls'
import type { Intent, PresentState } from '@core/present'
import type { Deck } from '@core/schema'
import { sanitizeSkin } from '@core/skin'
import { resolveColor, THEME_COLORS } from '@core/theme'
import type { PlayerButtons } from './Controls'

type Send = (intent: Intent) => void

/** What every skin gets before its own CSS: the player-only buttons vanish in the app. */
const BASE_CSS = `:host { all: initial; }
.sc-skin.sc-app [data-action="notes"], .sc-skin.sc-app [data-action="fullscreen"] { display: none !important; }
[data-action], [data-show="sections"] .seg { cursor: pointer; }`

/**
 * A deck's own controls: its HTML and CSS, cleaned, inside a shadow root over the window, so its
 * CSS cannot touch the slides and the app's CSS cannot touch it. SciStage fills in data-show
 * and answers data-action; the skin itself runs nothing.
 */
export function CustomControls({ deck, state, send, shown, player, keep }: { deck: Deck; state: PresentState; send: Send; shown: boolean; player?: PlayerButtons; keep: React.HTMLAttributes<HTMLDivElement> }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement | null>(null)
  const skin = deck.controls.custom ?? { html: '', css: '' }
  const clean = useMemo(() => sanitizeSkin(skin), [skin.html, skin.css]) // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef({ deck, send, player })
  latest.current = { deck, send, player }

  // Build the skin once per change of its text. Later changes only update texts, classes and variables,
  // so a control keeps its hover and keyboard focus while the slides change.
  useLayoutEffect(() => {
    const h = host.current
    if (!h) return
    const shadow = h.shadowRoot ?? h.attachShadow({ mode: 'open' })
    shadow.replaceChildren()
    const style = document.createElement('style')
    style.textContent = `${BASE_CSS}\n${clean.css}`
    const r = document.createElement('div')
    r.className = 'sc-skin'
    r.innerHTML = clean.html
    shadow.append(style, r)
    root.current = r
    const onClick = (e: Event): void => {
      e.stopPropagation()
      const { deck, send, player } = latest.current
      const target = e.composedPath().find((n): n is Element => n instanceof Element && (n.hasAttribute('data-action') || n.classList.contains('seg')))
      if (!target) return
      if (target.classList.contains('seg') && target.hasAttribute('data-slide')) return send({ type: 'goto', slide: Number(target.getAttribute('data-slide')) })
      switch (target.getAttribute('data-action')) {
        case 'next':
          return send({ type: 'next' })
        case 'prev':
          return send({ type: 'prev' })
        case 'first':
          return send({ type: 'first' })
        case 'last':
          return send({ type: 'last' })
        case 'goto': {
          const n = Number(target.getAttribute('data-slide'))
          if (Number.isFinite(n) && n >= 1 && n <= deck.slides.length) send({ type: 'goto', slide: n - 1 })
          return
        }
        case 'notes':
          return player?.toggleNotes()
        case 'fullscreen':
          return player?.toggleFullscreen()
      }
    }
    // Keyboard users reach the skin's own buttons; anything else marked with data-action becomes reachable too.
    for (const el of r.querySelectorAll('[data-action]')) {
      if (el.localName !== 'button' && el.localName !== 'a' && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0')
      if (el.localName !== 'button' && !el.hasAttribute('role')) el.setAttribute('role', 'button')
    }
    r.addEventListener('click', onClick)
    // Enter or Space on a focused control that is not a real button.
    r.addEventListener('keydown', (e) => {
      const el = e.target as Element
      if ((e.key === 'Enter' || e.key === ' ') && el.localName !== 'button' && el.hasAttribute('data-action')) {
        e.preventDefault()
        ;(el as HTMLElement).click()
      }
    })
    return () => r.removeEventListener('click', onClick)
  }, [clean])

  // What changes with every step: texts, segments, classes and variables.
  useLayoutEffect(() => {
    const r = root.current
    if (!r) return
    const total = deck.slides.length
    const { fraction, segments } = progressOf(deck, state.slide)
    const section = sectionAt(deck, state.slide)
    const texts: Record<string, string> = {
      count: `${state.slide + 1} / ${total}`,
      slide: String(state.slide + 1),
      total: String(total),
      section: section ? sectionLabel(section.name) : '',
      title: deck.title
    }
    for (const el of r.querySelectorAll('[data-show]')) {
      const what = el.getAttribute('data-show') ?? ''
      if (what === 'sections') {
        // Rebuilt only when the sections themselves change; otherwise only the fills move.
        const key = segments.map((s) => `${s.start}:${s.name}`).join('|')
        if (el.getAttribute('data-sc-key') !== key) {
          el.setAttribute('data-sc-key', key)
          el.replaceChildren(
            ...segments.map((s) => {
              const seg = document.createElement('span')
              seg.className = 'seg'
              seg.title = sectionLabel(s.name)
              seg.setAttribute('data-slide', String(s.start))
              seg.setAttribute('role', 'button')
              seg.setAttribute('aria-label', `Go to ${sectionLabel(s.name)}`)
              return seg
            })
          )
        }
        ;[...el.children].forEach((seg, i) => (seg as HTMLElement).style.setProperty('--fill', String(segments[i]?.fill ?? 0)))
      } else if (what in texts && el.textContent !== texts[what]) {
        el.textContent = texts[what]!
      }
      if (what === 'count') el.setAttribute('aria-live', 'polite')
    }
    r.style.setProperty('--sc-progress', String(fraction))
    r.style.setProperty('--sc-slide', String(state.slide + 1))
    r.style.setProperty('--sc-total', String(total))
    r.style.setProperty('--sc-accent', resolveColor(deck.controls.color, deck.theme))
    for (const n of THEME_COLORS) r.style.setProperty(`--theme-${n}`, deck.theme.colors[n])
    r.classList.toggle('sc-first', state.slide === 0)
    r.classList.toggle('sc-last', state.slide === total - 1)
    r.classList.toggle('sc-hidden', !shown)
    r.classList.toggle('sc-notes-open', player?.notesOpen === true)
    r.classList.toggle('sc-app', !player)
    r.classList.toggle('sc-player', !!player)
  })

  useEffect(() => () => void host.current?.shadowRoot?.replaceChildren(), [])
  return <div ref={host} className="sc-skin-host" data-controls="custom" {...keep} />
}
