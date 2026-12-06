import { useEffect, useRef } from 'react'
import type { Component, Deck, Slide } from '@core/schema'
import { maxStep } from '@core/steps'

const num = (v: string, fallback: number): number => {
  const n = Number(v)
  return v.trim() !== '' && Number.isFinite(n) ? n : fallback
}

/** "Format" side panel for the selected object: content, animation, position and size. */
export function Inspector(props: {
  comp: Component
  slide: Slide
  /** Changes when the user double-clicks an equation, to move focus to the LaTeX box. */
  focusToken: number
  onChange: (c: Component, key: string) => void
}): React.JSX.Element {
  const { comp, slide, focusToken, onChange } = props
  const latexRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (focusToken > 0) {
      latexRef.current?.focus()
      latexRef.current?.select()
    }
  }, [focusToken])

  const setLayout = (key: 'x' | 'y' | 'w' | 'h', v: string): void => {
    const n = Math.round(num(v, comp.layout[key]))
    if ((key === 'w' || key === 'h') && n < 20) return
    onChange({ ...comp, layout: { ...comp.layout, [key]: n } }, `${comp.id}:layout-${key}`)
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
              <input type="number" value={comp.layout[k]} onChange={(e) => setLayout(k, e.target.value)} />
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
          <li>Right-click a slide or an object for more actions.</li>
          <li>
            <kbd>F5</kbd> presents from the first slide, <kbd>Shift</kbd>+<kbd>F5</kbd> from the current one.
          </li>
        </ul>
      </section>
    </div>
  )
}
