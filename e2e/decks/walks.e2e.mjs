// Import walks (e2e/importWalks.e2e.mjs) on RL and the four samples: one walk and two walks make the same decks.
import { delimiter } from 'node:path'
import { allDecks } from './decks.mjs'
process.env.SCISTAGE_WALK_DECKS = allDecks('import walks on real decks').join(delimiter)
await import('../importWalks.e2e.mjs')
