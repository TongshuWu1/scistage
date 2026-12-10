import { useEffect, useRef, useState } from 'react'
import { saveNews, type SaveShown } from '@core/saveNews'
import { UNTITLED } from '@core/library'
import { AiChip } from '../../ai/Ai'
import { Check, CircleDot, Lock, LoaderCircle } from 'lucide-react'
import { AppMark } from '../../components/Home'
import { SavedVersion } from '../../components/Versions'
import { keyOf } from '@core/shortcuts'
import { IconPlay } from '../../components/Icons'
import { Button, Chip, Icon, Tooltip } from '../../ui'
import type { AppCtx } from '../../app/useApp'
import { STUDIO_IN_EDITOR } from '../../features'

/** The workspaces of the editor: Edit (the slides) and the Animation Studio (spec A4c), switched in the middle of the top bar. */
export type Workspace = 'slides' | 'studio'

/** The bar at the very top: Home, the title, the AI chip, the save chip and Present. */
export function TopBar({ c, workspace }: { c: AppCtx; workspace: Workspace }): React.JSX.Element {
  const {
    ai, auto, commitTitle, deck, goHome, index, justSaved, latest, pres, present, preview, renaming, saveState, setAiDialog, setAsk,
    setJustSaved, setRenaming, toggleVersions, versionDeck, versionsOpen
  } = c
  // What the screen reader was last told about saving, kept until there is something new to say.
  const [saySave, setSaySave] = useState('')
  const saveBad = useRef(false)
  const shown: SaveShown = pres?.readOnly ? 'readOnly' : saveState
  useEffect(() => {
    const r = saveNews(shown, saveBad.current)
    saveBad.current = r.bad
    if (r.say !== null) setSaySave(r.say)
  }, [shown])
  const unsaved = saveState === 'failed' || saveState === 'outside' || (!!pres?.readOnly && deck !== auto.current.saved)
  return (
    <div className="topbar">
      <Tooltip text="Home" shortcut={keyOf('home')}>
        <button type="button" className="home-link" aria-label="Home" onClick={goHome}>
          <AppMark />
        </button>
      </Tooltip>
      {renaming !== null ? (
        <input
          className="deck-title-edit"
          aria-label="Presentation name"
          autoFocus
          defaultValue={renaming}
          maxLength={80}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => commitTitle(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.currentTarget.value = deck.title
              e.currentTarget.blur()
            }
          }}
        />
      ) : (
        <button type="button" className="deck-title" title={pres?.readOnly || preview ? deck.title : 'Rename'} disabled={!!pres?.readOnly || !!preview} onClick={() => setRenaming(deck.title)}>
          {deck.title || UNTITLED}
        </button>
      )}
      {pres?.parent && <span className="deck-folder">{pres.parent}</span>}
      <div className="center">
        {STUDIO_IN_EDITOR && (
          <div className="ws-switch" role="tablist" aria-label="Workspace">
            <button type="button" role="tab" aria-selected={workspace === 'slides'} disabled={!!preview} onClick={() => workspace !== 'slides' && c.leaveStudio()}>
              Edit
            </button>
            <button type="button" role="tab" aria-selected={workspace === 'studio'} disabled={!!preview} title={preview ? 'Back to the current version first' : undefined} onClick={() => workspace !== 'studio' && c.openStudio('switch')}>
              Animation Studio
            </button>
          </div>
        )}
      </div>
      <div className="right">
        <AiChip ai={ai} onActivity={() => setAiDialog('activity')} onSettings={() => setAiDialog('connect')} />
        {/* Screen readers hear what needs the person about saving (UI audit K6, core/saveNews); the chip below is what everyone else sees. */}
        <span className="sr-only" role="status" data-save-live>
          {saySave}
        </span>
        {pres?.readOnly ? (
          <Chip tone="warning" icon={<Icon of={Lock} size={14} />} title={pres.folder}>
            {unsaved ? 'Read-only · changes not saved' : 'Read-only'}
          </Chip>
        ) : saveState === 'failed' || saveState === 'outside' ? (
          <button type="button" className="chip-button" title="Why?" onClick={() => saveState === 'failed' && setAsk({ kind: 'notSaved' })}>
            <Chip tone="warning" icon={<Icon of={CircleDot} size={14} />}>
              Not saved
            </Chip>
          </button>
        ) : (
          <span className="chip-anchor">
            <button type="button" className="chip-button" title="Versions" aria-expanded={versionsOpen} onClick={toggleVersions}>
              {preview ? (
                <Chip icon={<Icon of={Lock} size={14} />}>Viewing {preview.entry.kind === 'manual' ? `V${preview.entry.n}` : 'an automatic version'}</Chip>
              ) : (
                <Chip tone={saveState === 'saving' ? 'info' : 'success'} icon={<Icon of={saveState === 'saving' ? LoaderCircle : Check} size={14} />} title={pres?.folder}>
                  {latest === null ? (saveState === 'saving' ? 'Saving…' : 'Saved') : `V${latest}${deck !== versionDeck ? ' · edited' : ''}`}
                </Chip>
              )}
            </button>
            {justSaved && <SavedVersion key={justSaved.file} n={justSaved.n} file={justSaved.file} onClose={() => setJustSaved(null)} />}
          </span>
        )}
        <Button variant="primary" size={32} icon={<IconPlay />} tooltip="Present from this slide" shortcut={keyOf('presentCurrent')} onClick={() => present(index)}>
          Present
        </Button>
      </div>
    </div>
  )
}
