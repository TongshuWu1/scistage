import { BrowserWindow, dialog, ipcMain, nativeImage, session, type Session, type WebContents } from 'electron'
import { assetResponse } from './assets'
import { exportFailure, findAssets, noteExported } from './exportHtml'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { parseDeck, type Deck } from '../core/schema'
import { hasSteps, pageInches, pngName, printPages, safeFileName, type PrintSteps } from '../core/print'
import { maxStep } from '../core/steps'

type Fail = { ok: false; error: string } | { ok: false; canceled: true }
/** `missing`: pictures and videos that are not on disk; their place on the page shows a grey box (W14.4). */
export type PdfResult = { ok: true; path: string; pages: number; bytes: number; missing: string[] } | Fail
export type PngResult = { ok: true; path: string; files: number; missing: string[] } | Fail

interface Job {
  deckJson: string
  steps: PrintSteps
  /** PNG: one page at a time. PDF: all pages stacked. */
  single: boolean
  /** The import's pixel check: no extra wait once fonts, pictures and videos are ready. */
  quick?: boolean
  /** Called when the page says that what it shows is fully drawn (-1 = all pages). */
  onReady: (index: number) => void
  /** Settles once the page has been given the slide's exact size. The page gets the deck only after that. */
  sized: Promise<void>
}

/** How long one page may take to draw before the export gives up. Videos and big pictures need a moment. */
const READY_TIMEOUT_MS = 60_000

/**
 * File > Export > PDF… and PNG Images…
 * Both draw the slides in a window that is never shown (the renderer's ?mode=print page, with the
 * same Stage as everywhere else) and then print or capture it. The page is given the slide's exact
 * size at a scale of 1, so neither the screen size nor Windows display scaling (125 %, 150 %) can change the result.
 */
/** One slide to look at for an AI assistant: its picture (when `width` is given) and the text boxes whose text does not fit. */
export interface SlideLook {
  png: Buffer | null
  overflow: string[]
  /** Where each text's words end, in slide pixels from the top (not the box: a tall box may hold three lines). */
  textBottom: Record<string, number>
}

/**
 * Run in the unseen page once a slide is drawn: the ids of objects whose text runs out of its box.
 * The same measure as "shrink text on overflow" (fitText in RichText.tsx), so both agree on what fits.
 */
const OVERFLOW_SCRIPT = `(() => {
  const out = new Set()
  for (const box of document.querySelectorAll('.print-page .rt-box')) {
    const rt = box.querySelector('.rt')
    const owner = box.closest('[data-id]')
    if (!rt || !owner) continue
    const cs = getComputedStyle(box)
    const room = box.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0)
    if (rt.scrollHeight > room + 1) out.add(owner.getAttribute('data-id'))
  }
  return [...out]
})()`

/** Run there too: where the words of each text end, in slide pixels from the top of the page (scale 1). */
const TEXT_BOTTOM_SCRIPT = `(() => {
  const out = {}
  for (const page of document.querySelectorAll('.print-page')) {
    if (page.offsetParent === null && getComputedStyle(page).display === 'none') continue
    const top = page.getBoundingClientRect().top
    for (const rt of page.querySelectorAll('.rt-box .rt')) {
      const owner = rt.closest('[data-id]')
      if (!owner || !rt.textContent.trim()) continue
      const id = owner.getAttribute('data-id')
      out[id] = Math.max(out[id] ?? 0, Math.round(rt.getBoundingClientRect().bottom - top))
    }
  }
  return out
})()`

export interface PrintExport {
  thumbnail: (deckJson: string, width: number) => Promise<Buffer>
  /**
   * Every slide of a deck that is not the open one, as PNGs at the deck's size, its pictures read from
   * `assetsDir`. Used by the HTML import to check each slide against the original (spec I 6.3 step 8).
   */
  renderSlides: (deckJson: string, assetsDir: string) => Promise<Buffer[]>
  /** Slides for an AI assistant to look at (spec M1). */
  lookAt: (deckJson: string, wanted: { slide: number; step: number | null; width: number | null }[]) => Promise<SlideLook[]>
}

