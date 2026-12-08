import { useLayoutEffect, useRef } from 'react'
import { CirclePlay, Eye, EyeOff, GanttChart, Play, Plus } from 'lucide-react'
import { clickCount } from '@core/motion'
import type { Slide } from '@core/schema'
import { Button, Tooltip } from '../ui'
import './step-strip.css'

/** The boxes that the strip lays out in a row (a tooltip's wrapper has display: contents: its child is the box). */
function rowBoxes(el: Element): HTMLElement[] {
  return [...el.children].flatMap((c) => (getComputedStyle(c).display === 'contents' ? rowBoxes(c) : [c as HTMLElement]))
}
/** The width the strip needs as it is now, with the chips at what they need up to 160 px: the chips come before the words. */
function neededWidth(el: HTMLElement, box: HTMLElement): number {
  const cs = getComputedStyle(el)
  const shown = rowBoxes(el).filter((b) => getComputedStyle(b).display !== 'none')
  let w = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + (parseFloat(cs.columnGap) || 0) * Math.max(0, shown.length - 1)
  for (const b of shown) {
    if (b === box) w += Math.min(box.scrollWidth, 160)
    else if (!b.classList.contains('step-space') && !b.classList.contains('step-empty')) {
      const m = getComputedStyle(b)
      w += b.getBoundingClientRect().width + parseFloat(m.marginLeft) + parseFloat(m.marginRight)
    }
  }
  return w
}
/** Words whenever they fit; else without the "Clicks" label; else icons (same names). Measured, not a fixed width. */
function fitStrip(el: HTMLElement, box: HTMLElement): void {
  el.classList.remove('no-label', 'icons')
  const room = el.clientWidth + 0.5
  if (neededWidth(el, box) <= room) return
  el.classList.add('no-label')
  if (neededWidth(el, box) <= room) return
  el.classList.add('icons')
}
/** Keep the selected chip in view, 16 px clear of the fade on a side where more chips lie beyond it. */
function showSelected(box: HTMLElement): void {
  const on = box.querySelector<HTMLElement>('.step-chip.selected')
  if (!on) return
  const clear = 16
  const left = on.offsetLeft - box.offsetLeft
  const right = left + on.offsetWidth
  if (left - clear < box.scrollLeft) box.scrollLeft = Math.max(0, left - clear)
  else if (right + clear > box.scrollLeft + box.clientWidth) box.scrollLeft = right + clear - box.clientWidth
}
/** A side of the chips with chips out of sight fades (data-left / data-right). */
function fadeEdges(box: HTMLElement): void {
  box.dataset.left = String(box.scrollLeft > 1)
  box.dataset.right = String(box.scrollLeft + box.clientWidth < box.scrollWidth - 1)
}

/** The tooltip of the "Plays on open" chip: its own words first; "repeating" when it loops (the ⟳ sign). */
function opensTip(o: { count: number; loop: boolean | number }): string {
  if (o.count === 0) return 'Plays on open: nothing yet. Pick this, then add objects to it.'
  const n = `${o.count} animation${o.count === 1 ? '' : 's'}`
  if (o.loop === true) return `Plays on open, repeating: ${n}, while the slide is shown.`
  if (o.loop === false || o.loop === 1) return `Plays on open: ${n}, once.`
  return `Plays on open, repeating ${o.loop} times: ${n}.`
}

/**
 * The clicks of a slide, under it: Start, 1, 2, 3… Picking one shows the slide as it is after that
 * click, and what is changed then happens on that click. It knows nothing about how the deck changes.
 */
