import { z } from 'zod'

/** Current on-disk format version. Bump it and add a migration when the format changes. */
export const SCHEMA_VERSION = 1

const id = z.string().min(1)

/** Position and size in logical slide pixels (the stage is canvas.width x canvas.height). */
export const Layout = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive()
})

/** Click step at which a component appears. 0 = visible as soon as the slide opens. */
const step = z.number().int().min(0).default(0)

export const TextComponent = z.object({
  id,
  type: z.literal('text'),
  layout: Layout,
  step,
  props: z.object({
    text: z.string(),
    fontSize: z.number().positive().default(40),
    bold: z.boolean().default(false),
    italic: z.boolean().default(false),
    font: z.enum(['sans', 'serif', 'mono']).default('sans'),
    color: z.string().default('#1f2328'),
    align: z.enum(['left', 'center', 'right']).default('left')
  })
})

export const LatexComponent = z.object({
  id,
  type: z.literal('latex'),
  layout: Layout,
  step,
  props: z.object({
    latex: z.string(),
    fontSize: z.number().positive().default(48),
    color: z.string().default('#1f2328')
  })
})

export const Component = z.discriminatedUnion('type', [TextComponent, LatexComponent])

export const Slide = z.object({
  id,
  components: z.array(Component)
})

export const Deck = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  title: z.string().default('Untitled deck'),
  canvas: z
    .object({ width: z.number().positive(), height: z.number().positive() })
    .default({ width: 1920, height: 1080 }),
  /** Show the slide number in the bottom-right corner of every slide. */
  slideNumbers: z.boolean().default(true),
  slides: z.array(Slide).min(1)
})

export type Layout = z.infer<typeof Layout>
export type Component = z.infer<typeof Component>
export type TextComponent = z.infer<typeof TextComponent>
export type LatexComponent = z.infer<typeof LatexComponent>
export type Slide = z.infer<typeof Slide>
export type Deck = z.infer<typeof Deck>

export type ParseResult = { ok: true; deck: Deck } | { ok: false; error: string }

/** Validate untrusted JSON text (a project file, or output from a coding agent). */
export function parseDeck(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${(e as Error).message}` }
  }
  const result = Deck.safeParse(raw)
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n')
    return { ok: false, error: `Project file does not match the SciStage format:\n${issues}` }
  }
  const ids = new Set<string>()
  for (const s of result.data.slides) {
    for (const key of [s.id, ...s.components.map((c) => c.id)]) {
      if (ids.has(key)) return { ok: false, error: `Duplicate id "${key}"` }
      ids.add(key)
    }
  }
  return { ok: true, deck: result.data }
}

export function serializeDeck(deck: Deck): string {
  return JSON.stringify(deck, null, 2) + '\n'
}

/** CSS font stacks for the three font choices. Only fonts that ship with Windows. */
export const FONT_STACKS = {
  sans: "'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
  serif: "Cambria, Georgia, 'Times New Roman', serif",
  mono: "'Cascadia Mono', Consolas, 'Courier New', monospace"
} as const
