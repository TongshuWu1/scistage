import type { CapturedScript } from './htmlCapture'
import type { DeckCode } from './schema'

/**
 * Which scripts of an imported deck SciStage keeps (spec I 7.1). Presentation frameworks, math renderers,
 * CSS generators and syntax highlighters are dropped: SciStage does their job (their output was captured).
 * Everything else is kept, in the original order, and runs in the slide show (spec I 7.2 to 7.4).
 *
 * A script is recognised by its file name or address, or, for an inline script, by being only the setup
 * call of a dropped library (`Reveal.initialize(…)`, `renderMathInElement(…)`). When in doubt it is kept:
 * kept code that fails shows in the presenter view's corner, dropped code is simply gone.
 * Data blocks (<script type="application/json" id="results">) are kept too, with their type and element id,
 * because the code reads them; they never run.
 */

export interface DroppedScript {
  name: string
  why: string
}

/** File names (or address paths) of libraries SciStage replaces, with what they are. */
const DROPPED_FILES: { re: RegExp; why: string; withReveal?: true }[] = [
  { re: /(^|\/)reveal(\.esm)?(\.min)?\.js$/i, why: 'reveal.js, the presentation framework' },
  { re: /(^|\/)reveal[-.]?(notes|markdown|highlight|math|search|zoom)(\.esm)?(\.min)?\.js$/i, why: 'a reveal.js plugin' },
  // Plain plugin names (notes.js, math.js) only next to reveal.js: on their own they may be the deck's code.
  { re: /\/plugin\/[a-z-]+\/[a-z-]+(\.esm)?(\.min)?\.js$|(^|\/)(notes|markdown|math|search|zoom)(\.esm)?(\.min)?\.js$/i, why: 'a reveal.js plugin', withReveal: true },
  { re: /(^|\/)impress(\.min)?\.js$/i, why: 'impress.js, the presentation framework' },
  { re: /(^|\/)remark(-latest)?(\.min)?\.js$/i, why: 'remark, the presentation framework' },
  { re: /(^|\/)katex(\.min)?\.js$/i, why: 'KaTeX, the math renderer' },
  { re: /(^|\/)auto-render(\.min)?\.js$/i, why: "KaTeX's auto-render" },
  { re: /(^|\/)(mathjax|tex-(mml-)?(chtml|svg)(-full)?|tex-mml-chtml|MathJax)(\.min)?\.js$/i, why: 'MathJax, the math renderer' },
  { re: /mathjax/i, why: 'MathJax, the math renderer' },
  { re: /(^|\/)(tailwind[\w.-]*|@tailwindcss\/browser[\w./@-]*)\.js$|cdn\.tailwindcss\.com/i, why: 'Tailwind, the CSS generator' },
  { re: /(^|\/)(highlight|prism)(\.min)?\.js$/i, why: 'a syntax highlighter' },
  { re: /(^|\/)(prism-[a-z-]+|languages\/[a-z-]+)(\.min)?\.js$/i, why: 'a syntax highlighter language' }
]

/** Globals of dropped libraries: an inline script that only calls these is their setup, and goes with them. */
const SETUP_GLOBALS = new Set(['Reveal', 'RevealNotes', 'RevealMarkdown', 'RevealHighlight', 'RevealMath', 'RevealZoom', 'RevealSearch', 'impress', 'remark', 'renderMathInElement', 'katex', 'MathJax', 'tailwind', 'hljs', 'Prism'])
/** Names a setup call may also use: page objects and promise steps. */
const SETUP_ALSO = new Set(['document', 'window', 'body', 'then', 'catch', 'finally'])

const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module', 'text/ecmascript', 'application/ecmascript'])

/** The file name of a script address, without its query. */
function fileName(src: string): string {
  const path = src.split(/[?#]/)[0] ?? ''
  return path.split('/').pop() || path
}

/** Comments and string contents out, so names in them do not count. Template literals count as strings. */
function codeOnly(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""')
}

/**
 * True when an inline script is only the setup of dropped libraries: it starts with one of their globals,
 * declares nothing, and every free name it uses is one of theirs (or document, window and promise steps).
 */
export function isSetupOnly(text: string): boolean {
  const code = codeOnly(text).trim()
  if (code === '') return true
  const first = /^[A-Za-z_$][\w$]*/.exec(code.replace(/^(window\.)/, ''))?.[0]
  if (!first || !SETUP_GLOBALS.has(first)) return false
  if (/\b(function|class|var|let|const|new|import|export)\b/.test(code)) return false
  // Assignments other than to a library's own settings (window.MathJax = {…}, tailwind.config = {…}).
  const assigns = [...code.matchAll(/([\w$.]+)\s*=(?![=>])/g)].map((m) => m[1]!)
  if (assigns.some((a) => !SETUP_GLOBALS.has(a.replace(/^window\./, '').split('.')[0]!))) return false
  // Free names: identifiers not after a dot and not object keys ("left:").
  for (const m of code.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)(?=\s*(:)?)/g)) {
    const name = m[2]!
    if (m[3] === ':') continue
    if (/^(true|false|null|undefined|this|return|if|else)$/.test(name)) continue
    if (/^\d/.test(name)) continue
    if (!SETUP_GLOBALS.has(name) && !SETUP_ALSO.has(name)) {
      // Arrow parameters and the like are short local names: `(e) => …`, `(deck) => …`.
      const declared = new RegExp(`\\(\\s*([\\w$]+\\s*,\\s*)*${name.replace(/\$/g, '\\$')}\\s*(,[^)]*)?\\)\\s*=>|\\b${name.replace(/\$/g, '\\$')}\\s*=>`).test(code)
      if (!declared) return false
    }
  }
  return true
}