export function StepStrip(props: {
  slide: Slide
  /** The click being edited. 0 = Start. */
  step: number
  disabled?: boolean
  hideGhosts: boolean
  onPick: (step: number) => void
  /** A new click after the last one. */
  onAdd: () => void
  onPlay: (step: number) => void
  onToggleGhosts: () => void
  /** Is the timeline drawer open? */
  timeline: boolean
  onTimeline: () => void
  /** The pointer is over a click's chip (or left it: null). */
  onHover: (step: number | null) => void
  onMenu: (step: number, at: { x: number; y: number }) => void
  /** The slide's open trigger (spec A3): the "Opens" chip before Start. */
  opens?: { selected: boolean; count: number; /** false = plays once, true = loops, a number = plays that many times. */ loop: boolean | number }
  onPickOpens?: () => void
  /** What the Play button plays instead of the selected click (a trigger). */
  play?: { label: string; disabled: boolean; onPlay: () => void }
}): React.JSX.Element {
  const { slide, step, disabled = false } = props
  const count = clickCount(slide)
  const strip = useRef<HTMLDivElement>(null)
  const chips = useRef<HTMLDivElement>(null)
  const opensSelected = props.opens?.selected === true
  // The strip is laid out by what fits (UI audit of W7): words when they fit, then without the "Clicks" label, then
  // icons. Only the chips give way: they scroll sideways, the selected one is kept in view, and a side with chips out
  // of sight fades. Done on the elements themselves after every render and on every resize, without a re-render.
  // After every render: words or icons, and the fades (scrolling by hand is left alone).
  useLayoutEffect(() => {
    if (!strip.current || !chips.current) return
    fitStrip(strip.current, chips.current)
    fadeEdges(chips.current)
  })
  // A new selection, and every resize: the selected chip comes into view too.
  useLayoutEffect(() => {
    const el = strip.current
    const box = chips.current
    if (!el || !box) return
    const layout = (): void => {
      fitStrip(el, box)
      showSelected(box)
      fadeEdges(box)
    }
    layout()
    const watch = new ResizeObserver(layout)
    watch.observe(el)
    return () => watch.disconnect()
  }, [step, opensSelected, count])
  /** Left, Right, Home and End move between the chips and pick them; the strip is one Tab stop (tabs pattern). */
  const onKeys = (e: React.KeyboardEvent): void => {
    const tabs = [...(strip.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const at = tabs.indexOf(e.target as HTMLElement)
    if (at < 0) return
    const to = e.key === 'ArrowLeft' ? at - 1 : e.key === 'ArrowRight' ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null
    if (to === null) return
    e.preventDefault()
    const next = tabs[Math.max(0, Math.min(tabs.length - 1, to))]
    if (!next || next === tabs[at]) return
    next.focus()
    next.click()
  }
  const chip = (n: number): React.JSX.Element => {
    const items = n === 0 ? 0 : (slide.beats[n - 1]?.items.length ?? 0)
    const what = n === 0 ? 'Before the first click' : items === 0 ? `Click ${n}: nothing happens yet` : `Click ${n}: ${items} animation${items === 1 ? '' : 's'}`
    return (
      <Tooltip key={n} text={what}>
        <button
          type="button"
          role="tab"
          aria-selected={step === n && !props.opens?.selected}
          tabIndex={step === n && !opensSelected ? 0 : -1}
          aria-label={n === 0 ? 'Start' : `Click ${n}`}
          data-click={n}
          className={'step-chip' + (step === n && !props.opens?.selected ? ' selected' : '')}
          onClick={() => props.onPick(n)}
          onPointerEnter={() => n > 0 && props.onHover(n)}
          onPointerLeave={() => props.onHover(null)}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            if (n > 0 && !disabled) props.onMenu(n, { x: e.clientX, y: e.clientY })
          }}
        >
          {n === 0 ? 'Start' : n}
          {items > 0 && (
            <span className="step-dots" aria-hidden="true">
              {Array.from({ length: Math.min(items, 4) }, (_, i) => (
                <i key={i} />
              ))}
              {items > 4 && <b>+</b>}
            </span>
          )}
        </button>
      </Tooltip>
    )
  }
  return (
    <div className="step-strip" role="tablist" aria-label="Clicks of this slide" ref={strip} onKeyDown={onKeys}>
      {props.opens && (
        <Tooltip text={opensTip(props.opens)}>
          <button
            type="button"
            role="tab"
            aria-selected={props.opens.selected}
            tabIndex={props.opens.selected ? 0 : -1}
            aria-label="Plays on open"
            data-click="opens"
            className={'step-chip opens' + (props.opens.selected ? ' selected' : '') + (props.opens.count === 0 ? ' empty' : '')}
            onClick={props.onPickOpens}
          >
            {props.opens.loop !== false && props.opens.loop !== 1 ? <span aria-hidden="true">⟳</span> : <CirclePlay size={14} className="step-opens-icon" aria-hidden="true" />}
            <span className="step-opens-text">Plays on open</span>
          </button>
        </Tooltip>
      )}
      {props.opens && <span className="step-divider" aria-hidden="true" />}
      <span className="step-label" aria-hidden="true">Clicks</span>
      <div
        className="step-chips"
        ref={chips}
        onScroll={(e) => fadeEdges(e.currentTarget)}
        onWheel={(e) => {
          // A plain mouse wheel scrolls the chips sideways when they do not all fit.
          const box = e.currentTarget
          if (box.scrollWidth > box.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) box.scrollLeft += e.deltaY
        }}
      >
        {Array.from({ length: count + 1 }, (_, n) => chip(n))}
      </div>
      <Button icon={<Plus size={14} />} aria-label="Add click" tooltip="Add click: a new click at the end" className="step-add" disabled={disabled} onClick={props.onAdd}>
        <span className="step-add-text">Add click</span>
      </Button>
      {count === 0 && <span className="step-empty">Add a click to make things appear one at a time.</span>}
      <span className="step-space" />
      {/* On (the default): what comes on a later click is drawn faintly, so that it can be placed. */}
      <Button aria-label="Show later clicks" tooltip="Show what comes on later clicks, faintly" icon={props.hideGhosts ? <EyeOff size={14} /> : <Eye size={14} />} selected={!props.hideGhosts} className="icon-only step-eye" disabled={step === 0} onClick={props.onToggleGhosts} />
      <Button className="step-timeline" icon={<GanttChart size={13} />} selected={props.timeline} tooltip={props.timeline ? 'Timeline: close it' : 'Timeline: when each animation of the click starts and ends'} shortcut="T" aria-label="Timeline" onClick={props.onTimeline}>
        <span className="step-timeline-text">Timeline</span>
      </Button>
      {props.play ? (
        <Button className="step-play" icon={<Play size={13} />} aria-label={props.play.label} tooltip={props.play.label} disabled={props.play.disabled} onClick={props.play.onPlay}>
          <span className="step-play-text">{props.play.label}</span>
          <span className="step-play-short" aria-hidden="true">Play</span>
        </Button>
      ) : (
        <Button className="step-play" icon={<Play size={13} />} aria-label={step === 0 ? 'Play' : `Play click ${step}`} tooltip={step === 0 ? 'Pick a click to play it' : 'Play this click on the slide'} disabled={step === 0} onClick={() => props.onPlay(step)}>
          <span className="step-play-text">{step === 0 ? 'Play' : `Play click ${step}`}</span>
          <span className="step-play-short" aria-hidden="true">Play</span>
        </Button>
      )}
    </div>
  )
}
