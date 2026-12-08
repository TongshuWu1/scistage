import { useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

const KEY = 'scistage.notesHeight'
const OPEN_KEY = 'scistage.notesOpen'
const PLACEHOLDER = 'Click to write speaker notes. Only you see them.'
const MIN = 44
const startHeight = (): number => {
  const n = Number(localStorage.getItem(KEY))
  return Number.isFinite(n) && n >= MIN ? n : 96
}

/** The ▴/▾ choice per presentation: true open, false one line, null = open only while there are notes or the box has the keyboard. */
function readChoice(doc: string): boolean | null {
  try {
    const all = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}') as Record<string, unknown>
    const v = all[doc]
    return typeof v === 'boolean' ? v : null
  } catch {
    return null
  }
}
function saveChoice(doc: string, open: boolean): void {
  try {
    const all = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}') as Record<string, unknown>
    delete all[doc]
    // The newest last; keep the 200 most recent presentations.
    localStorage.setItem(OPEN_KEY, JSON.stringify(Object.fromEntries([...Object.entries(all), [doc, open]].slice(-200))))
  } catch {
    // Forgetting the choice is harmless.
  }
}

/**
 * Speaker notes for the current slide, under the slide as in PowerPoint (W6). One 30 px line while the slide has
 * no notes and the box does not have the keyboard; it opens to the remembered height on a click, on focus, or
 * when the slide has notes. ▴/▾ opens or folds it for this presentation. Drag the top edge to resize it.
 */
export function NotesPane({ value, onChange, doc }: { value: string; onChange: (notes: string) => void; /** Which presentation, for the ▴/▾ choice. */ doc: string }): React.JSX.Element {
  const [height, setHeight] = useState(startHeight)
  const [focused, setFocused] = useState(false)
  const [choice, setChoice] = useState<{ doc: string; open: boolean | null }>(() => ({ doc, open: readChoice(doc) }))
  if (choice.doc !== doc) setChoice({ doc, open: readChoice(doc) })
  const open = focused || (choice.open ?? value.trim() !== '')
  const box = useRef<HTMLTextAreaElement>(null)
  const drag = useRef<{ y: number; h: number } | null>(null)
  const clamp = (h: number): number => Math.max(MIN, Math.min(Math.round(window.innerHeight * 0.5), h))
  const toggle = (): void => {
    const next = !open
    setChoice({ doc, open: next })
    saveChoice(doc, next)
    if (next) requestAnimationFrame(() => box.current?.focus())
    else box.current?.blur()
  }
  return (
    <div className={'notes-pane' + (open ? '' : ' folded')} style={open ? { height } : undefined} data-open={open}>
      {open && (
        <div
          className="notes-grip"
          title="Drag to resize the notes"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { y: e.clientY, h: height }
          }}
          onPointerMove={(e) => {
            if (drag.current) setHeight(clamp(drag.current.h + drag.current.y - e.clientY))
          }}
          onPointerUp={() => {
            if (!drag.current) return
            drag.current = null
            try {
              localStorage.setItem(KEY, String(height))
            } catch {
              // Forgetting the height is harmless.
            }
          }}
        />
      )}
      <div className="notes-body">
        <span className="notes-label" aria-hidden="true" onClick={() => box.current?.focus()}>
          Notes
        </span>
        <div className="notes-field">
          {/* Folded, the line is drawn by a span: a textarea cannot end its line with an ellipsis. */}
          {!open && (
            <span className={'notes-line' + (value.trim() === '' ? ' empty' : '')} aria-hidden="true">
              {value.trim() === '' ? PLACEHOLDER : value.trim().split('\n')[0]}
            </span>
          )}
          <textarea
            ref={box}
            aria-label="Speaker notes"
            placeholder={PLACEHOLDER}
            spellCheck
            value={value}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
        <button type="button" className="notes-toggle" aria-label={open ? 'Fold the notes to one line' : 'Open the notes'} aria-expanded={open} title={open ? 'Fold the notes to one line' : 'Open the notes'} onMouseDown={(e) => e.preventDefault()} onClick={toggle}>
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
        </button>
      </div>
    </div>
  )
}
