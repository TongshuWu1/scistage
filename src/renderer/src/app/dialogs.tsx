import { AiActivityDialog, AiConnectDialog, AiConsentDialog, AiTrayReturn } from '../ai/Ai'
import { AboutSheet, ShortcutsSheet } from '../components/HelpSheets'
import { ImportHtml } from '../components/ImportHtml'
import { Button, Dialog } from '../ui'
import { dateAndTime } from './shared'
import type { AppCtx } from './useApp'

/** The dialogs, sheets and import dialog that Home and the editor share. */
export function sharedDialogs(c: AppCtx) {
  const { ai, aiDialog, ask, auto, damaged, importing, live, openListed, pres, saveCopy, saveDetail, saveError, setAiDialog, setAsk, setDamaged, setImporting, setSheet, sheet, recoverDamaged, opening } = c
  const importDialog = importing && <ImportHtml key={importing.id} job={importing} onClose={() => setImporting(null)} />
  const sheets = sheet === 'shortcuts' ? <ShortcutsSheet onClose={() => setSheet(null)} /> : sheet === 'about' ? <AboutSheet onClose={() => setSheet(null)} /> : null
  // A presentation whose file is damaged (W9.4): what happened, and the newest version that opens, if one was kept.
  const offer = damaged?.version && damaged.canWrite
  const damagedDialog = damaged && (
    <Dialog
      title={`“${damaged.name}” could not be opened`}
      className="damaged-dialog"
      onClose={() => setDamaged(null)}
      actions={
        <>
          <Button onClick={() => void window.scistage.showDamaged(damaged.path)}>Show in folder</Button>
          <Button variant={offer ? undefined : 'primary'} onClick={() => setDamaged(null)}>
            Close
          </Button>
          {offer && (
            <Button variant="primary" disabled={opening} onClick={() => recoverDamaged(damaged)}>
              Open that version
            </Button>
          )}
        </>
      }
    >
      <p>
        {damaged.kind === 'json' ? 'Its file is damaged, so SciStage cannot read it.' : 'Its file is not in a form this version of SciStage can read.'} The file was not changed.
      </p>
      {damaged.version && (
        <p>
          SciStage kept earlier versions. The newest is from {dateAndTime(damaged.version.at)} ({damaged.version.kind === 'manual' ? `V${damaged.version.n}` : 'an automatic version'}). Changes made after that are not in it.
        </p>
      )}
      {damaged.version && damaged.modified && <p>The damaged file was last saved on {dateAndTime(damaged.modified)}.</p>}
      {damaged.version && !damaged.canWrite && (
        <p>This folder cannot be written to, so SciStage cannot bring that version back here. Copy the presentation’s folder to a place you can write to, and open it there.</p>
      )}
      {damaged.error && (
        <p className="damaged-error" role="alert">
          {damaged.error}
        </p>
      )}
      <details className="save-details">
        <summary>Details</summary>
        <code>{damaged.detail}</code>
      </details>
    </Dialog>
  )
  const askDialog = ask && (
    <Dialog
      title={ask.kind === 'copied' ? 'Copy saved' : ask.kind === 'leave' ? 'Your latest changes aren’t saved' : 'Not saved'}
      onClose={() => setAsk(null)}
      actions={
        ask.kind === 'copied' ? (
          <>
            <Button onClick={() => setAsk(null)}>Stay here</Button>
            <Button
              variant="primary"
              onClick={() => {
                const path = ask.path
                setAsk(null)
                // The copy holds everything, so there is nothing to lose by leaving this one.
                auto.current.saved = live.current.deck
                openListed(path)
              }}
            >
              Open the copy
            </Button>
          </>
        ) : (
          <>
            <Button
              onClick={() => {
                setAsk(null)
                saveCopy(pres?.readOnly ? 'library' : 'ask')
              }}
            >
              Save a copy…
            </Button>
            {ask.kind === 'leave' && (
              <Button
                variant="danger"
                onClick={() => {
                  const go = ask.go
                  setAsk(null)
                  // Nothing more is written for this presentation.
                  auto.current.saved = live.current.deck
                  auto.current.draft = null
                  go()
                }}
              >
                Close anyway
              </Button>
            )}
            <Button variant="primary" onClick={() => setAsk(null)}>
              {ask.kind === 'leave' ? 'Keep editing' : 'OK'}
            </Button>
          </>
        )
      }
    >
      {ask.kind === 'copied' ? (
        <p>“{ask.name}” was saved. Open the copy?</p>
      ) : pres?.readOnly ? (
        <p>This presentation is read-only here, so your changes are only in this window. Save a copy to keep them.</p>
      ) : (
        <>
          <p>
            SciStage could not write the presentation’s file. {saveError} {ask.kind === 'leave' ? 'Close anyway?' : 'SciStage keeps trying. Your work stays in this window meanwhile.'}
          </p>
          {saveDetail && (
            <details className="save-details">
              <summary>Details</summary>
              <code>{saveDetail}</code>
            </details>
          )}
        </>
      )}
    </Dialog>
  )

  const dialogs = (
    <>
      {askDialog}
      {damagedDialog}
    </>
  )

  const aiDialogs = (
    <>
      {aiDialog === 'connect' ? (
        <AiConnectDialog onClose={() => setAiDialog(null)} onState={ai.setState} />
      ) : aiDialog === 'activity' ? (
        <AiActivityDialog ai={ai} onClose={() => setAiDialog(null)} />
      ) : null}
      <AiConsentDialog ai={ai} />
      <AiTrayReturn ai={ai} />
    </>
  )

  return { importDialog, sheets, dialogs, aiDialogs }
}