export function setupPrintExport(): PrintExport {
  const jobs = new Map<WebContents, Job>()

  ipcMain.handle('print:info', async (e) => {
    const job = jobs.get(e.sender)
    await job?.sized
    return job ? { deckJson: job.deckJson, steps: job.steps, single: job.single, quick: job.quick === true } : null
  })
  ipcMain.on('print:ready', (e, index: unknown) => {
    if (typeof index === 'number') jobs.get(e.sender)?.onReady(index)
  })

  /** Open the unseen window for a deck, run `work` with it, and always close it again. */
  async function withPrintWindow<T>(deck: Deck, deckJson: string, steps: PrintSteps, single: boolean, work: (win: BrowserWindow, ready: (index: number) => Promise<void>) => Promise<T>, own?: Session, quick = false): Promise<T> {
    const { width, height } = deck.canvas
    const win = new BrowserWindow({
      width,
      height,
      useContentSize: true,
      show: false,
      frame: false,
      skipTaskbar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: { deviceScaleFactor: 1 },
        ...(own ? { session: own } : {})
      }
    })
    const contents = win.webContents
    contents.on('will-navigate', (e) => e.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.setAudioMuted(true)

    // A window cannot be larger than the screen it is on, and a laptop screen is often smaller than a
    // slide. So the page is told its size directly: it lays out at exactly the slide's size, at a
    // scale of 1, whatever the window, the screen and the Windows display scaling are.
    // This can only be done once the page exists, hence "dom-ready".
    const sized = new Promise<void>((resolve, reject) => {
      contents.once('dom-ready', () => {
        try {
          contents.debugger.attach('1.3')
        } catch (err) {
          return reject(err as Error)
        }
        contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }).then(() => resolve(), reject)
      })
    })
    sized.catch(() => undefined)

    const waiting = new Map<number, () => void>()
    const arrived = new Set<number>()
    jobs.set(contents, {
      deckJson,
      steps,
      single,
      quick,
      sized,
      onReady: (index) => {
        arrived.add(index)
        waiting.get(index)?.()
      }
    })
    const ready = (index: number): Promise<void> =>
      new Promise((resolve, reject) => {
        if (arrived.delete(index)) return resolve()
        const timer = setTimeout(() => {
          waiting.delete(index)
          reject(new Error('drawing the slides took too long'))
        }, READY_TIMEOUT_MS)
        waiting.set(index, () => {
          clearTimeout(timer)
          waiting.delete(index)
          arrived.delete(index)
          resolve()
        })
      })
    try {
      if (process.env['ELECTRON_RENDERER_URL']) await win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?mode=print`)
      else await win.loadFile(join(__dirname, '../renderer/index.html'), { query: { mode: 'print' } })
      await sized
      return await work(win, ready)
    } finally {
      jobs.delete(contents)
      if (!win.isDestroyed()) win.destroy()
    }
  }

  /** Write through a temporary file, so a failed export never leaves half a file under the chosen name. */
  async function writeWhole(target: string, data: Buffer): Promise<void> {
    const tmp = `${target}.tmp-${process.pid}`
    try {
      await fs.writeFile(tmp, data)
      await fs.rename(tmp, target)
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      throw err
    }
  }

  ipcMain.handle('export:pdf', async (e, deckJson: unknown): Promise<PdfResult> => {
    const owner = BrowserWindow.fromWebContents(e.sender)
    if (!owner || typeof deckJson !== 'string') return { ok: false, error: 'Bad export request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const deck = parsed.deck
    try {
      let steps: PrintSteps = 'final'
      if (hasSteps(deck)) {
        const choice = await dialog.showMessageBox(owner, {
          type: 'question',
          title: 'Export as PDF',
          message: 'Some slides build up in clicks. How should they be printed?',
          detail: `One page per slide shows each slide complete (${printPages(deck, 'final').length} pages). One page per click shows every stage of a build-up, like a handout of the talk (${printPages(deck, 'all').length} pages).`,
          buttons: ['One page per slide', 'One page per click', 'Cancel'],
          defaultId: 0,
          cancelId: 2
        })
        if (choice.response === 2) return { ok: false, canceled: true }
        if (choice.response === 1) steps = 'all'
      }
      const r = await dialog.showSaveDialog(owner, { title: 'Export as PDF', defaultPath: `${safeFileName(deck.title)}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const target = /\.pdf$/i.test(r.filePath) ? r.filePath : `${r.filePath}.pdf`
      const pages = printPages(deck, steps).length
      const data = await withPrintWindow(deck, deckJson, steps, false, async (win, ready) => {
        await ready(-1)
        // The PDF's own title is the presentation's name, not the app's (W14.6): a reader shows it in its title bar or tab.
        await win.webContents.executeJavaScript(`document.title = ${JSON.stringify(deck.title)}`, true)
        // printBackground: without it themes and slide backgrounds are left out.
        return win.webContents.printToPDF({ pageSize: pageInches(deck), margins: { top: 0, bottom: 0, left: 0, right: 0 }, printBackground: true, preferCSSPageSize: true })
      })
      await writeWhole(target, data)
      noteExported(target)
      return { ok: true, path: target, pages, bytes: data.length, missing: (await findAssets(deck)).missing }
    } catch (err) {
      return { ok: false, error: exportFailure('Could not export the PDF', err) }
    }
  })

  ipcMain.handle('export:png', async (e, deckJson: unknown): Promise<PngResult> => {
    const owner = BrowserWindow.fromWebContents(e.sender)
    if (!owner || typeof deckJson !== 'string') return { ok: false, error: 'Bad export request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const deck = parsed.deck
    try {
      const r = await dialog.showOpenDialog(owner, { title: 'Choose a folder for the slide pictures', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] })
      if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
      const dir = r.filePaths[0]
      const pages = printPages(deck, 'final')
      const names = pages.map((_, i) => pngName(deck.title, i, pages.length))
      const existing = new Set(await fs.readdir(dir))
      const clash = names.filter((n) => existing.has(n))
      if (clash.length > 0) {
        const choice = await dialog.showMessageBox(owner, {
          type: 'warning',
          title: 'Replace pictures?',
          message: `This folder already has ${clash.length === 1 ? `"${clash[0]}"` : `${clash.length} pictures with the same names ("${clash[0]}"…)`}.`,
          buttons: ['Replace', 'Cancel'],
          defaultId: 1,
          cancelId: 1
        })
        if (choice.response !== 0) return { ok: false, canceled: true }
      }
      const { width, height } = deck.canvas
      await withPrintWindow(deck, deckJson, 'final', true, async (win, ready) => {
        for (let i = 0; i < pages.length; i++) {
          win.webContents.send('print:show', i)
          await ready(i)
          const shot = (await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true })) as { data: string }
          let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
          const size = image.getSize()
          if (size.width === 0) throw new Error('a slide could not be captured')
          if (size.width !== width || size.height !== height) image = image.resize({ width, height, quality: 'best' })
          await writeWhole(join(dir, names[i]!), image.toPNG())
        }
      })
      // The folder opens with the first picture marked.
      noteExported(dir, names[0] ? join(dir, names[0]) : dir)
      return { ok: true, path: dir, files: pages.length, missing: (await findAssets(deck)).missing }
    } catch (err) {
      return { ok: false, error: exportFailure('Could not export the pictures', err) }
    }
  })

  /**
   * A small PNG of the first slide, for the Home screen. Drawn in the same unseen window as the
   * exports, in a process of its own, so the editor stays responsive. One at a time.
   */
  let thumbQueue: Promise<unknown> = Promise.resolve()
  const thumbnail = (deckJson: string, width: number): Promise<Buffer> => {
    const run = async (): Promise<Buffer> => {
      const parsed = parseDeck(deckJson)
      if (!parsed.ok) throw new Error(parsed.error)
      const deck = parsed.deck
      const canvas = deck.canvas
      return withPrintWindow(deck, deckJson, 'final', true, async (win, ready) => {
        win.webContents.send('print:show', 0)
        await ready(0)
        const shot = (await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
          format: 'png',
          clip: { x: 0, y: 0, width: canvas.width, height: canvas.height, scale: width / canvas.width },
          captureBeyondViewport: true
        })) as { data: string }
        const image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
        if (image.getSize().width === 0) throw new Error('the slide could not be captured')
        return image.toPNG()
      })
    }
    const next = thumbQueue.then(run, run)
    thumbQueue = next.catch(() => undefined)
    return next
  }
  const renderSlides = async (deckJson: string, assetsDir: string): Promise<Buffer[]> => {
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) throw new Error(parsed.error)
    const deck = parsed.deck
    const { width, height } = deck.canvas
    // A session of its own, whose asset: addresses read from this deck's folder and not the open presentation's.
    const own = session.fromPartition(`scistage-check-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    own.protocol.handle('asset', (request) => assetResponse(request, assetsDir))
    try {
      return await withPrintWindow(
        deck,
        deckJson,
        'final',
        true,
        async (win, ready) => {
          const out: Buffer[] = []
          for (let i = 0; i < deck.slides.length; i++) {
            win.webContents.send('print:show', i)
            await ready(i)
            // For the import's pixel check only: still lossless, about 3× quicker, never kept in a deck.
            const shot = (await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true })) as { data: string }
            out.push(Buffer.from(shot.data, 'base64'))
          }
          return out
        },
        own,
        true
      )
    } finally {
      own.protocol.unhandle('asset')
      void own.clearStorageData().catch(() => undefined)
    }
  }

  /**
   * For the AI connection (spec M1): pictures of slides at a given click step, and which text does not fit.
   * Several slides share one unseen window. Queued with the thumbnails, so only one such window exists at a time.
   */
  const lookAt = (deckJson: string, wanted: { slide: number; step: number | null; width: number | null }[]): Promise<SlideLook[]> => {
    const run = async (): Promise<SlideLook[]> => {
      const parsed = parseDeck(deckJson)
      if (!parsed.ok) throw new Error(parsed.error)
      const deck = parsed.deck
      const pages = printPages(deck, 'all')
      return withPrintWindow(deck, deckJson, 'all', true, async (win, ready) => {
        const out: SlideLook[] = []
        for (const w of wanted) {
          const slide = deck.slides[w.slide]
          if (!slide) throw new Error(`there is no slide ${w.slide + 1}`)
          const step = Math.min(w.step ?? maxStep(slide), maxStep(slide))
          const page = pages.findIndex((p) => p.slide === w.slide && p.step === step)
          win.webContents.send('print:show', page)
          await ready(page)
          const overflow = (await win.webContents.executeJavaScript(OVERFLOW_SCRIPT)) as string[]
          const textBottom = (await win.webContents.executeJavaScript(TEXT_BOTTOM_SCRIPT)) as Record<string, number>
          let png: Buffer | null = null
          if (w.width !== null) {
            const shot = (await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
              format: 'png',
              clip: { x: 0, y: 0, width: deck.canvas.width, height: deck.canvas.height, scale: w.width / deck.canvas.width },
              captureBeyondViewport: true
            })) as { data: string }
            png = Buffer.from(shot.data, 'base64')
            if (nativeImage.createFromBuffer(png).getSize().width === 0) throw new Error('the slide could not be captured')
          }
          out.push({ png, overflow, textBottom })
        }
        return out
      })
    }
    const next = thumbQueue.then(run, run)
    thumbQueue = next.catch(() => undefined)
    return next
  }
  return { thumbnail, renderSlides, lookAt }
}
