import { isExternalLink } from '../core/links'
import type { Deck } from '../core/schema'

/**
 * Which links Claude's commands may put on a slide (W15.3): a web page, an e-mail address, or a slide of this
 * presentation ("#" and the slide's id), the same three the link field offers a person.
 *
 * The rule refuses a new wish only. A link the presentation already holds (an older file, an import) is never a
 * reason to refuse: duplicating, pasting, grouping or moving what carries it goes on working.
 */
export const allowedLink = (link: string): boolean => link.startsWith('#') || isExternalLink(link)

/** Every link on words, anywhere under `value`: rich text keeps them as `link` on a run of text. */
function linksIn(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) linksIn(v, out)
    return
  }
  if (value === null || typeof value !== 'object') return
  const o = value as Record<string, unknown>
  if (Array.isArray(o['runs'])) for (const r of o['runs']) if (r !== null && typeof r === 'object' && typeof (r as { link?: unknown }).link === 'string') out.add((r as { link: string }).link)
  for (const v of Object.values(o)) linksIn(v, out)
}

/**
 * Links outside the rule that `after` has and `original` did not, looking only at the slides that differ from
 * `before` (unchanged slides keep their object identity). `original` is the presentation before the whole batch.
 */
export function newRefusedLinks(original: Deck, before: Deck, after: Deck): string[] {
  const old = new Map(before.slides.map((s) => [s.id, s]))
  const found = new Set<string>()
  for (const s of after.slides) if (old.get(s.id) !== s) linksIn(s, found)
  const bad = [...found].filter((l) => !allowedLink(l))
  if (bad.length === 0) return []
  const had = new Set<string>()
  linksIn(original.slides, had)
  return bad.filter((l) => !had.has(l))
}

export const refusedLinkText = (link: string): string =>
  `A link can go to a web page (http or https), an e-mail address (mailto:) or a slide of this presentation ("#" and the slide's id). "${link.slice(0, 80)}" is none of these.`
