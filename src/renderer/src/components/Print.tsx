import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { parseDeck, type Deck } from '@core/schema'
import { printPages, type PrintSteps } from '@core/print'
import { Stage } from './Stage'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const within = <T,>(p: Promise<T>, ms: number): Promise<T | void> => Promise.race([p, sleep(ms)])

/** Every element matching the selector, also inside shadow roots (an HTML-deck slide draws in its own). */
function deepAll<E extends Element>(selector: string, root: Document | ShadowRoot = document): E[] {
  const out = [...root.querySelectorAll<E>(selector)]
  for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...deepAll<E>(selector, el.shadowRoot))
  return out
}

/**
 * Resolves when what is on the page is fully drawn: fonts loaded, pictures (also CSS backgrounds) decoded, and videos
 * showing a frame. Timers, not animation frames: this window is never visible, and frames may not run.
 */
async function settled(quick = false): Promise<void> {
  await sleep(quick ? 0 : 50)
  await within(document.fonts.ready, 10000)
  // Fonts used only by text that appeared just now start loading late: ask for all of them.
  await within(Promise.all([...document.fonts].map((f) => f.load().catch(() => undefined))), 10000)
  await Promise.all(deepAll<HTMLImageElement>('img').map((img) => within(img.decode().catch(() => undefined), 10000)))
  // Pictures drawn as CSS backgrounds: a slide's background picture (slide or theme), and HTML-deck boxes.
  const backgrounds = new Set<string>()
  for (const el of deepAll<HTMLElement>('*')) {
    const bg = getComputedStyle(el).backgroundImage
    if (bg && bg !== 'none') for (const m of bg.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) if (m[2]) backgrounds.add(m[2])
  }
  await Promise.all(
    [...backgrounds].map((src) => {
      const img = new Image()
      img.src = src
      return within(img.decode().catch(() => undefined), 10000)
    })
  )
  await Promise.all(
    deepAll<HTMLVideoElement>('video').map((v) =>
      within(
        (async () => {
          // A video covered by its poster picture needs no frame of its own.
          if (v.parentElement?.querySelector('.video-poster')) return
          while (v.error === null && (v.readyState < 2 || v.seeking)) await sleep(50)
        })(),
        10000
      )
    )
  )
  // The import's pixel check takes its picture right away; exports keep a moment for the last paint.
  if (!quick) await sleep(100)
}

/**
 * The page behind File > Export > PDF and PNG, in a window nobody sees.
 * PDF: every page stacked, one printed page each. PNG: one page at a time, the main process says which.
 */
export function PrintWindow(): React.JSX.Element {
  const [job, setJob] = useState<{ deck: Deck; steps: PrintSteps; single: boolean; quick: boolean } | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const pages = useMemo(() => (job ? printPages(job.deck, job.steps) : []), [job])

  useEffect(() => {
    const off = window.scistage.onPrintShow((index) => setShown(index))
    void window.scistage.printInfo().then((info) => {
      const parsed = info ? parseDeck(info.deckJson) : null
      if (info && parsed?.ok) setJob({ deck: parsed.deck, steps: info.steps, single: info.single, quick: info.quick === true })
    })
    return off
  }, [])

  // The page size for the PDF comes from the deck's canvas, so there is never a white edge.
  useLayoutEffect(() => {
    if (!job) return
    const { width, height } = job.deck.canvas
    const style = document.createElement('style')
    style.textContent = `@page { size: ${width}px ${height}px; margin: 0 } html, body, #root { width: ${width}px; height: auto; margin: 0; padding: 0; overflow: visible; background: var(--deck-paper) } .print-page { width: ${width}px; height: ${height}px }`
    document.head.append(style)
    return () => style.remove()
  }, [job])

  useEffect(() => {
    if (!job) return
    if (job.single && shown === null) return
    let stale = false
    void settled(job.quick).then(() => {
      if (!stale) window.scistage.printReady(job.single ? shown! : -1)
    })
    return () => {
      stale = true
    }
  }, [job, shown])

  if (!job) return <div />
  const visible = job.single ? (shown === null ? [] : [shown]) : pages.map((_, i) => i)
  return (
    <div className="print-root">
      {visible.map((i) => {
        const page = pages[i]
        const slide = page ? job.deck.slides[page.slide] : undefined
        if (!page || !slide) return null
        return (
          <div className="print-page" key={i} data-page={i}>
            <Stage deck={job.deck} slide={slide} number={page.slide + 1} step={page.step} stillVideos />
          </div>
        )
      })}
    </div>
  )
}
