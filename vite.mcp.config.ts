import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }

/**
 * The MCP bridge (spec M1): src/mcp/bridge.ts and everything it uses (the MCP SDK included) built into
 * ONE plain Node file, resources/mcp/scistage-mcp.js, with no dependencies to install. Claude Desktop runs
 * it with its own Node; Claude Code runs it with SciStage's program acting as Node.
 * scripts/mcp-bundle.mjs then packs it into scistage.mcpb.
 */
export default defineConfig({
  define: { __BRIDGE_VERSION__: JSON.stringify(version) },
  build: {
    ssr: resolve('src/mcp/bridge.ts'),
    outDir: resolve('resources/mcp'),
    emptyOutDir: true,
    target: 'node18',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: { format: 'cjs', entryFileNames: 'scistage-mcp.js', codeSplitting: false }
    }
  },
  ssr: { noExternal: true, target: 'node' }
})
