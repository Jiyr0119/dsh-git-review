/**
 * Post-build smoke check for the browser bundle.
 *
 * It answers the three questions a `build` alone cannot:
 * 1. does `lib/client.js` register itself under the exact package name?
 * 2. does the factory execute and export `apply` / `inject`?
 * 3. does `apply()` survive a minimal but realistic client context without throwing?
 *
 * It is not a replacement for a real browser run; it catches the wiring mistakes that
 * would otherwise only show up as "the tab never appears".
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

const calls = { tabs: 0, slots: 0, commands: 0, mounts: 0 }
let bundle = null

globalThis.window = {
  __ModuleLoader__: {
    load(module) { bundle = module },
  },
}

await import(pathToFileURL(resolve(root, 'lib/client.js')).href)

if (bundle === null) throw new Error('lib/client.js never called window.__ModuleLoader__.load()')
if (bundle.id !== manifest.name) {
  throw new Error(`bundle id "${bundle.id}" must equal the package name "${manifest.name}"`)
}

const exported = bundle.factory((id) => {
  if (id === 'react' || id === 'react/jsx-runtime') return require(id)
  throw new Error(`unexpected external require: ${id}`)
})

if (typeof exported.apply !== 'function') throw new Error('bundle does not export apply()')
if (!Array.isArray(exported.inject)) throw new Error('bundle does not export an inject list')

const dispose = () => {}
const slots = {
  inject(_name, fn) { calls.slots += 1; fn(); return dispose },
  register() { return {} },
}
const locale = {
  register() { return dispose },
  bind() { return (key) => key },
}
const ctx = {
  get(name) {
    if (name === 'slots') return slots
    if (name === 'locale') return locale
    return undefined
  },
  effect() {},
  inject(_deps, callback) {
    calls.tabs += 1
    return callback({
      sidebarRight: { openTab() {} },
      sidebarRightTabs: { register() { return dispose } },
      commandUi: { register() { calls.commands += 1; return dispose } },
      remote: {
        async $mount() { calls.mounts += 1; return async () => {} },
        gitReview: {
          async status() { return { ok: true, value: { root: '/repo', status: { branch: 'main', ahead: 0, behind: 0, files: [] } } } },
          async diff() { return { ok: true, value: { patch: '', truncated: false, untracked: false } } },
        },
      },
    })
  },
}

exported.apply(ctx)

if (calls.slots < 2) throw new Error('expected the tab body and chip title to be registered')
if (calls.commands < 1) throw new Error('expected the /starter command to be registered')
if (calls.mounts < 1) throw new Error('expected the Remote contribution to be mounted')

console.log(`ok: ${manifest.name} client bundle registers apply/inject and wires the tab, /git command and gitReview Remote`)
