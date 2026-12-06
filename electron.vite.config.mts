import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    resolve: { alias: { '@core': resolve('src/core') } }
    // devDependencies (zod) are bundled; only "dependencies" (electron-updater) stay external
    // and are shipped in the installer's node_modules.
  },
  preload: {},
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@core': resolve('src/core') } },
    plugins: [react()]
  }
})
