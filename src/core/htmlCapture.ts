/**
 * Spec I2, the capture half of the HTML deck importer: what the hidden import window records about an
 * HTML deck, as plain JSON. It says nothing about SciStage objects yet. Turning a captured slide
 * into objects (spec I 6.5) and the pixel check (6.3 step 8) come after the format 5 model (I1).
 *
 * Pure functions only (no DOM, no Electron), so they are unit tested.
 */

/** An element of the page around the slides: html > body > … > the slide's parent (spec I 3.4). */
export interface FrameElement {
  tag: string
  classes: string[]
  id?: string
  /** Kept attributes: data-*, aria-*, role, title, lang, dir. Never on* or style. */
  attrs: Record<string, string>
  /** The inline style, as written. */
  style?: string
}

/** One element of a slide as the page drew it, for classifying it later (spec I 6.5). */
export interface CapturedElement {
  /** Child indexes from the slide element, "0/3/1". The slide itself is "". */
  path: string
  tag: string
  display: string
  position: string
  visibility: string
  opacity: number
  fontSize: number
  fontWeight: number
  color: string
  /** Box in CSS pixels, from the slide's top-left corner. */
  x: number
  y: number
  w: number
  h: number
  /** Not in the HTML as written: a script made it (spec I 6.3 step 4). */
  madeByCode?: boolean
}

/** What changed on one press of Next, by element (spec I 6.3 step 3). Paths as in CapturedElement. */
export interface StepDiff {
  /** Became visible. Only the outermost of a visible subtree is listed. */
  shown: string[]
  /** Stopped being visible. */
  hidden: string[]
  /** Classes added and removed. */
  classes: { path: string; added: string[]; removed: string[] }[]
  /** Moved or resized by more than 2 px. Only the outermost is listed. */
  moved: string[]
  /** The CSS transitions that started on the press, by element path (spec I 8: how an element came in). Absent in older captures. */
  ran?: Record<string, TransitionRan>
}

/** What clicking one element did, at the slide's last step. */
export interface ClickInteraction {
  /** The element that listens for clicks. */
  path: string
  /** What changed when it was clicked once. */
  diff: StepDiff
  /** A second click put everything back (a toggle). */
  toggles: boolean
}

/** The CSS transitions one element ran on a press, taken together. */
export interface TransitionRan {
  /** The properties that moved, such as ["opacity", "transform"]. */
  props: string[]
  /** The longest duration and its delay, in milliseconds. */
  ms: number
  delay: number
  /** The CSS timing function of the longest one ("ease", "cubic-bezier(…)"). */
  ease: string
  /** Start and end values of opacity, transform and translate, as CSS text. */
  from: { opacity?: string; transform?: string; translate?: string }
  to: { opacity?: string; transform?: string; translate?: string }
}

/**
 * The slide as a plain tree, for turning it into objects where there is no DOM (the main process, tests).
 * A text node is a string. `path` is the element's place in the live slide (the key of `elements`).
 */
export type CapturedNode = string | CapturedElementNode
export interface CapturedElementNode {
  tag: string
  path: string
  /** Every attribute as captured; addresses already point into assets/ where the file was copied. */
  attrs: Record<string, string>
  children: CapturedNode[]
  /** An <svg> is kept whole, as markup: its children are not listed. */
  outer?: string
}

export interface CapturedSlide {
  index: number
  /** The slide element at its last step, with posters for canvases and videos, scripts and notes taken out. Addresses point into assets/. */
  html: string
  /** The same, as a tree. Absent in captures made before the mapping half. */
  tree?: CapturedElementNode
  tag: string
  /** The slide's own id in the page, if any. */
  id?: string
  /** The slide's computed display while it showed (decks hide the others with display: none). */
  display: string
  /** Where the slide sat inside the frame, in CSS pixels at the import size. */
  box: { x: number; y: number; w: number; h: number }
  /** Index into CapturedDeck.frames. */
  frame: number
  /** The recorded steps, in order. Empty for a slide without steps. Null if they could not be recorded. */
  steps: StepDiff[] | null
  /**
   * Elements that change when clicked (spec I 8: the RL card that opens), found by their click listeners
   * and clicked once at the last step. Kept for A3 click triggers. Absent in older captures.
   */
  clicks?: ClickInteraction[]
  elements: CapturedElement[]
  /** Speaker notes found on the slide (reveal aside.notes, data-notes, .notes, .note), as plain text. */
  notes: string
  /** Screenshot of the original at the last step, under .scistage/import/. */
  screenshot: string
  /** Pictures standing in for canvases and videos, by element path. */
  posters: { path: string; kind: 'canvas' | 'video' | 'frame'; file: string }[]
}

