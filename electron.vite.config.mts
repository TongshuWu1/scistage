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
    // SCISTAGE_STRICT=1 (npm run e2e:strict): React's development build, so the StrictMode in main.tsx
    // mounts the page twice and double-runs effects, which shows effects that do not clean up after themselves.
    ...(process.env.SCISTAGE_STRICT === '1' ? { mode: 'development', define: { 'process.env.NODE_ENV': JSON.stringify('development') }, build: { minify: false } } : {}),
    plugins: [react()]
  }
})
