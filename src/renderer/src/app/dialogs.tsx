import { AiActivityDialog, AiConnectDialog, AiConsentDialog, AiTrayReturn } from '../ai/Ai'
import { AboutSheet, ShortcutsSheet } from '../components/HelpSheets'
import { ImportHtml } from '../components/ImportHtml'
import { Button, Dialog } from '../ui'
import type { AppCtx } from './useApp'

/** The dialogs, sheets and import dialog that Home and the editor share. */
export function sharedDialogs(c: AppCtx) {
  const { ai, aiDialog, ask, auto, importing, live, openListed, pres, saveCopy, saveDetail, saveError, setAiDialog, setAsk, setImporting, setSheet, sheet } = c
  const importDialog = importing && <ImportHtml key={importing.id} job={importing} onClose={() => setImporting(null)} />
  const sheets = sheet === 'shortcuts' ? <ShortcutsSheet onClose={() => setSheet(null)} /> : sheet === 'about' ? <AboutSheet onClose={() => setSheet(null)} /> : null
  const dialogs = ask && (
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
