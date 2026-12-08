// The app's interface takes every colour from theme/tokens.css (spec V6). This check fails if a
// colour value turns up anywhere else in src/renderer/src. Slide content is separate: its fixed
// colours live in theme/deck.css, and deck defaults in src/core.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'src', 'renderer', 'src')
const ALLOWED = new Set(['theme/tokens.css', 'theme/deck.css'])
// #rgb, #rgba, #rrggbb or #rrggbbaa, and rgb()/rgba()/hsl() colour functions.
const COLOR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?)\(/g

const files = []
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(css|tsx?|html)$/.test(n)) files.push(p) } }
walk(dir)

const found = []
for (const file of files) {
  const rel = relative(dir, file).replaceAll('\\', '/')
  if (ALLOWED.has(rel)) continue
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    // HTML entities such as &#8203; and ids in comments are not colours; skip comment lines.
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
    for (const m of line.matchAll(COLOR)) if (line[m.index - 1] !== '&') found.push(`${rel}:${i + 1}  ${m[0]}  ${line.trim().slice(0, 100)}`)
  })
}
// Spec V9: --accent is a FILL. Lines and text on the panels use --accent-text, because the fill blue
// is too dark to read on the panels (2.7 to 1). So var(--accent) may only fill an area.
const FILL = new Set(['background', 'background-color', 'fill', 'accent-color'])
const ACCENT = /([A-Za-z-]+)['"]?\s*:\s*['"]?([^;{}\n]*?)var\(--accent\)/g
const accentFound = []
const hexChecked = files.length
walk(join(root, 'src', 'player')) // the player shares tokens.css, so the same rule holds there
for (const file of files) {
  if (!/\.(css|tsx?)$/.test(file) || file.endsWith(join('theme', 'tokens.css'))) continue
  const rel = relative(root, file).replaceAll('\\', '/')
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
    for (const m of line.matchAll(ACCENT)) {
      const prop = m[1].replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
      // An inset box-shadow bar is a fill too.
      if (FILL.has(prop) || (prop === 'box-shadow' && /\binset\b/.test(m[2]))) continue
      accentFound.push(`${rel}:${i + 1}  ${prop}  ${line.trim().slice(0, 100)}`)
    }
  })
}
if (accentFound.length > 0) {
  console.error(`var(--accent) used as a line or text (${accentFound.length}); use var(--accent-text) there (spec V9):\n` + accentFound.join('\n'))
  process.exit(1)
}

// UI audit W3: no interface text under 11 px. The theme cards' tiny "Body text" is a picture of a slide, so it may.
const SMALL_OK = ['.tp-body']
const small = []
for (const file of files) {
  if (!file.endsWith('.css') || file.endsWith(join('theme', 'deck.css'))) continue
  const rel = relative(dir, file).replaceAll('\\', '/')
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line) || SMALL_OK.some((sel) => line.includes(sel))) return
    for (const m of line.matchAll(/font(?:-size)?\s*:[^;{}]*?(?:calc\()?(\d+(?:\.\d+)?)px/g)) if (Number(m[1]) < 11) small.push(`${rel}:${i + 1}  ${m[1]}px  ${line.trim().slice(0, 100)}`)
  })
}
if (small.length > 0) {
  console.error(`Interface text under 11 px (${small.length}); the floor is 11 px (UI audit W3):\n` + small.join('\n'))
  process.exit(1)
}

if (found.length > 0) {
  console.error(`Colour values outside theme/tokens.css and theme/deck.css (${found.length}):\n` + found.join('\n'))
  console.error('\nUse a token (var(--…)) instead, or add one to tokens.css.')
  process.exit(1)
}
console.log(`No colour values outside the token files (${hexChecked} files checked); var(--accent) only as a fill; no interface text under 11 px.`)
