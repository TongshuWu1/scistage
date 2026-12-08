// npm run e2e:strict [names…]: the end-to-end tests with React's development build, where the StrictMode in
// main.tsx mounts the page twice and runs every effect twice. A test that fails here but not in `npm run e2e`
// points at an effect that does not clean up after itself. Run it by hand before a release bundle; it is not on CI.
// It rebuilds the app normally at the end, so out/ never keeps the development build.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } }).status ?? 1
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'

if (run(npm, ['run', 'build']) !== 0) process.exit(1)
// Only the main window's page changes: the players and the AI bridge stay as built above.
if (run(npx, ['electron-vite', 'build'], { SCISTAGE_STRICT: '1' }) !== 0) process.exit(1)
const assets = join(root, 'out', 'renderer', 'assets')
const dev = readdirSync(assets).some((f) => f.endsWith('.js') && /react-dom(-client)?\.development/.test(readFileSync(join(assets, f), 'utf8')))
if (!dev) {
  console.error('The page was not built with React’s development build, so StrictMode would do nothing. Stopping.')
  run(npm, ['run', 'build'])
  process.exit(1)
}
const status = run(process.execPath, [join(root, 'e2e', 'run.mjs'), ...process.argv.slice(2)])
console.log('\nRebuilding the app normally, so out/ holds the production build again.')
run(npm, ['run', 'build'])
process.exit(status)