export interface CapturedResource {
  /** The address as the page resolved it. */
  url: string
  /** Where the copy is, relative to the deck folder ("assets/KaTeX_Main-Regular.woff2"; always directly inside assets/), or null when it failed. */
  file: string | null
  kind: 'image' | 'media' | 'font' | 'css' | 'script' | 'other'
  bytes: number
  error?: string
}

export interface CapturedScript {
  /** "assets/chart.umd.js" for a file, or null for an inline script. */
  file: string | null
  /** The original address of a file. */
  src?: string
  /** The text of an inline script. */
  text?: string
  type?: string
  /** The script element's id: data scripts are read by it (getElementById('data').textContent). */
  id?: string
}

export interface CapturedDeck {
  format: 'scistage-captured-deck'
  version: 1
  source: {
    /** The file that was imported, as the user chose it. */
    file: string
    title: string
    /** How the slides were found: "reveal.js", "go(i)", or "generic:SECTION.slide". */
    how: string
    /** How the deck was moved through: "Space", "ArrowRight", or "direct" when keys did not work. */
    driven: string
  }
  /** The slide size the deck was captured at, in CSS pixels (spec I 6.2). */
  size: { width: number; height: number }
  /** True when the slides follow the window (frozen at a design size); false for fixed-size decks. */
  responsive: boolean
  /** The root font size in px (for --ss-rem). */
  rem: number
  frames: FrameElement[][]
  slides: CapturedSlide[]
  /** The deck's CSS after its scripts ran, with spec I 3.3's rules applied. Addresses point into assets/. */
  css: { slide: string; doc: string }
  scripts: CapturedScript[]
  /** Ids of the elements outside the slides and their frame chain, which the import leaves out (spec I 7.4: deck.codeStubs). */
  removedIds?: string[]
  /** Spec I 9, a page SciStage exported: each data-ss-id element as written in the page (before any script ran). */
  sourceElements?: { elements: Record<string, string>; roots?: Record<string, string[]> }
  resources: CapturedResource[]
  report: ImportReport
}

export interface ImportReport {
  slides: number
  steps: number
  /** Slides whose steps could not be recorded by pressing Next. */
  slidesWithoutSteps: number[]
  /** Slides with click handlers whose clicks were not tried: the deck showed a different number of steps the second time. */
  clicksNotProbed?: number[]
  elements: number
  madeByCode: number
  canvases: number
  videos: number
  iframes: number
  resources: { copied: number; failed: { url: string; error: string }[] }
  stylesheets: { read: number; fetched: string[]; failed: { url: string; error: string }[] }
  scripts: number
  notes: number
  pageErrors: string[]
  seconds: number
  /** Seconds per part of the import ("recording clicks", "capturing slides"…), to see where the time goes. */
  timings?: Record<string, number>
}

// ---- steps ----------------------------------------------------------------------

/** What the page reports about one element of the showing slide, to tell steps apart. */
export interface ElementState {
  path: string
  visible: boolean
  classes: string
  x: number
  y: number
  w: number
  h: number
}

const isInside = (path: string, outer: string): boolean => outer === '' ? path !== '' : path.startsWith(outer + '/')
/** Keep only the outermost paths: a child of a listed element is already covered by it. */
export function outermost(paths: string[]): string[] {
  const sorted = [...new Set(paths)].sort((a, b) => a.split('/').length - b.split('/').length)
  const out: string[] = []
  for (const p of sorted) if (!out.some((o) => isInside(p, o))) out.push(p)
  return out.sort(byPath)
}
const byPath = (a: string, b: string): number => {
  const x = a === '' ? [] : a.split('/').map(Number)
  const y = b === '' ? [] : b.split('/').map(Number)
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return x.length - y.length
}

