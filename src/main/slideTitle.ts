import { boundsOf } from '../core/geometry'
import type { Component, Slide } from '../core/schema'
import { toPlain } from '../core/richtext'

/**
 * The title a slide shows (get_deck). The whole tree in document order, groups included, without the speaker notes
 * (an imported deck may keep its notes element as an object), hidden objects and specks under 2 x 2 px: the first
 * h1, else h2, else h3 (imported slides), else the title box (SciStage's own), else the first text. About 80
 * characters. Notes are never the title: with nothing else it is "".
 */
export function slideTitle(s: Slide): string {
  const notes = s.notes.trim()
  const texts: Component[] = []
  const walk = (list: Component[]): void => {
    for (const c of list) {
      if (c.hidden) continue
      if (c.type === 'group') walk(c.children)
      else if (c.type === 'text') {
        const b = boundsOf(c)
        const plain = toPlain(c.props.content).trim()
        if (plain && b.w >= 2 && b.h >= 2 && plain !== notes) texts.push(c)
      }
    }
  }
  walk(s.components)
  const tag = (t: string): Component | undefined => texts.find((c) => c.html?.tag?.toLowerCase() === t)
  const t = tag('h1') ?? tag('h2') ?? tag('h3') ?? texts.find((c) => c.type === 'text' && c.role === 'title') ?? texts[0]
  if (t?.type !== 'text') return ''
  const line = toPlain(t.props.content).trim().split('\n')[0]!.replace(/\s+/g, ' ')
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line
}
