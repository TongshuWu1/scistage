import { useApp } from './app/useApp'
import { ShowMode } from './modes/ShowMode'
import { HomeMode } from './modes/HomeMode'
import { EditorMode } from './modes/EditorMode'

/**
 * The window: Home or one presentation, and the slide show while one runs. Every hook lives in useApp (src/app),
 * in the order it always ran, so switching between Home, the editor and the show never resets what is open.
 */
export function App(): React.JSX.Element {
  const c = useApp()

  // ---- presenting ----------------------------------------------------------
  if (c.show) return <ShowMode c={c} show={c.show} />

  if (c.starting) return <div className="app" />
  if (c.view === 'home') return <HomeMode c={c} />
  return <EditorMode c={c} />
}
