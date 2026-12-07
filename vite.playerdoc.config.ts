import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The player of an exported HTML deck (spec I 9): ONE script, written into the page after the deck JSON.
 * Its styles go into shadow roots as text (?inline), so nothing touches the deck's own page.
 */
export default defineConfig({
  resolve: { alias: { '@core': resolve('src/core') } },
  plugins: [react()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: resolve('out/player-doc'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: { entry: resolve('src/player/doc.tsx'), formats: ['es'], fileName: () => 'player-doc.js' },
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
})
