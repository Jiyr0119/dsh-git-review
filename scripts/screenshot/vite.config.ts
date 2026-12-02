import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

/**
 * Builds the screenshot harness page into `scripts/screenshot/.out`.
 *
 * The page is served over HTTP for capture (a `type="module"` script cannot load from
 * `file://`), so `base` stays relative and the build target is a modern Chrome.
 */
const here = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: here,
  base: './',
  build: {
    outDir: fileURLToPath(new URL('./.out', import.meta.url)),
    emptyOutDir: true,
    target: 'chrome120',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
})
