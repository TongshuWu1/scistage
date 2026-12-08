import { Eye, EyeOff, GanttChart, Play, Plus } from 'lucide-react'
import { clickCount } from '@core/motion'
import type { Slide } from '@core/schema'
import { Button, Tooltip } from '../ui'
import './step-strip.css'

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
  const chip = (n: number): React.JSX.Element => {
    const items = n === 0 ? 0 : (slide.beats[n - 1]?.items.length ?? 0)
    const what = n === 0 ? 'Before the first click' : items === 0 ? `Click ${n}: nothing happens yet` : `Click ${n}: ${items} animation${items === 1 ? '' : 's'}`
    return (
      <Tooltip key={n} text={what}>
        <button
          type="button"
          role="tab"
          aria-selected={step === n && !props.opens?.selected}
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
    <div className="step-strip" role="tablist" aria-label="Clicks of this slide">
      <div className="step-chips">
        {props.opens && (
          <Tooltip text={props.opens.count === 0 ? 'Plays when the slide opens: nothing yet. Pick this, then add objects to it.' : `Plays when the slide opens: ${props.opens.count} animation${props.opens.count === 1 ? '' : 's'}. ${props.opens.loop === true ? 'Repeats while the slide is shown.' : props.opens.loop === false || props.opens.loop === 1 ? 'Plays once.' : `Repeats ${props.opens.loop} times.`}`}>
            <button
              type="button"
              role="tab"
              aria-selected={props.opens.selected}
              aria-label="When the slide opens"
              data-click="opens"
              className={'step-chip opens' + (props.opens.selected ? ' selected' : '') + (props.opens.count === 0 ? ' empty' : '')}
              onClick={props.onPickOpens}
            >
              {props.opens.loop !== false && props.opens.loop !== 1 && <span aria-hidden="true">⟳</span>}
              Plays on open
            </button>
          </Tooltip>
        )}
        {props.opens && <span className="step-divider" aria-hidden="true" />}
        <span className="step-label" aria-hidden="true">Clicks</span>
        {Array.from({ length: count + 1 }, (_, n) => chip(n))}
        <Button icon={<Plus size={14} />} aria-label="Add a click" tooltip="Add a click at the end" className="step-add" disabled={disabled} onClick={props.onAdd}>
          Add click
        </Button>
        {count === 0 && <span className="step-empty">Add a click to make things appear one at a time.</span>}
      </div>
      <span className="step-space" />
      {/* On (the default): what comes on a later click is drawn faintly, so that it can be placed. */}
      <Button aria-label="Show later clicks" tooltip="Show what comes on later clicks, faintly" icon={props.hideGhosts ? <EyeOff size={14} /> : <Eye size={14} />} selected={!props.hideGhosts} className="icon-only step-eye" disabled={step === 0} onClick={props.onToggleGhosts} />
      <Button className="step-timeline" icon={<GanttChart size={13} />} selected={props.timeline} tooltip={props.timeline ? 'Close the timeline' : 'Show when each animation of the click starts and ends'} shortcut="T" onClick={props.onTimeline}>
        Timeline
      </Button>
      {props.play ? (
        <Button className="step-play" icon={<Play size={13} />} tooltip="Play it on the slide" disabled={props.play.disabled} onClick={props.play.onPlay}>
          {props.play.label}
        </Button>
      ) : (
        <Button className="step-play" icon={<Play size={13} />} tooltip={step === 0 ? 'Pick a click to play it' : 'Play this click on the slide'} disabled={step === 0} onClick={() => props.onPlay(step)}>
          {step === 0 ? 'Play' : `Play click ${step}`}
        </Button>
      )}
    </div>
  )
}
