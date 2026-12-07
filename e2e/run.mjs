// Runs every e2e/*.e2e.mjs one after another (or only the ones named on the command line).
//   npm run build && npm run e2e                 on Windows or macOS
//   npm run build && xvfb-run -a npm run e2e     on Linux without a screen
// With --decks it runs the opt-in suite in e2e/decks/ instead (real decks from env variables, see
// e2e/decks/decks.mjs): npm run e2e:decks.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
if (!process.env.SCISTAGE_APP && !existsSync(join(here, '..', 'out', 'main', 'index.js'))) {
  console.error('The app is not built yet. Run "npm run build" first.')
  process.exit(1)
}
const decks = process.argv.includes('--decks')
const wanted = process.argv.slice(2).filter((a) => a !== '--decks')
const dir = decks ? join(here, 'decks') : here
const tests = readdirSync(dir).filter((f) => f.endsWith('.e2e.mjs') && (wanted.length === 0 || wanted.some((w) => f.startsWith(w)))).sort()
let failed = 0
for (const t of tests) {
  console.log(`\n=== ${t}`)
  const r = spawnSync(process.execPath, [join(dir, t)], { stdio: 'inherit', timeout: (decks ? 20 : 5) * 60 * 1000 })
  if (r.status !== 0) { failed++; console.log(`=== ${t} FAILED${r.error ? ` (${r.error.message})` : ''}`) }
}
console.log(`\n${tests.length - failed} of ${tests.length} end-to-end tests passed`)
process.exit(failed === 0 && tests.length > 0 ? 0 : 1)