/** What changed between two states of the same slide. */
export function diffStates(before: ElementState[], after: ElementState[]): StepDiff {
  const old = new Map(before.map((e) => [e.path, e]))
  const shown: string[] = []
  const hidden: string[] = []
  const classes: StepDiff['classes'] = []
  const moved: string[] = []
  for (const e of after) {
    const b = old.get(e.path)
    if (!b) {
      if (e.visible) shown.push(e.path)
      continue
    }
    if (e.visible && !b.visible) shown.push(e.path)
    if (!e.visible && b.visible) hidden.push(e.path)
    if (e.classes !== b.classes) {
      const was = new Set(b.classes.split(/\s+/).filter(Boolean))
      const now = new Set(e.classes.split(/\s+/).filter(Boolean))
      const added = [...now].filter((c) => !was.has(c))
      const removed = [...was].filter((c) => !now.has(c))
      if (added.length > 0 || removed.length > 0) classes.push({ path: e.path, added, removed })
    }
    if (e.visible && b.visible && (Math.abs(e.x - b.x) > 2 || Math.abs(e.y - b.y) > 2 || Math.abs(e.w - b.w) > 2 || Math.abs(e.h - b.h) > 2)) moved.push(e.path)
  }
  const fresh = new Set(outermost(shown))
  return { shown: [...fresh], hidden: outermost(hidden), classes, moved: outermost(moved).filter((p) => ![...fresh].some((f) => p === f || isInside(p, f))) }
}

export const isEmptyDiff = (d: StepDiff): boolean => d.shown.length === 0 && d.hidden.length === 0 && d.classes.length === 0 && d.moved.length === 0
/** A press that only moved things (an animation still running, a clock) is not a step. */
export const isStep = (d: StepDiff): boolean => d.shown.length > 0 || d.hidden.length > 0 || d.classes.length > 0

// ---- size (spec I 6.2) ---------------------------------------------------------------

export const DEFAULT_DESIGN_SIZE = { width: 1600, height: 900 }

/** The window sizes offered for a deck that fills the window (the import dialog's size cards). */
export const DESIGN_SIZES = [
  { width: 1280, height: 720, label: 'small laptop' },
  { width: 1600, height: 900, label: 'laptop' },
  { width: 1920, height: 1080, label: 'large screen' }
] as const

// ---- the import's progress, as the import dialog shows it -------------------------------------

/** The seven named steps of an import, in the order they run. */
export const IMPORT_STEPS = ['open', 'find', 'capture', 'copy', 'objects', 'check'] as const
export type ImportStep = (typeof IMPORT_STEPS)[number]
export const IMPORT_STEP_NAMES: Record<ImportStep, string> = {
  open: 'Open the deck',
  find: 'Find the slides',
  capture: 'Reading slides and clicks',
  copy: 'Copy pictures, fonts and files',
  objects: 'Turn elements into objects',
  check: 'Check every slide against the original'
}
/** How long each step takes, in seconds, measured on the 31-slide RL deck: what the time left is guessed from. */
export const IMPORT_STEP_WEIGHTS: Record<ImportStep, number> = { open: 4, find: 1, capture: 12, copy: 2, objects: 1, check: 6 }

export type ImportEvent =
  | { kind: 'step'; step: ImportStep; state: 'start' | 'done'; note?: string }
  | { kind: 'count'; step: ImportStep; done: number; total: number }
  /** A slide was captured: a small picture of it, as a PNG data URL. */
  | { kind: 'thumb'; index: number; total: number; png: string }

/** Share of the import done (0 to 1), from the steps done and the count of the current one. */
export function importFraction(done: Set<ImportStep>, current: ImportStep | null, count: { done: number; total: number } | null): number {
  const all = IMPORT_STEPS.reduce((a, s) => a + IMPORT_STEP_WEIGHTS[s], 0)
  let got = 0
  for (const s of IMPORT_STEPS) if (done.has(s)) got += IMPORT_STEP_WEIGHTS[s]
  if (current && !done.has(current) && count && count.total > 0) got += IMPORT_STEP_WEIGHTS[current] * Math.min(1, count.done / count.total)
  return Math.min(1, got / all)
}

