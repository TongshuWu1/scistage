/**
 * Spec I2 from start to end: capture an HTML deck (capture.ts), turn it into a format 5 SciStage deck
 * (core/htmlImport.ts), write it as a presentation folder, and check every slide against the original
 * (6.3 step 8). The import report is written again with what the mapping and the check found.
 */
import { nativeImage } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, join, posix } from 'node:path'
import { captureHtmlDeck, type ImportOptions } from './capture'
import { mapCapturedDeck, type MappingReport } from '../../core/htmlImport'
import { reportHtml, type CapturedDeck, type ReportExtra } from '../../core/htmlCapture'
import { comparePixels, sideBySide, PIXEL_LIMIT, type Bitmap } from '../../core/pixels'
import { serializeDeck } from '../../core/schema'

export interface DeckImportOptions extends ImportOptions {
  /** Draws every slide of a deck file with SciStage's own renderer (exportPrint's renderSlides). Left out: no check. */
  render?: (deckJson: string, assetsDir: string) => Promise<Buffer[]>
}

export type DeckImportResult =
  | { ok: true; deckFile: string; reportFile: string; captured: CapturedDeck; mapping: MappingReport; pixels: ReportExtra['pixels'] }
  | { ok: false; error: string }

const bitmapOf = (png: Buffer): Bitmap => {
  const img = nativeImage.createFromBuffer(png)
  const { width, height } = img.getSize()
  return { width, height, data: new Uint8Array(img.toBitmap()) }
}

export async function importHtmlDeck(file: string, o: DeckImportOptions): Promise<DeckImportResult> {
  const say = o.onProgress ?? ((): void => undefined)
  const captured = await captureHtmlDeck(file, o)
  if (!captured.ok) return captured
  const d = captured.deck
  try {
    say('Making SciStage objects')
    const started = Date.now()
    const { deck, report: mapping } = mapCapturedDeck(d)
    const json = serializeDeck(deck)
    // A presentation is a folder with <name>.scistage inside (spec T): the import folder already is one.
    const deckFile = join(o.outDir, `${basename(o.outDir)}.scistage`)
    await fs.writeFile(deckFile, json)

    let pixels: ReportExtra['pixels'] = null
    let pixelError: string | undefined
    if (o.render) {
      say('Checking every slide against the original')
      try {
        const drawn = await o.render(json, join(o.outDir, 'assets'))
        pixels = []
        for (let i = 0; i < d.slides.length; i++) {
          const ours = drawn[i]
          if (!ours) continue
          const original = bitmapOf(await fs.readFile(join(o.outDir, d.slides[i]!.screenshot)))
          const mine = bitmapOf(ours)
          const diff = comparePixels(original, mine)
          const entry: NonNullable<ReportExtra['pixels']>[number] = { slide: i, differs: Math.round(diff.differs * 10000) / 10000 }
          await fs.writeFile(join(o.outDir, '.scistage', 'import', `drawn-${String(i + 1).padStart(2, '0')}.png`), ours)
          if (diff.differs > PIXEL_LIMIT) {
            const both = sideBySide(original, mine, diff.boxes)
            const name = `compare-${String(i + 1).padStart(2, '0')}.png`
            await fs.writeFile(join(o.outDir, '.scistage', 'import', name), nativeImage.createFromBitmap(Buffer.from(both.data), { width: both.width, height: both.height }).toPNG())
            entry.picture = posix.join('.scistage', 'import', name)
          }
          pixels.push(entry)
        }
      } catch (err) {
        pixels = null
        pixelError = (err as Error).message
      }
    }

    const extra: ReportExtra = { deckFile, ...mapping, pixels, pixelLimit: PIXEL_LIMIT, ...(pixelError ? { pixelError } : {}) }
    d.report.seconds += (Date.now() - started) / 1000
    d.report.timings = { ...(d.report.timings ?? {}), 'making objects and checking': Math.round((Date.now() - started) / 100) / 10 }
    await fs.writeFile(captured.reportFile, reportHtml(d, extra))
    await fs.writeFile(captured.jsonFile, JSON.stringify(d, null, 1))
    await fs.writeFile(join(o.outDir, '.scistage', 'import', 'mapping.json'), JSON.stringify({ mapping, pixels, pixelLimit: PIXEL_LIMIT, pixelError }, null, 1))
    say('Done')
    return { ok: true, deckFile, reportFile: captured.reportFile, captured: d, mapping, pixels }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
