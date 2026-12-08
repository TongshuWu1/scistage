import { useMemo, useState } from 'react'
import type { Intent, PresentState } from '@core/present'
import type { Deck } from '@core/schema'
import { describeRemoved, sanitizeSkin, SKIN_TEMPLATES } from '@core/skin'
import { applyIntent } from '@core/present'
import { Button, Dialog, Select } from '../ui'
import { CustomControls } from './CustomControls'
import { Stage } from './Stage'

/**
 * "Custom…": the deck's own controls, written as HTML and CSS. The preview shows the open slide
 * with the skin over it and can be clicked through. Save is one undo step.
 */
export function SkinDialog({ deck, slide, onSave, onClose }: { deck: Deck; slide: number; onSave: (skin: { html: string; css: string }) => void; onClose: () => void }): React.JSX.Element {
  const start = deck.controls.custom ?? SKIN_TEMPLATES.bar
  const [html, setHtml] = useState(start.html)
  const [css, setCss] = useState(start.css)
  const [at, setAt] = useState<PresentState>({ slide, step: 0, black: null })
  const clean = useMemo(() => sanitizeSkin({ html, css }), [html, css])
  const problems = describeRemoved(clean.removed)
  const previewDeck: Deck = { ...deck, controls: { ...deck.controls, style: 'custom', custom: { html, css } } }
  const send = (intent: Intent): void => setAt((s) => applyIntent(previewDeck, s, intent))
  // Closing with changed code asks first (Cancel, Esc, a press beside the dialog): typed code is never lost silently.
  const changed = html !== start.html || css !== start.css
  const [asking, setAsking] = useState(false)
  const leave = (): void => (changed ? setAsking(true) : onClose())
  const code = (label: string, value: string, set: (v: string) => void): React.JSX.Element => (
    <label className="skin-code">
      <span>{label}</span>
      {/* Keys typed here stay here. Tab moves on (round inside the dialog). Esc leaves the box for the dialog but does
          not close it, so typed code is never lost to one Esc; a second Esc, on the dialog, closes it. */}
      <textarea aria-label={label} spellCheck={false} value={value} onChange={(e) => set(e.target.value)} onKeyDown={(e) => {
          if (e.key === 'Tab') return
          e.stopPropagation()
          if (e.key === 'Escape') e.currentTarget.closest<HTMLElement>('[role=dialog]')?.focus()
        }}
      />
    </label>
  )
  return (
    <Dialog
      wide
      title="Custom controls"
      onClose={leave}
      actions={
        <>
          <Button onClick={leave}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() =>
              // What was taken out stays out of the file; a skin with nothing to take out is kept exactly as typed.
              onSave(problems.length > 0 ? { html: clean.html, css: clean.css } : { html, css })
            }
          >
            Save
          </Button>
        </>
      }
    >
      {asking && (
        <Dialog
          title="Discard your changes to the controls?"
          onClose={() => setAsking(false)}
          actions={
            <>
              <Button variant="danger" onClick={onClose}>
                Discard changes
              </Button>
              <Button variant="primary" onClick={() => setAsking(false)}>
                Keep editing
              </Button>
            </>
          }
        >
          <p>Your changes to the HTML and CSS are not saved yet. Discarding them cannot be undone.</p>
        </Dialog>
      )}
      <div className="skin-dialog">
        <div className="skin-edit">
          <div className="skin-start">
            <Select
              aria-label="Start from"
              value=""
              onChange={(e) => {
                const t = SKIN_TEMPLATES[e.target.value as keyof typeof SKIN_TEMPLATES]
                if (!t) return
                setHtml(t.html)
                setCss(t.css)
              }}
            >
              <option value="" disabled>
                Start from…
              </option>
              {Object.entries(SKIN_TEMPLATES).map(([k, t]) => (
                <option key={k} value={k}>
                  {t.label}
                </option>
              ))}
            </Select>
            <span className="skin-help">
              No scripts. Use <code>data-action="next"</code> (prev, first, last, notes, fullscreen, goto + data-slide) and <code>data-show="count"</code> (slide, total, section, title, sections).
            </span>
          </div>
          {code('HTML', html, setHtml)}
          {code('CSS', css, setCss)}
        </div>
        <div className="skin-side">
          <div className="skin-preview" aria-label="Preview">
            <Stage deck={deck} slide={deck.slides[at.slide] ?? deck.slides[0]!} number={at.slide + 1} step={null} />
            <CustomControls deck={previewDeck} state={at} send={send} shown keep={{}} />
          </div>
          <div className="skin-preview-caption">
            Preview of slide {at.slide + 1} of {deck.slides.length}. Its controls work here.
          </div>
          {problems.length > 0 && (
            <ul className="skin-removed" role="status">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  )
}
