/**
 * Alt during a drag on the stage (spec I 4: Alt+drag places an object freely). On Windows, pressing and
 * releasing Alt alone moves focus to the menu bar, so an Alt-drag would end with the File menu focused.
 * The page says when a drag starts and ends; the Alt key-up that belongs to a drag is swallowed in
 * 'before-input-event', which keeps it from the menu. Alt is usually let go after the drop, so the guard
 * remembers that Alt was used until its key-up comes.
 */
export interface AltInput {
  type: string
  key: string
}

export function altGuard(): { setDragging: (on: boolean) => void; swallow: (input: AltInput) => boolean } {
  let dragging = false
  let altDown = false
  let owed = false
  return {
    setDragging(on) {
      dragging = on
      if (on && altDown) owed = true
    },
    swallow(input) {
      if (input.key !== 'Alt') return false
      if (input.type === 'keyDown') {
        altDown = true
        if (dragging) owed = true
        return false
      }
      if (input.type !== 'keyUp') return false
      altDown = false
      const eat = dragging || owed
      owed = false
      return eat
    }
  }
}
