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
import './styles.css'
import { App } from './App'
import { PresentWindow } from './components/Present'
import { AssetUrlContext } from './components/Theme'
import { assetUrl } from './mediaTools'

// Extra slide show windows (the audience screen, the presenter window) load this page with ?mode=…
const mode = new URLSearchParams(location.search).get('mode')
const extra = mode === 'audience' || mode === 'presenter'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AssetUrlContext.Provider value={assetUrl}>{extra ? <PresentWindow /> : <App />}</AssetUrlContext.Provider>
  </StrictMode>
)
