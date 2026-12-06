import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    resolve: { alias: { '@core': resolve('src/core') } },
    // Bundle everything into main so the installer needs no node_modules at runtime.
    build: { externalizeDeps: false }
  },
  preload: {},
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@core': resolve('src/core') } },
    plugins: [react()]
  }
})
