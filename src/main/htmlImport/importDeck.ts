/**
 * Spec I2 from start to end: capture an HTML deck (capture.ts), turn it into a format 5 SciStage deck
 * (core/htmlImport.ts), write it as a presentation folder, and check every slide against the original
 * (6.3 step 8). The import report is written again with what the mapping and the check found, and a
 * summary is returned for the import dialog's report sheet.
 */
import { nativeImage } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, join, posix } from 'node:path'
import { captureHtmlDeck, CANCELED, type ImportOptions } from './capture'
import { headingOf, mapCapturedDeck, type MappingReport } from '../../core/htmlImport'
import { reportHtml, type CapturedDeck, type ImportSummary, type ReportExtra } from '../../core/htmlCapture'
import { comparePixels, sideBySide, PIXEL_LIMIT, type Bitmap } from '../../core/pixels'
import { parseDeck, serializeDeck, type Deck } from '../../core/schema'
import { canonicalAssets, unchangedExport } from '../../core/playerDoc'
import { deckAssets } from '../../core/exportHtml'
import { changeLines, deckIds, objectCounts, embeddedFiles, mergeRoundTrip, readExportedPage, withoutEmbeddedFiles, type ExportedPage, type RoundTripChanges } from '../../core/roundTrip'
import { dirname } from 'node:path'

export interface DeckImportOptions extends ImportOptions {
  /** Draws every slide of a deck file with SciStage's own renderer (exportPrint's renderSlides). Left out: no check. */
  render?: (deckJson: string, assetsDir: string) => Promise<Buffer[]>
}

export type DeckImportResult =
  | { ok: true; deckFile: string; reportFile: string; captured: CapturedDeck | null; mapping: MappingReport | null; pixels: ReportExtra['pixels']; summary: ImportSummary }
  | { ok: false; error: string }

const bitmapOf = (png: Buffer): Bitmap => {
  const img = nativeImage.createFromBuffer(png)
  const { width, height } = img.getSize()
  return { width, height, data: new Uint8Array(img.toBitmap()) }
}
const small = (png: Buffer): string => nativeImage.createFromBuffer(png).resize({ width: 320, quality: 'good' }).toDataURL()

