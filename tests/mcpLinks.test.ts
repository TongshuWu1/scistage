import { describe, expect, it } from 'vitest'
import { runCommand } from '../src/core/commands'
import { blankDeck } from '../src/core/sample'
import { isExternalLink } from '../src/core/links'
import type { Deck } from '../src/core/schema'
import { runBatch } from '../src/mcp/batch'
import { allowedLink, newRefusedLinks } from '../src/mcp/links'

const text = (link: string | undefined, word = 'word') => ({ type: 'text', layout: { x: 100, y: 100, w: 400, h: 120 }, props: { content: [{ runs: [{ text: word, ...(link === undefined ? {} : { link }) }] }], fontSize: 40 } })
const deck0 = blankDeck()
const slideId = deck0.slides[0]!.id
const add = (deck: Deck, link: string | undefined, id = slideId) => runBatch(deck, [{ id: 'objects.add', params: { slideId: id, objects: [text(link)] } }])
/** An older file: the link is in the presentation already, put there without any command. */
function withOldLink(link: string): { deck: Deck; id: string } {
  const made = add(deck0, 'https://example.org')
  if (!made.ok) throw new Error(made.error)
  const id = (made.results[0] as { ids: string[] }).ids[0]!
  const deck: Deck = JSON.parse(JSON.stringify(made.deck).replace('https://example.org', link))
  return { deck, id }
}

describe('links Claude may make (W15.3)', () => {
  it('web, mail and slide links are allowed; everything else is not', () => {
    for (const l of ['https://example.org/a?b=1', 'http://example.org', 'mailto:a@example.org', '#slide-3', 'HTTPS://EXAMPLE.ORG']) expect(allowedLink(l), l).toBe(true)
    for (const l of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'file:///C:/a.txt', 'ftp://example.org', 'www.example.org', 'vbscript:x', 'ms-settings:x', '']) expect(allowedLink(l), l).toBe(false)
    expect(isExternalLink('#slide-3')).toBe(false)
  })

  it('a batch that adds an allowed link works', () => {
    for (const l of ['https://example.org', 'mailto:a@example.org', `#${slideId}`, undefined]) expect(add(deck0, l).ok, String(l)).toBe(true)
  })

  it('a batch that adds another kind of link changes nothing and says which kinds there are', () => {
    for (const l of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd']) {
      const r = runBatch(deck0, [{ id: 'slides.add', params: { afterSlideId: slideId, layout: 'blank' } }, { id: 'objects.add', params: { slideId, objects: [text(l)] } }])
      expect(r).toEqual({ ok: false, index: 2, error: `A link can go to a web page (http or https), an e-mail address (mailto:) or a slide of this presentation ("#" and the slide's id). "${l}" is none of these.` })
    }
  })

  it('old out-of-rule data: a presentation that holds such a link goes on working', () => {
    const { deck, id } = withOldLink('javascript:alert(1)')
    expect(newRefusedLinks(deck, deck, deck)).toEqual([])
    const other = add(deck, undefined)
    if (!other.ok) throw new Error(other.error)
    const second = (other.results[0] as { ids: string[] }).ids[0]!
    const steps: [Deck, string, Record<string, unknown>][] = [
      [deck, 'slides.duplicate', { slideId }],
      [deck, 'objects.move', { slideId, ids: [id], dx: 10, dy: 0 }],
      [deck, 'objects.update', { slideId, ids: [id], patch: [{ path: 'props.fontSize', value: 20 }] }],
      [other.deck, 'objects.group', { slideId, ids: [id, second] }],
      [deck, 'objects.delete', { slideId, ids: [id] }]
    ]
    for (const [from, cmd, params] of steps) {
      // The command itself must work; then the same through Claude's door.
      const direct = runCommand(from, cmd, params)
      expect(direct.ok, `${cmd} by hand: ${direct.ok ? '' : direct.error}`).toBe(true)
      const r = runBatch(from, [{ id: cmd, params }])
      expect(r.ok, `${cmd} by command: ${r.ok ? '' : r.error}`).toBe(true)
    }
    // Group, then ungroup, in one batch.
    const grouped = runBatch(other.deck, [{ id: 'objects.group', params: { slideId, ids: [id, second] } }, { id: 'objects.ungroup', params: { slideId, ids: ['$1.id'] } }])
    expect(grouped.ok, grouped.ok ? '' : grouped.error).toBe(true)
    // Copy and paste by command: the same object added again, link and all.
    const src = deck.slides[0]!.components.find((c) => c.id === id) as unknown as { type: string; layout: unknown; props: unknown }
    expect(runBatch(deck, [{ id: 'objects.add', params: { slideId, objects: [{ type: src.type, layout: src.layout, props: src.props }] } }]).ok).toBe(true)
    // Another change on the slide that holds it.
    expect(add(deck, 'https://example.org').ok).toBe(true)
    // A fresh request for a different link of that kind is still refused.
    expect(add(deck, 'javascript:alert(2)').ok).toBe(false)
  })
})
