import { useRef, useState } from 'react'

const KEY = 'scistage.notesHeight'
const MIN = 44
const startHeight = (): number => {
  const n = Number(localStorage.getItem(KEY))
  return Number.isFinite(n) && n >= MIN ? n : 96
}

/** Speaker notes for the current slide, under the slide as in PowerPoint. Drag the top edge to resize. */
export function NotesPane({ value, onChange }: { value: string; onChange: (notes: string) => void }): React.JSX.Element {
  const [height, setHeight] = useState(startHeight)
  const drag = useRef<{ y: number; h: number } | null>(null)
  const clamp = (h: number): number => Math.max(MIN, Math.min(Math.round(window.innerHeight * 0.5), h))
  return (
    <div className="notes-pane" style={{ height }}>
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
      <textarea aria-label="Speaker notes" placeholder="Click to add speaker notes. Only you see them, in the presenter view." spellCheck value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}