/** What the import dialog's report sheet shows (the full report is the html file). */
export interface ImportSummary {
  title: string
  slides: number
  seconds: number
  /** The folder the deck was saved in, for the person to read. */
  folder: string
  /** Slides within the pixel limit, of `checked`; null when the check could not run. */
  same: number | null
  checked: number
  editable: number
  keptAsHtml: number
  clicks: number
  /** Of those clicks, how many became click steps with animations in the SciStage deck (spec I4). */
  beats: number
  /** Things on slides that open or change when clicked (A3 click triggers the import made). */
  triggers?: number
  copied: number
  missing: string[]
  /** Slides that look different, worst first, with small pictures (PNG data URLs) and the areas as fractions of the slide. */
  different: { slide: number; name: string; differs: number; why: string; original: string; ours: string; boxes: { x: number; y: number; w: number; h: number }[] }[]
  madeByCode: { objects: number; slides: number; lines: string[] }
  keptBecause: { why: string; count: number }[]
  /** The deck's scripts kept in the deck (code that runs, data blocks it reads), and those left out with why. */
  scripts: { kept: number; data: number; dropped: { name: string; why: string }[]; added?: string[] }
  notMapped: string[]
  /** Spec I 9, a page SciStage exported: what changed since (objects kept as they were, edited, new, removed). */
  roundTrip?: { unchanged: boolean; kept: number; edited: number; added: number; removed: number; lines: string[] }
}

/** A rough time for an import, in seconds, from the number of slides (the start dialog's footer). */
export const importSecondsFor = (slides: number): number => Math.round(8 + slides * 1.3)

/** How the slides were found, in words for a person (never a function name). */
export function foundHow(how: string): string {
  if (how === 'SciStage export') return 'a page SciStage exported'
  if (how.startsWith('reveal')) return 'a reveal.js deck'
  if (how.includes('go(i)')) return "from the deck's own navigation"
  if (how.startsWith('generic')) return 'sections of the page'
  return 'found in the page'
}

/**
 * The size to capture at. A framework's own size wins; then a slide whose layout size stays the same
 * in two different windows (a fixed stage); anything else follows the window and is frozen at the design size.
 */
export function chooseSize(m: { framework: { width: number; height: number } | null; atDesign: { width: number; height: number }; atOther: { width: number; height: number } }, design: { width: number; height: number }): { size: { width: number; height: number }; responsive: boolean } {
  if (m.framework && m.framework.width > 0 && m.framework.height > 0) return { size: { width: Math.round(m.framework.width), height: Math.round(m.framework.height) }, responsive: false }
  const same = Math.abs(m.atDesign.width - m.atOther.width) <= 2 && Math.abs(m.atDesign.height - m.atOther.height) <= 2
  if (same && m.atDesign.width >= 320 && m.atDesign.height >= 180) return { size: { width: Math.round(m.atDesign.width), height: Math.round(m.atDesign.height) }, responsive: false }
  return { size: { ...design }, responsive: true }
}

// ---- file names ----------------------------------------------------------------------

