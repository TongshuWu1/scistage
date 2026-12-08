import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ClipUse, Deck, MODULES_FORMAT, ModuleDef, ModuleUse, parseDeck, SCHEMA_VERSION, serializeDeck } from '@core/schema'

// A deck saved by v0.23.29 (format 10): an own clip, two clicks, a click trigger and a looping open trigger.
const format10 = readFileSync(join(__dirname, 'fixtures', 'format10.scistage'), 'utf8')

describe('format 11 (spec A4: animation modules)', () => {
  it('is at or below the current format', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(MODULES_FORMAT)
  })
  it('a format 10 deck opens with its animations exactly as they were, and gains no uses', () => {
    const raw = JSON.parse(format10) as { schemaVersion: number; slides: unknown[]; clips: unknown[] }
    expect(raw.schemaVersion).toBe(10)
    const r = parseDeck(format10)
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(r.deck.slides).toEqual(raw.slides)
    expect(r.deck.clips).toEqual(raw.clips)
    expect(r.deck.moduleDefs).toBeUndefined()
    expect(r.deck.slides.some((s) => s.uses !== undefined)).toBe(false)
    // Saved again, only the format number differs.
    expect(JSON.parse(serializeDeck(r.deck))).toEqual({ ...raw, schemaVersion: SCHEMA_VERSION })
  })
  it('an item may name the use that made it; a slide its uses; the deck its own modules', () => {
    const r = parseDeck(format10)
    if (!r.ok) throw new Error(r.error)
    const slide = r.deck.slides[1]!
    const beat = slide.beats[0]!
    const def: ModuleDef = {
      id: 'm-glow',
      name: 'Glow',
      description: 'Fades the card in, then pulses it.',
      category: 'enter',
      slots: [{ name: 'card', label: 'Card', many: true, optional: false }],
      knobs: [{ name: 'duration', label: 'Duration', type: 'number', default: 500, min: 0 }],
      start: { kind: 'step' },
      parts: [
        { slot: 'card', clip: 'fade-in', at: 0, ms: { $knob: 'duration' }, stagger: 100 },
        { slot: 'card', clip: 'pulse', at: 500 }
      ],
      custom: true
    }
    const use: ModuleUse = { id: 'u-glow-1', module: 'm-glow', slots: { card: [beat.items[0]!.target] }, knobs: { duration: 300 }, at: { beat: beat.id } }
    const deck: Deck = {
      ...r.deck,
      moduleDefs: [def],
      slides: r.deck.slides.map((s) => (s === slide ? { ...s, uses: [use], beats: s.beats.map((b) => (b === beat ? { ...b, items: b.items.map((i) => ({ ...i, use: use.id })) } : b)) } : s))
    }
    const back = parseDeck(serializeDeck(deck))
    if (!back.ok) throw new Error(back.error)
    expect(back.deck).toEqual(deck)
  })
  it('a deck from a newer SciStage is refused, with the number it says', () => {
    const next = SCHEMA_VERSION + 1
    const r = parseDeck(JSON.stringify({ ...JSON.parse(format10), schemaVersion: next }))
    expect(r).toEqual({ ok: false, kind: 'newer', error: `This presentation was made with a newer SciStage (format ${next}). Update SciStage to open it.` })
  })
  it('refuses malformed modules and uses', () => {
    const def = { id: 'm-x', name: 'X', category: 'enter', slots: [], start: { kind: 'step' }, parts: [{ slot: '$others', clip: 'fade-in' }], custom: true }
    expect(ModuleDef.safeParse(def).success).toBe(true) // no slots of its own is allowed ($others, or the built-in Unfocus)
    expect(ModuleDef.safeParse({ ...def, id: 'reveal' }).success).toBe(false) // own ids start with m-
    expect(ModuleDef.safeParse({ ...def, parts: [] }).success).toBe(false)
    expect(ModuleDef.safeParse({ ...def, parts: [{ slot: 'a', clip: 'fade-in', ms: { $knob: '' } }] }).success).toBe(false)
    expect(ModuleDef.safeParse({ ...def, start: { kind: 'clicked', slot: 'a' } }).success).toBe(false) // a click start needs its mode
    expect(ModuleUse.safeParse({ id: 'u-1', module: 'reveal', slots: {}, at: { beat: 'b', trigger: 't' } }).success).toBe(false)
    expect(ModuleUse.safeParse({ id: 'x-1', module: 'reveal', slots: {}, at: { beat: 'b' } }).success).toBe(false) // use ids start with u-
    expect(ClipUse.safeParse({ id: 'i', target: 'a', clip: 'fade-in', use: '' }).success).toBe(false)
  })
})

describe('the use tag is written only by modules', () => {
  const r = parseDeck(format10)
  if (!r.ok) throw new Error(r.error)
  const deck = r.deck
  const slide = deck.slides[1]!
  const item = slide.beats[0]!.items[0]!
  it('motion.add and the trigger commands drop a `use` given by hand', async () => {
    const { runCommand } = await import('@core/commands')
    const out = runCommand(deck, 'motion.add', { slideId: slide.id, click: 2, item: { target: item.target, clip: 'pulse', at: 0, use: 'u-fake' } } as never)
    if (!out.ok) throw new Error(out.error)
    expect(out.deck.slides[1]!.beats.flatMap((b) => b.items).some((i) => 'use' in i)).toBe(false)
  })
  it('motion.update and triggers.updateItem refuse to change it', async () => {
    const { runCommand } = await import('@core/commands')
    const a = runCommand(deck, 'motion.update', { slideId: slide.id, itemId: item.id, patch: { use: 'u-fake' } })
    expect(a).toEqual({ ok: false, error: "An animation's use is set by the module that made it and cannot be changed by hand." })
    const t = slide.triggers![0]!
    const b = runCommand(deck, 'triggers.updateItem', { slideId: slide.id, trigger: t.id, itemId: t.items[0]!.id, patch: { use: null } })
    expect(b.ok).toBe(false)
  })
})
