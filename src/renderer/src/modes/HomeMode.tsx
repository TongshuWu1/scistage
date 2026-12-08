import { UpdateBanner } from '../components/UpdateBanner'
import { Home } from '../components/Home'
import type { AppCtx } from '../app/useApp'
import { sharedDialogs } from '../app/dialogs'

export function HomeMode({ c }: { c: AppCtx }): React.JSX.Element {
  const { homeError, importHtml, newPresentation, open, openDropped, openListed, opening, setAiDialog, setUpdate, update, version } = c
  const { dialogs, sheets, aiDialogs, importDialog } = sharedDialogs(c)
  return (
    <>
      <UpdateBanner status={update} onDismiss={() => setUpdate({ state: 'idle' })} />
      <Home version={version} busy={opening} error={homeError} onNew={newPresentation} onOpen={open} onImport={importHtml} onOpenItem={openListed} onOpenDropped={openDropped} onConnectAi={() => setAiDialog('connect')} />
      {dialogs}
      {sheets}
      {aiDialogs}
      {importDialog}
    </>
  )
}
