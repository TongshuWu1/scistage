import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, NotebookText } from 'lucide-react'
import { effectiveProgress, progressOf, sectionAt, sectionLabel } from '@core/controls'
import type { Intent, PresentState } from '@core/present'
import type { Deck } from '@core/schema'
import { resolveColor } from '@core/theme'
import { CustomControls } from './CustomControls'
import './controls.css'

type Send = (intent: Intent) => void

/** What only the exported player has: speaker notes under the slide, and full screen. */
export interface PlayerButtons {
  notesOpen: boolean
  toggleNotes: () => void
  fullscreen: boolean
  toggleFullscreen: () => void
}

/** Keep the controls up while the pointer is over them, or while one of them has the keyboard. */
export type Hold = (why: 'hover' | 'focus', on: boolean) => void

/** How long the mouse must stay still before the controls (and the pointer) hide. */
export const IDLE_MS = 2000

/**
 * Has the mouse moved lately? A clicker or the keyboard never counts, and neither do the
 * movements Chromium reports when the page changes under a still pointer.
 */
export function useMouseActivity(): { active: boolean; hold: Hold } {
  const [active, setActive] = useState(false)
  const holds = useRef({ hover: false, focus: false })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const last = useRef<{ x: number; y: number } | null>(null)
  const arm = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (!holds.current.hover && !holds.current.focus) setActive(false)
    }, IDLE_MS)
  }
  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      const p = { x: e.screenX, y: e.screenY }
      if (last.current && last.current.x === p.x && last.current.y === p.y) return
      last.current = p
      setActive(true)
      arm()
    }
    window.addEventListener('mousemove', onMove)
    return () => {
      window.removeEventListener('mousemove', onMove)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])
  return {
    active,
    /** While the pointer is over the controls or one of them has the keyboard, they stay. */
    hold: (why, on) => {
      holds.current[why] = on
      if (on) setActive(true)
      else arm()
    }
  }
}

/** The controls over a running slide show, in the look the deck chose. */
export function Controls({ deck, state, send, active, hold, player, countTitle, notice }: { deck: Deck; state: PresentState; send: Send; active: boolean; hold: Hold; player?: PlayerButtons; countTitle?: string; notice?: React.ReactNode }): React.JSX.Element | null {
  const c = deck.controls
  if (c.style === 'none') return null
  // A notice (the deck's code, spec I 7.3) sits beside the counter, so the controls show while it does.
  const shown = c.show === 'always' || active || !!notice
  const accent = resolveColor(c.color, deck.theme)
  // A click on a control is never also a click on the slide.
  const keep = {
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
    },
    onPointerEnter: () => hold('hover', true),
    onPointerLeave: () => hold('hover', false),
    // Only keyboard focus holds them: a button keeps focus after a mouse click, and the controls must still hide.
    onFocus: (e: React.FocusEvent) => hold('focus', (e.target as Element).matches(':focus-visible')),
    onBlur: (e: React.FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold('focus', false)
    }
  }
  if (c.style === 'custom') return c.custom ? <CustomControls deck={deck} state={state} send={send} shown={shown} player={player} keep={keep} /> : null

  const total = deck.slides.length
  const progress = effectiveProgress(c, deck)
  const section = c.sectionName ? sectionAt(deck, state.slide) : null
  const notes = player && c.buttons.notes
  const full = player && c.buttons.fullscreen
  const count = c.count && (
    <span className="sc-count" aria-live="polite" title={countTitle}>
      {state.slide + 1} / {total}
    </span>
  )
  const prev = (
    <button type="button" className="sc-btn" aria-label="Previous" title="Previous" onClick={() => send({ type: 'prev' })}>
      <ChevronLeft size={18} aria-hidden />
    </button>
  )
  const next = (
    <button type="button" className="sc-btn" aria-label="Next" title="Next" onClick={() => send({ type: 'next' })}>
      <ChevronRight size={18} aria-hidden />
    </button>
  )
  const extras = (
    <>
      {notes && (
        <button type="button" className="sc-btn" aria-label="Speaker notes" title="Speaker notes (N)" aria-pressed={player.notesOpen} onClick={player.toggleNotes}>
          <NotebookText size={16} aria-hidden />
        </button>
      )}
      {full && (
        <button type="button" className="sc-btn" aria-label="Full screen" title={player.fullscreen ? 'Leave full screen (F)' : 'Full screen (F)'} aria-pressed={player.fullscreen} onClick={player.toggleFullscreen}>
          {player.fullscreen ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
        </button>
      )}
    </>
  )
  const name = section && <span className="sc-section" title={sectionLabel(section.name)}>{sectionLabel(section.name)}</span>
  const root = (cls: string): string => `sc-controls sc-${cls} sc-${c.position}` + (shown ? '' : ' sc-idle')

  if (c.style === 'bar') {
    return (
      <div className={root('bar')} data-theme="dark" data-controls="bar" style={{ ['--sc-accent' as string]: accent }} {...keep}>
        {prev}
        {next}
        {notice}
        {count}
        <div className="sc-middle">{progress !== 'none' && <Progress kind={progress} deck={deck} slide={state.slide} send={send} />}</div>
        {name}
        {extras}
      </div>
    )
  }

  const pill = (
    <div className={root('pill')} data-theme="dark" data-controls={c.style} style={{ ['--sc-accent' as string]: accent }} {...keep}>
      {notice}
      {prev}
      {count}
      {next}
      {c.style === 'minimal' && progress !== 'none' && (
        <div className="sc-mini">
          <Progress kind={progress} deck={deck} slide={state.slide} send={send} />
        </div>
      )}
      {name}
      {extras}
    </div>
  )
  if (c.style === 'minimal') return pill
  // Line: a thin progress line that is always there, and the Minimal pill when the mouse moves.
  return (
    <>
      <div className={`sc-line sc-${c.position}`} data-controls="line-progress" style={{ ['--sc-accent' as string]: accent }} {...keep}>
        <Progress kind={progress === 'none' ? 'slides' : progress} deck={deck} slide={state.slide} send={send} />
      </div>
      {pill}
    </>
  )
}

/** One bar that fills up, or one segment per section that each fill up. A click on a segment goes to its section. */
function Progress({ kind, deck, slide, send }: { kind: 'slides' | 'sections'; deck: Deck; slide: number; send: Send }): React.JSX.Element {
  const { fraction, segments } = progressOf(deck, slide)
  if (kind === 'slides') {
    return (
      <div className="sc-progress" role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={deck.slides.length} aria-valuenow={slide + 1}>
        <span className="sc-fill" style={{ width: `${fraction * 100}%` }} />
      </div>
    )
  }
  return (
    <div className="sc-progress sc-sections" role="group" aria-label="Sections">
      {segments.map((s) => (
        <button key={s.start} type="button" className="sc-seg" title={sectionLabel(s.name)} aria-label={`Go to ${sectionLabel(s.name)}`} onClick={() => send({ type: 'goto', slide: s.start })}>
          <span className="sc-fill" style={{ width: `${s.fill * 100}%` }} />
        </button>
      ))}
    </div>
  )
}
