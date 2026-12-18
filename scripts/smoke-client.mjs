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
const builtClient = readFileSync(resolve(root, 'lib/client.js'), 'utf8')

// Hot updates keep the previous <style> tag attached; the built snippet must replace
// that tag's text instead of skipping injection when querySelector(...) finds it (the
// old create-only `=== null` gate left updated CSS stale until a full page refresh).
if (/querySelector\([^\n]*===\s*null/u.test(builtClient)) {
  throw new Error('lib/client.js still gates CSS injection on querySelector(...) === null')
}
if (
  !/if \(existing !== null\)/u.test(builtClient)
  || !/existing\.textContent !== css/u.test(builtClient)
  || !builtClient.includes('existing.textContent = css')
) {
  throw new Error('lib/client.js is missing the replace-in-place CSS injection')
}

const calls = { tabTypes: 0, slots: 0, commands: 0, mounts: 0 }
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
/** Options every `slots.register()` call received; used to assert the explicit priority. */
const registered = []
const slots = {
  inject(_name, fn) { calls.slots += 1; const handle = fn(); return typeof handle === 'function' ? handle : dispose },
  register(options) { registered.push(options); return dispose },
}
const locale = {
  register() { return dispose },
  bind() { return (key) => key },
}
const services = {
  sidebarRight: { openTab() {} },
  sidebarRightTabs: { register() { calls.tabTypes += 1; return dispose } },
  commandUi: { register() { calls.commands += 1; return dispose } },
  remote: {
    async $mount() { calls.mounts += 1; return async () => {} },
    gitReview: {
      async status() { return { ok: true, value: { root: '/repo', status: { branch: 'main', ahead: 0, behind: 0, files: [] } } } },
      async diff() { return { ok: true, value: { patch: '', truncated: false, untracked: false } } },
    },
  },
}
const makeCtx = () => ({
  get(name) {
    if (name === 'slots') return slots
    if (name === 'locale') return locale
    return undefined
  },
  effect(fn) { const handle = fn(); return typeof handle === 'function' ? handle : dispose },
  inject(_deps, callback) {
    // A real Cordis inject scope carries the services and the context methods.
    const scope = { ...services, effect: this.effect, get: this.get, inject: this.inject }
    return callback(scope)
  },
})

const ctx = makeCtx()
exported.apply(ctx)

if (calls.slots < 2) throw new Error('expected the tab body and chip title to be registered')
if (calls.commands < 1) throw new Error('expected the /git command to be registered')
if (calls.mounts < 1) throw new Error('expected the Remote contribution to be mounted')
for (const name of ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title']) {
  const options = registered.find((candidate) => candidate.name === name)
  if (options === undefined) throw new Error(`expected a registration for ${name}`)
  if (options.priority !== 0) throw new Error(`${name} must pass an explicit priority 0, got ${String(options.priority)}`)
}

// A second apply (double bundle load / HMR) must be a no-op, not a duplicate registration.
const before = { ...calls }
exported.apply(makeCtx())
if (calls.slots !== before.slots) throw new Error('a second apply re-registered the slot entries')
if (calls.tabTypes !== before.tabTypes) throw new Error('a second apply re-registered the tab type')
if (calls.commands !== before.commands) throw new Error('a second apply re-registered the /git command')
if (calls.mounts !== before.mounts) throw new Error('a second apply re-mounted the Remote contribution')

console.log(`ok: ${manifest.name} client bundle registers apply/inject and wires the tab, /git command and gitReview Remote (idempotent re-apply)`)
