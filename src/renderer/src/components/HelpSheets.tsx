import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { searchShortcuts } from '@core/shortcuts'
import { Button, Dialog, Toggle } from '../ui'
import type { AboutInfo } from '../env'
import { AppMark } from './Home'
import './help-sheets.css'

/** One key, drawn as a key cap. "Ctrl+Shift+]" becomes three caps. Gestures ("Double-click") are plain words. */
function Keys({ text }: { text: string }): React.JSX.Element {
  const parts = /^(Ctrl|Shift|Alt)\+|^[A-Z0-9.[\]?]$|^F\d+$|^(Left|Right|Up|Down|Esc|Enter|Delete|Backspace|PageUp|PageDown|Home|End|Space|ContextMenu)$/.test(text) ? text.split(/\+(?=.)/) : null
  if (!parts) return <span className="keys-words">{text}</span>
  return (
    <span className="keys">
      {parts.map((p, i) => (
        <kbd key={i}>{p === 'ContextMenu' ? 'Menu key' : p}</kbd>
      ))}
    </span>
  )
}

/** Help > Keyboard Shortcuts (F1). Made from the same table the key handlers use (core/shortcuts.ts). */
export function ShortcutsSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const groups = useMemo(() => searchShortcuts(query), [query])
  return (
    <Dialog title="Keyboard shortcuts" className="help-sheet" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <input className="help-search" type="search" placeholder="Search shortcuts" aria-label="Search shortcuts" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="help-groups" data-testid="shortcut-groups">
        <div className="help-cols">
        {groups.length === 0 && <p className="help-none">No shortcut matches "{query}".</p>}
        {groups.map((g) => (
          <section key={g.group} className="help-group">
            <h3>{g.group}</h3>
            <dl>
              {g.items.map((sc) => (
                <div key={sc.id} className="help-row" data-shortcut={sc.id}>
                  <dt>{sc.label}</dt>
                  <dd>
                    {sc.keys.map((k, i) => (
                      <span key={k} className="help-alt">
                        {i > 0 && <span className="help-or">or</span>}
                        <Keys text={k} />
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        </div>
      </div>
    </Dialog>
  )
}

/** Help > About SciStage: the version and the licences of everything that ships inside it. */
export function AboutSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [info, setInfo] = useState<AboutInfo | null>(null)
  const [text, setText] = useState<{ title: string; body: string } | null>(null)
  const textRef = useRef<HTMLPreElement>(null)
  useEffect(() => {
    void window.scistage.aboutInfo().then(setInfo)
  }, [])
  /** "Download updates automatically", null until the main process has said. */
  const [autoUpdate, setAutoUpdate] = useState<boolean | null>(null)
  useEffect(() => {
    void window.scistage.getAutoUpdate().then(setAutoUpdate)
    // The Dialog puts the keyboard on the first input, which is now this switch: About keeps it on Close, as before.
    // (This runs after the Dialog's own effect, since a child's effects run first.)
    document.querySelector<HTMLElement>('.about-sheet .ui-dialog-actions button:last-child')?.focus()
  }, [])
  const first = useRef(true)
  // A layout effect, so the keyboard is back in the dialog before anything can be pressed: with a plain effect
  // there was a moment after the text appeared when the keyboard was on the page, and Esc went to the editor.
  useLayoutEffect(() => {
    // On opening, the dialog puts the keyboard on Close itself.
    if (first.current) return void (first.current = false)
    // Braces matter: scrollTo returns a promise in current Chromium, and an effect may only return a cleanup function.
    textRef.current?.scrollTo(0, 0)
    // The button that was clicked is gone: keep the keyboard in the dialog (on the text, or on Close), so that Esc still closes it.
    ;(textRef.current ?? document.querySelector<HTMLElement>('.about-sheet .ui-dialog-actions button:last-child'))?.focus()
  }, [text])
  const show = async (title: string, which: string): Promise<void> => setText({ title, body: await window.scistage.aboutLicence(which) })
  return (
    <Dialog
      title="About SciStage"
      className="help-sheet about-sheet"
      onClose={onClose}
      actions={
        <>
          {text && <Button onClick={() => setText(null)}>Back</Button>}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      {text ? (
        <div className="about-text">
          <h3>{text.title}</h3>
          <pre ref={textRef} tabIndex={0}>
            {text.body}
          </pre>
        </div>
      ) : (
        <>
          <div className="about-head">
            <AppMark size={40} />
            <div>
              <p className="about-version">Version {info?.version ?? '…'}</p>
              <p>A desktop studio for interactive scientific presentations. Free and open source under the Apache 2.0 licence.</p>
              <p className="about-tech">{info ? `Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}` : ''}</p>
            </div>
          </div>
          <div className="about-updates">
            <Toggle checked={autoUpdate ?? true} disabled={autoUpdate === null} onChange={(v) => void window.scistage.setAutoUpdate(v).then(setAutoUpdate)}>
              Download updates automatically
            </Toggle>
            <p className="about-hint">SciStage installs them when you quit.</p>
          </div>
          <h3>Fonts and icons</h3>
          <ul className="about-list">
            {info?.assets.map((a) => (
              <li key={a.file}>
                <span className="about-name">{a.name}</span>
                <span className="about-what">{a.what}</span>
                <button type="button" className="about-licence" onClick={() => void show(`${a.name} (${a.licence})`, a.file)}>
                  {a.licence}
                </button>
              </li>
            ))}
          </ul>
          <h3>Libraries</h3>
          <p className="about-note">
            {info ? `${info.libraries.length} open source packages ship inside SciStage.` : ''}{' '}
            <button type="button" className="about-licence" onClick={() => void show('Licences of the libraries', 'libraries')}>
              Show all licence texts
            </button>
            {info?.chromiumNotices && (
              <>
                {' · '}
                <button type="button" className="about-licence" onClick={() => window.scistage.openChromiumNotices()}>
                  Chromium licences
                </button>
              </>
            )}
          </p>
          <ul className="about-list about-libraries">
            {info?.libraries.map((l) => (
              <li key={l.name}>
                <span className="about-name">{l.name}</span>
                <span className="about-what">{l.version}</span>
                <span className="about-tag">{l.licence}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  )
}