/**
 * The deck's code as SciStage keeps it, and what was left out and why (for the import report).
 * ids are code-1, code-2… in the original order.
 */
export function deckCodeFrom(scripts: CapturedScript[]): { code: DeckCode[]; data: number; dropped: DroppedScript[] } {
  const code: DeckCode[] = []
  const dropped: DroppedScript[] = []
  let inline = 0
  let data = 0
  const revealHere = scripts.some((s) => DROPPED_FILES[0]!.re.test(s.src ?? s.file ?? ''))
  for (const s of scripts) {
    const type = (s.type ?? '').trim().toLowerCase()
    if (s.src || s.file) {
      const name = fileName(s.src ?? s.file ?? '') || 'script.js'
      const hit = DROPPED_FILES.find((d) => (!d.withReveal || revealHere) && (d.re.test(s.src ?? '') || d.re.test(name)))
      if (hit) {
        dropped.push({ name, why: hit.why })
        continue
      }
      if (!s.file) {
        dropped.push({ name, why: 'its file could not be copied' })
        continue
      }
      code.push({ id: `code-${code.length + 1}`, name, file: s.file, ...typeOf(type), ...(s.id ? { elementId: s.id } : {}) })
      if (!JS_TYPES.has(type)) data++
      continue
    }
    const text = s.text ?? ''
    if (text.trim() === '') continue
    if (!JS_TYPES.has(type)) {
      // Data the code reads (results as JSON, say): it never runs, costs nothing, and the code breaks without it.
      data++
      code.push({ id: `code-${code.length + 1}`, name: s.id ? `Data #${s.id}` : `Data block ${data}`, text, ...typeOf(type), ...(s.id ? { elementId: s.id } : {}) })
      continue
    }
    inline++
    const name = `Inline script ${inline}`
    if (isSetupOnly(text)) {
      dropped.push({ name, why: 'only sets up a library SciStage replaces' })
      continue
    }
    code.push({ id: `code-${code.length + 1}`, name, text, ...typeOf(type), ...(s.id ? { elementId: s.id } : {}) })
  }
  return { code, data, dropped }
}

/** The type kept on an entry: none for a classic script, else the original (module, or a data type). */
function typeOf(type: string): { type?: string } {
  if (type === '' || (JS_TYPES.has(type) && type !== 'module')) return {}
  return /^[A-Za-z0-9.+/-]+$/.test(type) ? { type: type.slice(0, 100) } : { type: 'text/plain' }
}

/** The name of the adapter entry below, so the report and tests can tell it from the deck's own code. */
export const DEMO_ADAPTER_NAME = 'Start demos on enter (added by SciStage)'
/** What the import report says about it, in one line. */
export const DEMO_ADAPTER_NOTE = "Added a small script so the deck's demos start when their slide opens."


/**
 * A known pattern adapted at import (spec I 7.2): slides marked data-demo="name", and code that fills a
 * `demos` object with { start, stop } and calls them from its own navigation (Tony's RL deck). SciStage
 * replaces that navigation, so nothing would start a demo. This entry, run after the deck's code, starts each
 * slide's demo when the slide shows and stops it when it is left, through the runtime's window.scistage.
 * It is ordinary deck code, so a person or an AI can read it, change it or take it out.
 */
export function demoAdapter(code: DeckCode[], demoSlides: number): DeckCode | null {
  if (demoSlides === 0) return null
  const fills = code.some((c) => !c.type && c.text !== undefined && /\bdemos\s*(\.\s*[A-Za-z_$][\w$]*|\[[^\]]+\])\s*=[^=]/.test(codeOnly(c.text).replace(/""/g, 'x')))
  if (!fills) return null
  return {
    id: `code-${code.length + 1}`,
    name: DEMO_ADAPTER_NAME,
    text: `// Added by SciStage at import (spec I 7.2). This deck started each slide's demo (data-demo) from its own
// navigation, which the slide show replaces: here a demo starts when its slide shows and stops when it is left.
;(function () {
  if (!window.scistage || typeof demos !== 'object' || !demos) return
  function demoOf(i) {
    var root = document.querySelectorAll('[data-ss-root]')[i]
    var name = root && root.getAttribute('data-demo')
    return name ? demos[name] : null
  }
  function run(d, what) {
    if (d && typeof d[what] === 'function') d[what]()
  }
  // The deck's start-up already started its first slide's demo; the show starts the right one.
  for (var k in demos) run(demos[k], 'stop')
  scistage.onLeave(function (i) { run(demoOf(i), 'stop') })
  scistage.onEnter(function (i) { run(demoOf(i), 'start') })
})()
`
  }
}
