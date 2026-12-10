import { useEffect } from 'react'
import { sectionAt } from '@core/controls'
import { useAppState } from './useAppState'
import { useDocument } from './useDocument'
import { useAutosave } from './useAutosave'
import { useVersions } from './useVersions'
import { useFileActions } from './useFileActions'
import { useEditActions } from './useEditActions'
import { useMenus } from './useMenus'
import { useRightPress } from './useRightPress'
import { useStudio } from '../studio/useStudio'

/** Every hook of the window, in the order they ran when they were all in App.tsx. */
export function useApp() {
  const s = useAppState()
  const d = { ...s, ...useDocument(s) }
  const a = { ...d, ...useAutosave(d) }
  const v = { ...a, ...useVersions(a) }
  const f = { ...v, ...useFileActions(v) }
  const e0 = { ...f, ...useEditActions(f) }
  const e = { ...e0, ...useStudio(e0) }
  const m = { ...e, ...useMenus(e) }
  const c = { ...m, ...useRightPress(m) }
  const { deck, folded, index, setFolded } = c
  // Going to a slide inside a folded section (arrow keys, undo, a link) unfolds that section.
  const openSection = sectionAt(deck, index)
  const openSectionId = openSection ? deck.slides[openSection.start]!.id : null
  useEffect(() => {
    if (openSectionId && folded.has(openSectionId)) setFolded((f) => { const n = new Set(f); n.delete(openSectionId); return n })
  }, [openSectionId, folded])

  return c
}

export type AppCtx = ReturnType<typeof useApp>
