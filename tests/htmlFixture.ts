import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDeck, type Deck } from '@core/schema'
import { rewriteDeckCss } from '@core/css'

/**
 * A small imported HTML deck, as the importer (I2) will produce it: the slides of the "artifact deck" sample
 * in design/html-study/samples/b-artifact.html, by hand. I1 is built and tested from fixtures like this one.
 *
 * It lives in e2e/fixtures/, so the end-to-end test opens the very same presentation. html-deck.css is the
 * page's original CSS; a test checks that the deck's stylesheet is what the rewrite rules make of it.
 */

const dir = join(__dirname, '..', 'e2e', 'fixtures')
const parsed = parseDeck(readFileSync(join(dir, 'html-deck.scistage'), 'utf8'))
if (!parsed.ok) throw new Error(parsed.error)
/** The imported deck as the app would open it. */
export const htmlDeck: Deck = parsed.deck
/** The original page's CSS, before the rewrite rules. */
export const htmlDeckCss = readFileSync(join(dir, 'html-deck.css'), 'utf8').trimEnd()
/** The deck's stylesheet as the rules make it, at the deck's own size. */
export const rewrittenCss = (): string => rewriteDeckCss(htmlDeckCss, { size: htmlDeck.canvas }).css
