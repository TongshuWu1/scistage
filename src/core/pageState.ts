import { drawnByPage, isVisibleAt, objectAt, viewAt } from './motion'
import { allIds, type Slide } from './schema'

/**
 * What the HTML layer draws for an imported slide at a click (spec I 8, A1c): one computation, shared by the
 * app's stage and the exported page's player, so the two cannot drift apart.
 * - `view`: every object as it is after the click, also those not on the slide then (they keep their room);
 * - `hidden`: objects not on the slide then (not yet in, or gone), except those still leaving and those a trigger brings in;
 * - `offsets`: how far the click has moved each object from where `home` has it (objects in the page flow are shifted by it);
 * - `paragraphs`: for text shown one paragraph per click, how many paragraphs are there.
 */
export interface PageState {
  view: Slide
  hidden: string[]
  offsets: Record<string, { x: number; y: number }>
  paragraphs: Record<string, number>
}

export function pageStateAt(slide: Slide, step: number | null, o: { leaving?: (id: string) => boolean; waiting?: string[]; home?: Slide } = {}): PageState {
  const view = step === null ? slide : viewAt(slide, step)
  const waiting = o.waiting ?? []
  const hidden = step === null ? [] : allIds(slide.components).filter((id) => !isVisibleAt(slide, id, step) && !(o.leaving?.(id) ?? false) && !waiting.includes(id))
  const offsets: Record<string, { x: number; y: number }> = {}
  const paragraphs: Record<string, number> = {}
  const home = o.home ?? slide
  for (const c of view.components) {
    if (!drawnByPage(c)) continue
    const was = home.components.find((x) => x.id === c.id)
    if (was && was.type !== 'line' && c.type !== 'line' && (was.layout.x !== c.layout.x || was.layout.y !== c.layout.y)) offsets[c.id] = { x: c.layout.x - was.layout.x, y: c.layout.y - was.layout.y }
    const cut = step === null ? null : objectAt(slide, c.id, step)
    if (c.type === 'text' && cut?.type === 'text' && cut.props.content.length < c.props.content.length) paragraphs[c.id] = cut.props.content.length
  }
  return { view, hidden, offsets, paragraphs }
}
