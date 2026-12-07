// The opt-in suite's real decks (npm run e2e:decks). They are not in the repository, so each comes from an env
// variable; a test whose deck is not set prints why and passes, so the suite runs anywhere.
//   SCISTAGE_RL_DECK=/path/to/robots-learning-slide.html     Tony's RL lecture (31 slides)
//   SCISTAGE_SAMPLE_DECKS=/path/to/samples                    the import study's decks: a-reveal.html,
//                                                              b-artifact.html, c-tailwind.html, d-fixed-stage.html
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const SAMPLES = ['a-reveal.html', 'b-artifact.html', 'c-tailwind.html', 'd-fixed-stage.html']

function skip(name, why) {
  console.log(`${name}: skipped, ${why}`)
  process.exit(0)
}

/** The RL deck's path, or the test is skipped. */
export function rlDeck(name) {
  const p = process.env.SCISTAGE_RL_DECK
  if (!p) skip(name, 'set SCISTAGE_RL_DECK=/path/to/robots-learning-slide.html to run it')
  if (!existsSync(p)) skip(name, `SCISTAGE_RL_DECK points at a missing file: ${p}`)
  return p
}

/** The RL deck and the sample decks that are set, at least one, or the test is skipped. */
export function allDecks(name) {
  const out = []
  if (process.env.SCISTAGE_RL_DECK && existsSync(process.env.SCISTAGE_RL_DECK)) out.push(process.env.SCISTAGE_RL_DECK)
  const dir = process.env.SCISTAGE_SAMPLE_DECKS
  if (dir) for (const f of SAMPLES) if (existsSync(join(dir, f))) out.push(join(dir, f))
  if (out.length === 0) skip(name, 'set SCISTAGE_RL_DECK and/or SCISTAGE_SAMPLE_DECKS to run it')
  return out
}
