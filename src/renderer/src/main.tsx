import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
// The slide fonts ship inside the app (SIL Open Font License) and are never fetched from the network.
import '@fontsource-variable/source-sans-3/wght.css'
import '@fontsource-variable/source-sans-3/wght-italic.css'
import '@fontsource-variable/source-serif-4/wght.css'
import '@fontsource-variable/source-serif-4/wght-italic.css'
import '@fontsource-variable/source-code-pro/wght.css'
import '@fontsource-variable/source-code-pro/wght-italic.css'
// The interface's own font and the wordmark font, also from local files only.
import '@fontsource-variable/inter/wght.css'
import '@fontsource/space-grotesk/latin-700.css'
import './theme/tokens.css'
import './theme/deck.css'
import './stage.css'
import './app.css'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { PresentWindow } from './components/Present'
import { PrintWindow } from './components/Print'
import { Gallery } from './components/Gallery'
import { AssetUrlContext } from './components/Theme'
import { assetUrl } from './mediaTools'
import katex from 'katex'
import { setLatexCheck } from '@core/textFind'

// text.replace leaves out a change that would stop an equation from drawing (KaTeX lives here, not in core).
setLatexCheck((tex) => {
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: true, trust: false })
    return null
  } catch (e) {
    return (e as Error).message
  }
})

// Extra slide show windows (the audience screen, the presenter window) load this page with ?mode=…,
// and so does the unseen window that draws the pages for PDF and PNG export (?mode=print).
const mode = new URLSearchParams(location.search).get('mode')
const extra = mode === 'audience' || mode === 'presenter'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AssetUrlContext.Provider value={assetUrl}>{mode === 'gallery' ? <Gallery /> : mode === 'print' ? <PrintWindow /> : extra ? <PresentWindow /> : <ErrorBoundary><App /></ErrorBoundary>}</AssetUrlContext.Provider>
  </StrictMode>
)
