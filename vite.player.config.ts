import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

/**
 * The player that goes inside an exported presentation: the slide renderer and the
 * slide show keys, with no editor and no Electron. It is built into ONE html file
 * (out/player/player.html), which the app fills with a deck when exporting.
 */
export default defineConfig({
  root: resolve('src/player'),
  base: './',
  resolve: { alias: { '@core': resolve('src/core') } },
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: resolve('out/player'),
    emptyOutDir: true,
    rollupOptions: { input: resolve('src/player/player.html') }
  }
})
