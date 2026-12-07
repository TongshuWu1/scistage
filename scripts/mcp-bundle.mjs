// Packs the MCP bridge into resources/mcp/scistage.mcpb, the Claude Desktop extension (spec M1, section 5).
// Run after `vite build -c vite.mcp.config.ts` (see "build" in package.json).
//
// An .mcpb is a zip with manifest.json and the server. Claude Desktop runs Node servers with its own
// Node, so the bundle holds only the one bridge file and the icon. Format: https://github.com/modelcontextprotocol/mcpb
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'resources', 'mcp')
const stage = join(root, 'out', 'mcpb')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
// The tool list shown on Claude Desktop's install screen comes from the same file the bridge serves.
// (Node 22.18 and later run TypeScript files without a build step; tools.ts imports nothing.)
const { TOOLS } = await import('../src/mcp/tools.ts')

rmSync(stage, { recursive: true, force: true })
mkdirSync(join(stage, 'server'), { recursive: true })
copyFileSync(join(out, 'scistage-mcp.js'), join(stage, 'server', 'scistage-mcp.js'))
copyFileSync(join(root, 'build', 'icon.png'), join(stage, 'icon.png'))

const manifest = {
  manifest_version: '0.3',
  name: 'scistage',
  display_name: 'SciStage',
  // The app's version, so each release's extension reads as newer than one installed from an earlier release.
  version: pkg.version,
  description: 'Let Claude edit the presentation open in SciStage while you watch: read slides, look at them, and change them with undo.',
  long_description:
    'Connects Claude to the SciStage presentation app running on this PC. Claude can read the open presentation, take pictures of its slides, check them for problems, change them through the same commands as the app\'s own menus (each change is one undo step in SciStage), and start new presentations. It cannot open other files or run code. SciStage must be running, with "Allow AI apps on this PC to edit my presentations" turned on (Help > Connect an AI App…).',
  author: { name: pkg.author, url: pkg.homepage },
  homepage: pkg.homepage,
  repository: { type: 'git', url: `${pkg.homepage}.git` },
  license: pkg.license,
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/scistage-mcp.js',
    mcp_config: { command: 'node', args: ['${__dirname}/server/scistage-mcp.js'], env: { SCISTAGE_MCP_ROUTE: 'claude-desktop-extension' } }
  },
  tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
  // The bridge lists what the running app sends (thin bridge), so the list above is only what this version ships with.
  tools_generated: true,
  keywords: ['presentation', 'slides', 'science', 'scistage'],
  compatibility: { platforms: ['win32', 'darwin'], runtimes: { node: '>=18.0.0' } }
}
writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

const cli = join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js')
execFileSync(process.execPath, [cli, 'validate', join(stage, 'manifest.json')], { stdio: 'inherit' })
rmSync(join(out, 'scistage.mcpb'), { force: true })
execFileSync(process.execPath, [cli, 'pack', stage, join(out, 'scistage.mcpb')], { stdio: 'inherit' })
console.log('Wrote', join(out, 'scistage.mcpb'))
