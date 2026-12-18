/**
 * Hot-reload regression for the build-time CSS module injection.
 *
 * The panel's CSS is injected by the `dsh-css-modules-inline` build plugin as a
 * `<style data-plugin-css="<package>/<file>">` tag. A plugin hot update runs the new
 * bundle in the same document where the previous style tag is still attached, so the
 * injected snippet must replace that tag's text instead of skipping injection when a
 * tag already exists. The old snippet only created a tag when `querySelector(...)`
 * returned null, which left every updated contrast/rule on the old stylesheet until a
 * full page refresh.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { beforeAll, describe, expect, it } from 'vitest'
import configs from '../tsdown.config'
import { PACKAGE_NAME } from '../src/shared'

const root = process.cwd()
const cssFile = 'src/client/panel.module.css'
const tagId = `${PACKAGE_NAME}/panel.module.css`
const styleSelector = `style[data-plugin-css="${tagId}"]`
const oldCss = '.GMAXwG_oldRule{color:red}'

interface CssPlugin {
  name: string
  resolveId(source: string, importer?: string): Promise<string | null> | string | null
  load(this: { addWatchFile(file: string): void }, id: string): Promise<string | null> | string | null
}

/** Locate the CSS plugin inside the real client bundle config. */
function cssPlugin(): CssPlugin {
  const client = (configs as unknown as { name?: string; plugins?: unknown[] }[]).find(
    (config) => config.name === `${PACKAGE_NAME}/client`,
  )
  expect(client, 'client bundle config must exist').toBeDefined()
  const plugin = ((client?.plugins ?? []) as { name?: string }[]).find(
    (candidate) => candidate?.name === 'dsh-css-modules-inline',
  )
  expect(plugin, 'dsh-css-modules-inline plugin must exist').toBeDefined()
  return plugin as CssPlugin
}

/** Run the plugin's real resolveId/load pair to obtain the generated module source. */
async function generatedSnippet(): Promise<string> {
  const plugin = cssPlugin()
  const resolved = await plugin.resolveId('panel.module.css', resolve(root, 'src/client/panel.tsx'))
  expect(resolved, 'CSS module must resolve to a virtual id').toBeTruthy()
  const snippet = await plugin.load.call({ addWatchFile() {} }, resolved as string)
  expect(typeof snippet, 'plugin load must return the generated module').toBe('string')
  return snippet as string
}

/** Drop the trailing `export default {...}` and execute the injection code against a DOM. */
function executeSnippet(snippet: string, document: Document): void {
  const body = snippet.slice(0, snippet.lastIndexOf('export default'))
  expect(body.length, 'generated snippet must contain an injection body').toBeGreaterThan(0)
  const run = new Function('document', body) as (doc: Document) => void
  run(document)
}

/** Read the transformed CSS literal out of the generated snippet. */
function generatedCss(snippet: string): string {
  const match = /^const css = (".*");$/mu.exec(snippet)
  expect(match?.[1], 'generated snippet must declare the CSS literal').toBeDefined()
  return JSON.parse(match?.[1] ?? '""') as string
}

function documentWith(initialHead: string): Document {
  return new JSDOM(`<!doctype html><html><head>${initialHead}</head><body></body></html>`).window.document
}

function oldTagMarkup(): string {
  return `<style data-plugin="${PACKAGE_NAME}" data-plugin-css="${tagId}">${oldCss}</style>`
}

describe('CSS module hot-update injection', () => {
  let snippet = ''
  let expectedCss = ''

  beforeAll(async () => {
    snippet = await generatedSnippet()
    expectedCss = generatedCss(snippet)
    expect(expectedCss.length).toBeGreaterThan(0)
  })

  it('creates one style tag with the current CSS and dataset when none exists', () => {
    const document = documentWith('')
    executeSnippet(snippet, document)

    const tags = document.querySelectorAll<HTMLStyleElement>(styleSelector)
    expect(tags).toHaveLength(1)
    expect(tags[0]?.textContent).toBe(expectedCss)
    expect(tags[0]?.dataset.plugin).toBe(PACKAGE_NAME)
    expect(tags[0]?.dataset.pluginCss).toBe(tagId)
  })

  it('replaces the text of an existing style tag in place instead of appending another', () => {
    const document = documentWith(oldTagMarkup())
    const before = document.querySelector<HTMLStyleElement>(styleSelector)
    expect(before?.textContent).toBe(oldCss)

    executeSnippet(snippet, document)

    const tags = document.querySelectorAll<HTMLStyleElement>(styleSelector)
    // The hot-reload failure: the old snippet saw the existing tag, skipped injection,
    // and left `oldCss` active while the new bundle's class map/rules shipped.
    expect(tags).toHaveLength(1)
    expect(tags[0]?.textContent).toBe(expectedCss)
    expect(tags[0]?.textContent).not.toBe(oldCss)
    // In-place update keeps the stylesheet node, its order and its identifying dataset.
    expect(tags[0]).toBe(before)
    expect(tags[0]?.dataset.plugin).toBe(PACKAGE_NAME)
    expect(tags[0]?.dataset.pluginCss).toBe(tagId)
  })

  it('does not rewrite the tag text when the existing stylesheet is already current', () => {
    const document = documentWith(oldTagMarkup())
    executeSnippet(snippet, document) // up-to-date stylesheet now present
    const tag = document.querySelector<HTMLStyleElement>(styleSelector)
    expect(tag).not.toBeNull()
    const textNode = tag?.firstChild
    expect(textNode).not.toBeNull()

    executeSnippet(snippet, document) // re-running the same bundle

    expect(document.querySelectorAll(styleSelector)).toHaveLength(1)
    expect(tag?.textContent).toBe(expectedCss)
    expect(tag?.firstChild).toBe(textNode)
  })

  it('generates replace-in-place code, not the create-only querySelector === null gate', () => {
    expect(snippet).not.toMatch(/querySelector\([^\n]*===\s*null/u)
    expect(snippet).toMatch(/if \(existing !== null\)/u)
    expect(snippet).toMatch(/existing\.textContent !== css/u)
    expect(snippet).toContain('existing.textContent = css')
  })

  // `lib/` is gitignored and rebuilt by `npm run build`; CI runs `test` before `build`,
  // so this built-artifact assertion is skipped on a clean checkout and enforced by
  // `npm run smoke` (which always runs after a build) as well as after a local build.
  it.skipIf(!existsSync(resolve(root, 'lib/client.js')))(
    'ships the replace-in-place injection in the built client bundle',
    () => {
      const bundle = readFileSync(resolve(root, 'lib/client.js'), 'utf8')
      expect(bundle).not.toMatch(/querySelector\([^\n]*===\s*null/u)
      expect(bundle).toMatch(/if \(existing !== null\)/u)
      expect(bundle).toMatch(/existing\.textContent !== css/u)
      expect(bundle).toContain('existing.textContent = css')
      expect(bundle).toContain('tag.dataset.pluginCss = tagId')
      expect(bundle).toContain(`JSON.stringify(tagId)`)
    },
  )
})
