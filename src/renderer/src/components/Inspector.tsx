import { useEffect, useRef } from 'react'
import type { Component, Deck, Slide } from '@core/schema'
import { maxStep } from '@core/steps'
import { boundsOf, setBounds } from '@core/geometry'

const num = (v: string, fallback: number): number => {
  const n = Number(v)
  return v.trim() !== '' && Number.isFinite(n) ? n : fallback
}

/** Actions for pictures and video that need the rest of the app (file dialogs, crop mode, preview). */
export interface MediaActions {
  cropping: boolean
  startCrop: () => void
  replace: () => void
  resetCrop: () => void
  resetSize: () => void
  previewing: boolean
  togglePreview: () => void
}

const FIT_OPTIONS = (
  <>
    <option value="cover">Fill the box (trim the edges)</option>
    <option value="contain">Fit inside the box</option>
    <option value="stretch">Stretch to the box</option>
  </>
)

/** "Format" side panel for the selected object: content, animation, position and size. */
export function Inspector(props: {
  comp: Component
  slide: Slide
  /** Changes when the user double-clicks an equation, to move focus to the LaTeX box. */
  focusToken: number
  onChange: (c: Component, key: string) => void
  media: MediaActions
}): React.JSX.Element {
  const { comp, slide, focusToken, onChange, media } = props
  const latexRef = useRef<HTMLTextAreaElement>(null)
  const bounds = boundsOf(comp)

  useEffect(() => {
    if (focusToken > 0) {
      latexRef.current?.focus()
      latexRef.current?.select()
    }
  }, [focusToken])

  const setLayout = (key: 'x' | 'y' | 'w' | 'h', v: string): void => {
    const n = Math.round(num(v, bounds[key]))
    if ((key === 'w' || key === 'h') && n < 20) return
    onChange(setBounds(comp, { ...bounds, [key]: n }), `${comp.id}:layout-${key}`)
  }

  // Offer one more click than the slide currently uses.
  const clicks = Array.from({ length: Math.max(maxStep(slide), comp.step) + 1 }, (_, i) => i + 1)

  return (
    <div className="inspector">
      {comp.type === 'latex' ? (
        <section>
          <h3>Equation</h3>
          <label>
            LaTeX
            <textarea
              ref={latexRef}
              rows={5}
              spellCheck={false}
              value={comp.props.latex}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, latex: e.target.value } }, `${comp.id}:latex`)}
            />
          </label>
          <p className="hint">Updates as you type. Uses KaTeX, which covers standard math but not TikZ or LaTeX packages.</p>
        </section>
      ) : comp.type === 'image' ? (
        <section>
          <h3>Image</h3>
          <div className="btn-row">
            <button disabled={media.cropping} onClick={media.startCrop}>
              Crop
            </button>
            <button onClick={media.replace}>Replace…</button>
            <button onClick={media.resetCrop}>Reset crop</button>
            <button onClick={media.resetSize}>Reset size</button>
          </div>
          {media.cropping && <p className="hint">Drag the box or its handles to choose what to keep. Press Enter or click elsewhere to apply, Esc to cancel.</p>}
          <label>
            Fill
            <select value={comp.props.fit} onChange={(e) => onChange({ ...comp, props: { ...comp.props, fit: e.target.value as typeof comp.props.fit } }, `${comp.id}:fit`)}>
              {FIT_OPTIONS}
            </select>
          </label>
          <div className="grid2">
            <label>
              Rounded corners
              <input
                type="number"
                min={0}
                value={comp.props.radius}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, radius: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:radius`)}
              />
            </label>
            <label>
              Opacity (%)
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(comp.props.opacity * 100)}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, opacity: Math.min(100, Math.max(0, num(e.target.value, 100))) / 100 } }, `${comp.id}:opacity`)}
              />
            </label>
            <label>
              Border width
              <input
                type="number"
                min={0}
                value={comp.props.border.width}
                onChange={(e) =>
                  onChange({ ...comp, props: { ...comp.props, border: { ...comp.props.border, width: Math.max(0, num(e.target.value, 0)) } } }, `${comp.id}:border-width`)
                }
              />
            </label>
            <label>
              Border color
              <input
                type="color"
                value={comp.props.border.color}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, border: { ...comp.props.border, color: e.target.value } } }, `${comp.id}:border-color`)}
              />
            </label>
          </div>
          <label>
            Description (alt text)
            <input type="text" value={comp.props.alt} onChange={(e) => onChange({ ...comp, props: { ...comp.props, alt: e.target.value } }, `${comp.id}:alt`)} />
          </label>
          <p className="hint">Double-click the picture to crop it. Drag a corner to resize; hold Shift to change its shape.</p>
        </section>
      ) : comp.type === 'video' ? (
        <section>
          <h3>Video</h3>
          <div className="btn-row">
            <button onClick={media.togglePreview}>{media.previewing ? '■ Stop' : '▶ Play'}</button>
            <button onClick={media.replace}>Replace…</button>
          </div>
          <label className="row">
            <input type="checkbox" checked={comp.props.autoplay} onChange={(e) => onChange({ ...comp, props: { ...comp.props, autoplay: e.target.checked } }, `${comp.id}:autoplay`)} />
            Start playing when it appears
          </label>
          <label className="row">
            <input type="checkbox" checked={comp.props.loop} onChange={(e) => onChange({ ...comp, props: { ...comp.props, loop: e.target.checked } }, `${comp.id}:loop`)} />
            Loop
          </label>
          <label className="row">
            <input type="checkbox" checked={comp.props.muted} onChange={(e) => onChange({ ...comp, props: { ...comp.props, muted: e.target.checked } }, `${comp.id}:muted`)} />
            Mute sound
          </label>
          <div className="grid2">
            <label>
              Start at (seconds)
              <input
                type="number"
                min={0}
                step={0.1}
                value={comp.props.start}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, start: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:start`)}
              />
            </label>
            <label>
              Stop at (seconds)
              <input
                type="number"
                min={0}
                step={0.1}
                placeholder="end"
                value={comp.props.end ?? ''}
                onChange={(e) =>
                  onChange({ ...comp, props: { ...comp.props, end: e.target.value.trim() === '' ? null : Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:end`)
                }
              />
            </label>
          </div>
          <label>
            Playback controls when presenting
            <select
              value={comp.props.controls}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, controls: e.target.value as typeof comp.props.controls } }, `${comp.id}:controls`)}
            >
              <option value="hover">Show when the mouse is over the video</option>
              <option value="always">Always show</option>
              <option value="none">Hide</option>
            </select>
          </label>
          <label>
            Fill
            <select value={comp.props.fit} onChange={(e) => onChange({ ...comp, props: { ...comp.props, fit: e.target.value as typeof comp.props.fit } }, `${comp.id}:fit`)}>
              {FIT_OPTIONS}
            </select>
          </label>
          <label>
            Rounded corners
            <input
              type="number"
              min={0}
              value={comp.props.radius}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, radius: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:radius`)}
            />
          </label>
          <p className="hint">When presenting, click the video to play or pause it. Leave "Stop at" empty to play to the end.</p>
        </section>
      ) : (
        <section>
          <h3>Text</h3>
          <p className="hint">Double-click the text on the slide to edit it. Use the toolbar for font, size and alignment.</p>
        </section>
      )}

      <section>
        <h3>Animation</h3>
        <label>
          Appear
          <select
            value={comp.step}
            onChange={(e) => onChange({ ...comp, step: Number(e.target.value) }, `${comp.id}:step`)}
          >
            <option value={0}>With the slide</option>
            {clicks.map((n) => (
              <option key={n} value={n}>
                On click {n}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section>
        <h3>Position and size</h3>
        <div className="grid2">
          {(
            [
              ['x', 'X'],
              ['y', 'Y'],
              ['w', 'Width'],
              ['h', 'Height']
            ] as const
          ).map(([k, label]) => (
            <label key={k}>
              {label}
              <input type="number" value={bounds[k]} onChange={(e) => setLayout(k, e.target.value)} />
            </label>
          ))}
        </div>
        <p className="hint">In slide pixels. The slide is 1920 × 1080.</p>
      </section>
    </div>
  )
}

/** Shown when nothing is selected: presentation-wide settings. */
export function DeckPanel(props: { deck: Deck; onChange: (d: Deck, key: string) => void }): React.JSX.Element {
  const { deck, onChange } = props
  return (
    <div className="inspector">
      <section>
        <h3>Presentation</h3>
        <label>
          Title
          <input type="text" value={deck.title} onChange={(e) => onChange({ ...deck, title: e.target.value }, 'deck:title')} />
        </label>
        <label className="row">
          <input type="checkbox" checked={deck.slideNumbers} onChange={(e) => onChange({ ...deck, slideNumbers: e.target.checked }, 'deck:numbers')} />
          Show slide numbers
        </label>
      </section>
      <section>
        <h3>Tips</h3>
        <ul className="tips">
          <li>Click an object to select it, drag to move, drag a handle to resize.</li>
          <li>Double-click text to edit it.</li>
          <li>Drag pictures and videos in from a folder, or paste a screenshot with Ctrl+V.</li>
          <li>Right-click a slide or an object for more actions.</li>
          <li>
            <kbd>F5</kbd> presents from the first slide, <kbd>Shift</kbd>+<kbd>F5</kbd> from the current one.
          </li>
        </ul>
      </section>
    </div>
  )
}
