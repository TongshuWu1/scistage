// The round trip (e2e/roundtrip.e2e.mjs) on the RL deck too: export as one file and as a folder, re-import unchanged
// and after a scripted edit.
import { rlDeck } from './decks.mjs'
process.env.SCISTAGE_ROUNDTRIP_DECK = rlDeck('RL round trip')
await import('../roundtrip.e2e.mjs')
