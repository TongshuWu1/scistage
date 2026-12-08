import { ThemeContext } from '../components/Theme'
import type { PresentBroadcast } from '../env'
import { AudienceView, PresenterView, hasCode } from '../components/Present'
import type { AppCtx } from '../app/useApp'

/** The slide show in this window: the audience view (one screen) or the presenter view. */
export function ShowMode({ c, show }: { c: AppCtx; show: PresentBroadcast }): React.JSX.Element {
  const { deck, presentDigits, sendIntent, showCode } = c
  return (
    <ThemeContext.Provider value={deck.theme}>
      {show.role === 'audience' ? (
        // The notice that code runs (spec I 7.3): here only with no presenter view open, as a chip in the controls.
        <AudienceView deck={deck} state={show.state} send={sendIntent} digits={presentDigits} code={showCode} codeNotice={!show.presenterWindow} />
      ) : (
        <PresenterView deck={deck} state={show.state} send={sendIntent} digits={presentDigits} codeErrors={show.codeErrors} codeNotice={hasCode(deck)} />
      )}
    </ThemeContext.Provider>
  )
}
