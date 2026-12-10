import { toPlain } from './richtext'
import type { Component } from './schema'

// What an object is called in a sentence. One place for the editor (the Objects list, the Animation tab, the
// Studio) and for commands that name objects (a module made from animations names its slots this way).

export const SHAPE_NAMES = { rect: 'Rectangle', roundRect: 'Rounded rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', chevron: 'Chevron' } as const

/** What an object is when it has no name of its own: "Rectangle", "Arrow", "Text". */
export function kindLabel(c: Component): string {
  switch (c.type) {
    case 'shape':
      return SHAPE_NAMES[c.props.shape]
    case 'line':
      return c.props.startCap === 'arrow' || c.props.endCap === 'arrow' ? 'Arrow' : 'Line'
    case 'text':
      return 'Text'
    case 'latex':
      return 'Equation'
    case 'image':
      return 'Picture'
    case 'video':
      return 'Video'
    case 'group':
      return c.props?.arrange === 'flow' ? 'Flow group' : 'Group'
    case 'html':
      return 'HTML block'
    case 'vector':
      return 'Vector graphic'
    case 'table':
      return 'Table'
    case 'canvas':
      return 'Live canvas'
  }
}

/** The first words of a text box or of the text in a shape, for telling rows apart. */
export const wordsOf = (c: Component): string => (c.type === 'text' || c.type === 'shape' ? toPlain(c.props.content).replace(/\s+/g, ' ').trim().slice(0, 60) : c.type === 'latex' ? c.props.latex.replace(/\s+/g, ' ').trim().slice(0, 60) : '')

/**
 * An object in a sentence, by the same words as its row in the Objects list (audit F1): its name, else its kind
 * and first words (Text “Author Name · Institution”), else its kind. Never its id.
 */
export function objectName(c: Component, kind: string = kindLabel(c)): string {
  if (c.name) return c.name
  const words = wordsOf(c)
  return words ? `${kind} “${words.length > 28 ? words.slice(0, 27).trimEnd() + '…' : words}”` : kind
}
