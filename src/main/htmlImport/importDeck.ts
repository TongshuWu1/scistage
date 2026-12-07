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
import { serializeDeck } from '../../core/schema'

export interface DeckImportOptions extends ImportOptions {
  /** Draws every slide of a deck file with SciStage's own renderer (exportPrint's renderSlides). Left out: no check. */
  render?: (deckJson: string, assetsDir: string) => Promise<Buffer[]>
}

export type DeckImportResult =
  | { ok: true; deckFile: string; reportFile: string; captured: CapturedDeck; mapping: MappingReport; pixels: ReportExtra['pixels']; summary: ImportSummary }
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

export async function importHtmlDeck(file: string, o: DeckImportOptions): Promise<DeckImportResult> {
  const say = o.onProgress ?? ((): void => undefined)
  const emit = o.onEvent ?? ((): void => undefined)
  const startedAll = Date.now()
  const captured = await captureHtmlDeck(file, o)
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
    const { deck, report: mapping } = mapCapturedDeck(d)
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
    await fs.writeFile(captured.reportFile, reportHtml(d, extra))
    await fs.writeFile(captured.jsonFile, JSON.stringify(d, null, 1))
    await fs.writeFile(join(o.outDir, '.scistage', 'import', 'mapping.json'), JSON.stringify({ mapping, pixels, pixelLimit: PIXEL_LIMIT, pixelError }, null, 1))

    const made = d.slides
      .map((s, i) => ({ i, tags: s.elements.filter((e) => e.madeByCode).map((e) => e.tag) }))
      .filter((x) => x.tags.length > 0)
    const summary: ImportSummary = {
      title: d.source.title,
      slides: d.slides.length,
      seconds: Math.round((Date.now() - startedAll) / 1000),
      folder: o.outDir,
      same: pixels ? pixels.filter((p) => p.differs <= PIXEL_LIMIT).length : null,
      checked: pixels?.length ?? 0,
      editable: mapping.editable,
      keptAsHtml: mapping.keptAsHtml,
      clicks: d.report.steps,
      beats: mapping.clicks.beats,
      copied: d.report.resources.copied,
      missing: d.report.resources.failed.map((f) => f.url),
      different: different.sort((a, b) => b.differs - a.differs),
      madeByCode: {
        objects: mapping.htmlBecause['made by the deck’s code'] ?? 0,
        slides: made.length,
        lines: made.slice(0, 60).map((x) => `Slide ${x.i + 1}: ${[...new Set(x.tags)].join(', ')}`)
      },
      keptBecause: Object.entries(mapping.htmlBecause)
        .map(([why, count]) => ({ why, count }))
        .sort((a, b) => b.count - a.count),
      // The deck's own code (spec I3): what the mapping kept in deck.code, and what it left out with why.
      scripts: mapping.code,
      notMapped: mapping.notMapped
    }
    say('Done')
    return { ok: true, deckFile, reportFile: captured.reportFile, captured: d, mapping, pixels, summary }
  } catch (err) {
    return { ok: false, error: o.signal?.aborted ? CANCELED : (err as Error).message }
  }
}