/** A file name for a copied resource: the original's name, cleaned, made unique among `taken`. */
export function assetName(url: string, taken: Set<string>, fallback = 'file'): string {
  let base = fallback
  try {
    const u = new URL(url)
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '')
    if (last) base = last
  } catch {
    // Not an address: a plain name, as the posters use.
    const last = url.split(/[?#]/)[0]!.split('/').filter(Boolean).pop()
    if (last) base = last
  }
  base = base.replace(/[^\w.\-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || fallback
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem}-${n}${ext}`
  taken.add(name.toLowerCase())
  return name
}

/** What kind of resource an address is, by its extension. */
export function resourceKind(url: string): CapturedResource['kind'] {
  const path = url.split(/[?#]/)[0]!.toLowerCase()
  if (/\.(woff2?|ttf|otf|eot)$/.test(path)) return 'font'
  if (/\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/.test(path)) return 'image'
  if (/\.(mp4|webm|ogg|ogv|mov|m4v|mp3|wav|m4a|aac|flac|vtt)$/.test(path)) return 'media'
  if (/\.css$/.test(path)) return 'css'
  if (/\.m?js$/.test(path)) return 'script'
  return 'other'
}

// ---- report ----------------------------------------------------------------------

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const percent = (f: number): string => `${(f * 100).toFixed(f < 0.01 ? 2 : 1)} %`
function pixelCell(x: ReportExtra, i: number): string {
  const p = x.pixels?.find((q) => q.slide === i)
  if (!p) return '<td>not checked</td>'
  return `<td${p.differs > x.pixelLimit ? ' class="bad"' : ''}>${percent(p.differs)}${p.differs > x.pixelLimit ? ' — differs' : ''}</td>`
}
function pixelPictures(x: ReportExtra): string {
  const bad = (x.pixels ?? []).filter((p) => p.picture)
  if (bad.length === 0) return ''
  return `<h2>Slides that do not match (original left, SciStage right, differences outlined)</h2>\n${bad.map((p) => `<h3>Slide ${p.slide + 1}: ${percent(p.differs)}</h3><img class="cmp" src="${esc(p.picture!.replace(/^\.scistage\//, ''))}" alt="Slide ${p.slide + 1}">`).join('\n')}`
}
function extraHtml(x: ReportExtra, list: (items: string[]) => string): string {
  const kinds = Object.entries(x.objects).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`)
  const why = Object.entries(x.htmlBecause).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`)
  const over = (x.pixels ?? []).filter((p) => p.differs > x.pixelLimit).length
  const check = x.pixels === null ? `Not done${x.pixelError ? `: ${x.pixelError}` : ''}.` : `${(x.pixels.length - over)} of ${x.pixels.length} slides match the original within ${percent(x.pixelLimit)} of their pixels.`
  return `<h2>The SciStage deck</h2>
<p>${esc(x.deckFile)}</p>
<p>${x.editable} objects you can click and edit, ${x.keptAsHtml} kept as HTML or code.</p>
<h3>Objects by kind</h3>
${list(kinds)}
<h3>Kept as HTML, and why</h3>
${list(why)}
<h3>Sections</h3>
${list(x.sections)}
<h3>Not brought in</h3>
${list(x.notMapped)}
<h3>The deck's code</h3>
<p>${x.code ? `${x.code.kept} ${x.code.kept === 1 ? 'script is' : 'scripts are'} kept with the deck and ${x.code.kept === 1 ? 'runs' : 'run'} in the slide show (never in the editor).${x.code.data ? ` ${x.code.data} data ${x.code.data === 1 ? 'block is' : 'blocks are'} kept for the code to read.` : ''}` : 'Not looked at.'}</p>
${x.code?.added?.length ? x.code.added.map((a) => `<p>${esc(a)}</p>`).join('\n') + '\n' : ''}${x.code && x.code.dropped.length > 0 ? `<p>Left out:</p>\n${list(x.code.dropped.map((d) => `${d.name}: ${d.why}`))}` : ''}
<h2>Check against the original</h2>
<p>${esc(check)}</p>`
}

/** The elements flagged as made by code, by slide, at most 300 lines. */
function madeList(d: CapturedDeck): string {
  const lines: string[] = []
  for (const s of d.slides) {
    const made = s.elements.filter((e) => e.madeByCode)
    if (made.length === 0) continue
    const shown = made.slice(0, 40).map((e) => `${e.tag} at ${e.path === '' ? 'the slide' : e.path}`)
    lines.push(`Slide ${s.index + 1}: ${made.length} — ${shown.join(', ')}${made.length > 40 ? ', …' : ''}`)
    if (lines.length >= 300) break
  }
  return lines.length === 0 ? '<p class="none">None.</p>' : `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`
}

/** The import report as a small HTML page, saved next to the capture. */
/** What the mapping half adds to the report: the objects made, and the pixel check (6.3 steps 5 to 9). */
export interface ReportExtra {
  deckFile: string
  objects: Record<string, number>
  editable: number
  keptAsHtml: number
  htmlBecause: Record<string, number>
  sections: string[]
  notMapped: string[]
  /** The deck's scripts (spec I 7.1): kept to run in the slide show, and left out with why. */
  code?: { kept: number; data?: number; dropped: { name: string; why: string }[]; added?: string[] }
  /** Per slide: the share of pixels that differ from the original, and a side-by-side picture when it is over the limit. */
  pixels: { slide: number; differs: number; picture?: string }[] | null
  pixelLimit: number
  pixelError?: string
}

export function reportHtml(d: CapturedDeck, x?: ReportExtra): string {
  const r = d.report
  const row = (k: string, v: string | number): string => `<tr><th>${esc(k)}</th><td>${typeof v === 'number' ? v : esc(v)}</td></tr>`
  const list = (items: string[]): string => (items.length === 0 ? '<p class="none">None.</p>' : `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Import report: ${esc(d.source.title)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#1a1d23}th{text-align:left;padding-right:24px;font-weight:600}td,th{padding:3px 0}h2{margin-top:28px}.none{color:#59616d}table.slides td{padding-right:16px}td.bad{color:#b42318;font-weight:600}img.cmp{max-width:100%;border:1px solid #c9ced6;margin:8px 0 20px}</style>
</head><body>
<h1>Import report: ${esc(d.source.title)}</h1>
<p>${esc(d.source.file)}</p>
<table>
${row('Slides found', r.slides)}
${row('How they were found', d.source.how)}
${row('Moved through with', d.source.driven)}
${row('Size', `${d.size.width} × ${d.size.height}${d.responsive ? ' (follows the window; frozen at this size)' : ' (the deck’s own size)'}`)}
${row('Steps found', r.steps)}
${row('Elements on slides', r.elements)}
${row('Made by code', r.madeByCode)}
${row('Canvases (kept as pictures)', r.canvases)}
${row('Videos', r.videos)}
${row('Embedded pages (iframes)', r.iframes)}
${row('Slides with notes', r.notes)}
${row('Scripts', r.scripts)}
${row('Resources copied', r.resources.copied)}
${row('Stylesheets read', r.stylesheets.read)}
${row('Time', `${r.seconds.toFixed(1)} s`)}
</table>
${x ? extraHtml(x, list) : ''}
<h2>Slides</h2>
<table class="slides"><tr><th>#</th><th>Steps</th><th>Elements</th><th>Notes</th>${x?.pixels ? '<th>Differs from the original</th>' : ''}</tr>
${d.slides.map((s) => `<tr><td>${s.index + 1}</td><td>${s.steps === null ? 'not recorded' : s.steps.length}</td><td>${s.elements.length}</td><td>${s.notes ? 'yes' : ''}</td>${x?.pixels ? pixelCell(x, s.index) : ''}</tr>`).join('\n')}
</table>
${x?.pixels ? pixelPictures(x) : ''}
<h2>Resources that could not be copied</h2>
${list(r.resources.failed.map((f) => `${f.url}: ${f.error}`))}
<h2>Stylesheets fetched by SciStage (the page could not read them)</h2>
${list(r.stylesheets.fetched)}
<h2>Stylesheets that could not be read</h2>
${list(r.stylesheets.failed.map((f) => `${f.url}: ${f.error}`))}
<h2>Where the time went</h2>
${list(Object.entries(r.timings ?? {}).map(([k, v]) => `${k}: ${v.toFixed(1)} s`))}
<h2>Made by the deck’s code (a guess: please check)</h2>
<p class="none">Elements that are not in the file as written. The deck’s code will make them again in the player; they are not imported as objects.</p>
${madeList(d)}
<h2>Slides whose steps could not be recorded</h2>
${list(r.slidesWithoutSteps.map((i) => `Slide ${i + 1}`))}
<h2>Errors in the deck’s own code</h2>
${list(r.pageErrors)}
</body></html>
`
}