type Box = { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** A short guess at why a slide looks different, from what sits under the differing areas. */
function whyDifferent(d: CapturedDeck, i: number, boxes: Box[]): string {
  const s = d.slides[i]!
  // Element boxes are from the slide's corner; the differing areas are in the whole window.
  const under = new Set(s.elements.filter((e) => boxes.some((b) => overlaps(b, { x: e.x + s.box.x, y: e.y + s.box.y, w: e.w, h: e.h }))).map((e) => e.tag))
  if (under.has('video')) return 'The video shows a different frame. It plays the same in the show.'
  if (under.has('canvas')) return 'A live demo drew a different moment. It runs the same in the show.'
  if (under.has('iframe') || under.has('embed') || under.has('object')) return 'An embedded page looks different here.'
  return 'Small differences in the outlined area.'
}

/**
 * Spec I 9: the files of a SciStage export, put into the new deck folder's assets/: from inside the page (a
 * one-file export) or from beside it (a folder export). The old objects point at them.
 */
async function bringExportFiles(file: string, page: string, deck: Deck, outDir: string): Promise<string[]> {
  const assets = join(outDir, 'assets')
  await fs.mkdir(join(assets, 'code'), { recursive: true })
  const have = new Set<string>()
  for (const f of embeddedFiles(page)) {
    await fs.writeFile(join(outDir, f.path), f.data)
    have.add(f.path)
  }
  const missing: string[] = []
  const wanted = [...deckAssets(deck), ...(deck.code ?? []).flatMap((c) => (c.file ? [c.file] : []))]
  for (const rel of wanted) {
    if (have.has(rel) || !/^assets\/(code\/)?[A-Za-z0-9._-]+$/.test(rel)) continue
    try {
      await fs.copyFile(join(dirname(file), rel), join(outDir, rel))
    } catch {
      missing.push(rel)
    }
  }
  return missing
}

/** Spec I 9: a page SciStage exported and nobody changed: its deck, read as it was written. */
async function readUnchanged(file: string, page: string, exported: ExportedPage, o: DeckImportOptions, startedAll: number): Promise<DeckImportResult> {
  const emit = o.onEvent ?? ((): void => undefined)
  const parsed = parseDeck(exported.deckJson)
  if (!parsed.ok) return { ok: false, error: `The SciStage deck inside this page could not be read: ${parsed.error}` }
  const deck = parsed.deck
  for (const step of ['open', 'find', 'capture', 'copy'] as const) emit({ kind: 'step', step, state: 'start' })
  emit({ kind: 'step', step: 'open', state: 'done', note: 'a page SciStage exported, unchanged' })
  emit({ kind: 'step', step: 'find', state: 'done', note: `${deck.slides.length} slides` })
  emit({ kind: 'step', step: 'capture', state: 'done', note: 'read from the deck inside the page' })
  await fs.mkdir(join(o.outDir, '.scistage', 'import'), { recursive: true })
  const missing = await bringExportFiles(file, page, deck, o.outDir)
  emit({ kind: 'step', step: 'copy', state: 'done' })
  const deckFile = join(o.outDir, `${basename(o.outDir)}.scistage`)
  await fs.writeFile(deckFile, serializeDeck(deck))
  for (const step of ['objects', 'check'] as const) {
    emit({ kind: 'step', step, state: 'start' })
    emit({ kind: 'step', step, state: 'done', note: step === 'check' ? 'not needed: nothing changed' : undefined })
  }
  const reportFile = join(o.outDir, '.scistage', 'import-report.html')
  const lines = ['The page is exactly as SciStage exported it, so the deck inside it was read as it is: nothing was lost or changed.']
  await fs.writeFile(reportFile, roundTripReportHtml(deck.title, lines, missing))
  const { editable, keptAsHtml } = objectCounts(deck)
  const beats = deck.slides.reduce((t, s) => t + s.beats.length, 0)
  const summary: ImportSummary = {
    title: deck.title,
    slides: deck.slides.length,
    seconds: Math.round((Date.now() - startedAll) / 1000),
    folder: o.outDir,
    same: null,
    checked: 0,
    editable,
    keptAsHtml,
    clicks: beats,
    beats,
    triggers: deck.slides.reduce((t, s) => t + (s.triggers ?? []).length, 0),
    copied: 0,
    missing,
    different: [],
    madeByCode: { objects: 0, slides: 0, lines: [] },
    keptBecause: [],
    scripts: { kept: (deck.code ?? []).length, data: 0, dropped: [] },
    notMapped: [],
    roundTrip: { unchanged: true, kept: editable + keptAsHtml, edited: 0, added: 0, removed: 0, lines }
  }
  return { ok: true, deckFile, reportFile, captured: null, mapping: null, pixels: null, summary }
}

const escHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function roundTripReportHtml(title: string, lines: string[], missing: string[]): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Import report: ${escHtml(title)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#1a1d23}</style>
</head><body>
<h1>Import report: ${escHtml(title)}</h1>
<h2>Changes since SciStage exported it</h2>
<ul>${lines.map((l) => `<li>${escHtml(l)}</li>`).join('')}</ul>
${missing.length > 0 ? `<h2>Files not found</h2><ul>${missing.map((m) => `<li>${escHtml(m)}</li>`).join('')}</ul>` : ''}
</body></html>`
}

export async function importHtmlDeck(file: string, o: DeckImportOptions): Promise<DeckImportResult> {
  const say = o.onProgress ?? ((): void => undefined)
  const emit = o.onEvent ?? ((): void => undefined)
  const startedAll = Date.now()
  // Spec I 9: a page SciStage exported comes back as the deck it was, as far as it was not edited.
  const page = await fs.readFile(file, 'utf8').catch(() => '')
  const exported = readExportedPage(page)
  if (exported && unchangedExport(page)) return readUnchanged(file, page, exported, o, startedAll)
  let old: Deck | null = null
  if (exported) {
    const parsed = parseDeck(exported.deckJson)
    if (parsed.ok) old = parsed.deck
  }
  if (old) await bringExportFiles(file, page, old, o.outDir)
  const captured = await captureHtmlDeck(file, old ? { ...o, sourceText: canonicalAssets(withoutEmbeddedFiles(page)) } : o)
  if (!captured.ok) return captured
  const d = captured.deck
  const stopped = (): void => {
    if (o.signal?.aborted) throw new Error(CANCELED)
  }
  try {
    stopped()
    say('Making SciStage objects')
    emit({ kind: 'step', step: 'objects', state: 'start' })
    const started = Date.now()
    const mapped = mapCapturedDeck(d, old ? { ownIds: true, reserved: deckIds(old) } : {})
    const mapping = mapped.report
    let deck = mapped.deck
    let changes: RoundTripChanges | null = null
    if (old && exported) {
      const merged = mergeRoundTrip(old, deck, exported, d.sourceElements ?? { elements: {} })
      deck = merged.deck
      changes = merged.changes
    }
    const json = serializeDeck(deck)
    // A presentation is a folder with <name>.scistage inside (spec T): the import folder already is one.
    const deckFile = join(o.outDir, `${basename(o.outDir)}.scistage`)
    await fs.writeFile(deckFile, json)
    emit({ kind: 'step', step: 'objects', state: 'done', note: `${mapping.editable} objects` })

    let pixels: ReportExtra['pixels'] = null
    let pixelError: string | undefined
    const different: ImportSummary['different'] = []
    if (o.render) {
      stopped()
      say('Checking every slide against the original')
      emit({ kind: 'step', step: 'check', state: 'start' })
      try {
        const drawn = await o.render(json, join(o.outDir, 'assets'))
        stopped()
        pixels = []
        for (let i = 0; i < d.slides.length; i++) {
          const ours = drawn[i]
          if (!ours) continue
          const shot = await fs.readFile(join(o.outDir, d.slides[i]!.screenshot))
          const original = bitmapOf(shot)
          const mine = bitmapOf(ours)
          const diff = comparePixels(original, mine)
          const entry: NonNullable<ReportExtra['pixels']>[number] = { slide: i, differs: Math.round(diff.differs * 10000) / 10000 }
          if (diff.differs > PIXEL_LIMIT) {
            // SciStage's drawing is kept only where it differs, next to the side-by-side picture.
            await fs.writeFile(join(o.outDir, '.scistage', 'import', `drawn-${String(i + 1).padStart(2, '0')}.png`), ours)
            const both = sideBySide(original, mine, diff.boxes)
            const name = `compare-${String(i + 1).padStart(2, '0')}.png`
            await fs.writeFile(join(o.outDir, '.scistage', 'import', name), nativeImage.createFromBitmap(Buffer.from(both.data), { width: both.width, height: both.height }).toPNG())
            entry.picture = posix.join('.scistage', 'import', name)
            const W = original.width || 1
            const H = original.height || 1
            different.push({
              slide: i,
              name: (d.slides[i]!.tree && headingOf(d.slides[i]!.tree!)) || '',
              differs: entry.differs,
              why: whyDifferent(d, i, diff.boxes),
              original: small(shot),
              ours: small(ours),
              boxes: diff.boxes.slice(0, 12).map((b) => ({ x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H }))
            })
          }
          pixels.push(entry)
          emit({ kind: 'count', step: 'check', done: i + 1, total: d.slides.length })
        }
      } catch (err) {
        if (o.signal?.aborted) throw err
        pixels = null
        pixelError = (err as Error).message
      }
      const same = pixels ? pixels.filter((p) => p.differs <= PIXEL_LIMIT).length : 0
      emit({ kind: 'step', step: 'check', state: 'done', note: pixels ? `${same} of ${pixels.length} look the same` : 'could not run' })
    }

    const extra: ReportExtra = { deckFile, ...mapping, pixels, pixelLimit: PIXEL_LIMIT, ...(pixelError ? { pixelError } : {}) }
    d.report.seconds += (Date.now() - started) / 1000
    d.report.timings = { ...(d.report.timings ?? {}), 'making objects and checking': Math.round((Date.now() - started) / 100) / 10 }
    const rtLines = changes ? changeLines(changes) : []
    const rtSection = changes ? `<h2>Changes since SciStage exported it</h2>\n<p>${changes.kept} objects kept as they were.</p>\n<ul>${rtLines.map((l) => `<li>${escHtml(l)}</li>`).join('')}</ul>\n` : ''
    await fs.writeFile(captured.reportFile, reportHtml(d, extra).replace('<h2>', `${rtSection}<h2>`))
    await fs.writeFile(captured.jsonFile, JSON.stringify(d, null, 1))
    await fs.writeFile(join(o.outDir, '.scistage', 'import', 'mapping.json'), JSON.stringify({ mapping, pixels, pixelLimit: PIXEL_LIMIT, pixelError }, null, 1))

    // A re-import describes the merged deck: objects taken back from the old deck, and the code's own copies left out.
    const counts = changes ? objectCounts(deck) : { editable: mapping.editable, keptAsHtml: mapping.keptAsHtml }
    const byCode = 'made by the deck’s code'
    const because: Record<string, number> = changes ? {} : { ...mapping.htmlBecause }
    if (changes) {
      // Why each object of the merged deck is kept as HTML: the fresh read's reason, or the exported deck's own.
      const walk = (list: Deck['slides'][number]['components']): void => {
        for (const c of list) {
          if (c.type === 'html' || c.type === 'canvas') {
            const why = changes!.fromOld.has(c.id) ? 'kept as HTML in the deck SciStage exported' : (mapping.htmlWhy[c.id] ?? 'kept as HTML in the deck SciStage exported')
            if (c.type === 'html') because[why] = (because[why] ?? 0) + 1
          }
          if (c.type === 'group') walk(c.children)
        }
      }
      deck.slides.forEach((s) => walk(s.components))
    }
    const made = d.slides
      .map((s, i) => ({ i, tags: s.elements.filter((e) => e.madeByCode).map((e) => e.tag) }))
      .filter((x) => x.tags.length > 0 && !(changes && (because['made by the deck’s code'] ?? 0) === 0))
    const summary: ImportSummary = {
      title: d.source.title,
      slides: d.slides.length,
      seconds: Math.round((Date.now() - startedAll) / 1000),
      folder: o.outDir,
      same: pixels ? pixels.filter((p) => p.differs <= PIXEL_LIMIT).length : null,
      checked: pixels?.length ?? 0,
      editable: counts.editable,
      keptAsHtml: counts.keptAsHtml,
      clicks: d.report.steps,
      beats: changes ? deck.slides.reduce((t, s) => t + s.beats.length, 0) : mapping.clicks.beats,
      triggers: deck.slides.reduce((t, s) => t + (s.triggers ?? []).length, 0),
      copied: d.report.resources.copied,
      // In a one-file export the player hands the embedded files to the page as blob: addresses; they came in as files.
      missing: d.report.resources.failed.map((f) => f.url).filter((u) => !(exported && u.startsWith('blob:'))),
      different: different.sort((a, b) => b.differs - a.differs),
      madeByCode: {
        objects: because[byCode] ?? 0,
        slides: made.length,
        lines: made.slice(0, 60).map((x) => `Slide ${x.i + 1}: ${[...new Set(x.tags)].join(', ')}`)
      },
      keptBecause: Object.entries(because)
        .filter(([, count]) => count > 0)
        .map(([why, count]) => ({ why, count }))
        .sort((a, b) => b.count - a.count),
      // The deck's own code (spec I3): what the mapping kept in deck.code, and what it left out with why.
      scripts: mapping.code,
      notMapped: mapping.notMapped,
      ...(changes
        ? { roundTrip: { unchanged: false, kept: changes.kept, edited: changes.edited.length, added: changes.added.length, removed: changes.removed.length, lines: changeLines(changes) } }
        : {})
    }
    say('Done')
    return { ok: true, deckFile, reportFile: captured.reportFile, captured: d, mapping, pixels, summary }
  } catch (err) {
    return { ok: false, error: o.signal?.aborted ? CANCELED : (err as Error).message }
  }
}
