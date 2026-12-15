/**
 * Guards the strings that must never drift apart. Every one of them has broken a real
 * plugin before:
 * - the npm package name vs. the client bundle id (a mismatch mounts nothing);
 * - the patch package name vs. the installed name (a mismatch fails activation);
 * - a YAML-unquoted scoped name (the parser refuses `@` as a bare scalar).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GIT_NAMESPACE, PACKAGE_NAME, TAB_ID, TAB_KIND } from '../src/shared'

const root = process.cwd()
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')

describe('assembly identity', () => {
  it('agrees on the package name across the manifest, shared constants and the bundler', () => {
    const manifest = JSON.parse(read('package.json')) as { name: string; main: string }
    expect(manifest.name).toBe(PACKAGE_NAME)
    expect(read('tsdown.config.ts')).toContain(`const ID = '${PACKAGE_NAME}'`)
    expect(manifest.main).toBe('lib/index.js')
  })

  it('declares the client bundle the loader expects', () => {
    const manifest = JSON.parse(read('package.json')) as {
      exports: Record<string, { default: string }>
      dsh: { bundle?: { patch?: string }, client?: { platform?: string, inject?: string[] } }
    }
    expect(manifest.exports['./client']?.default).toBe('./lib/client.js')
    expect(manifest.dsh.client?.platform).toBe('web')
    expect(manifest.dsh.client?.inject?.length ?? 0).toBeGreaterThan(0)
    expect(manifest.dsh.bundle?.patch).toBe('./cordis.patch.yml')
  })

  it('injects the 0.3 client module packages and runs on React 19', () => {
    const manifest = JSON.parse(read('package.json')) as {
      dsh: { client: { inject: string[] } }
      peerDependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    // ui-slots / ui-primitives / ui-dockkit became immediately-loaded dynamic packages in
    // 0.2.3-alpha.2; the right-sidebar tab registers through all three.
    for (const name of [
      '@deepseek-ai/dsh-client-ui-slots',
      '@deepseek-ai/dsh-client-ui-primitives',
      '@deepseek-ai/dsh-client-ui-dockkit',
    ]) expect(manifest.dsh.client.inject).toContain(name)
    expect(manifest.peerDependencies.react).toBe('^19.3.1')
    expect(manifest.devDependencies['@types/react']).toBe('~19.3.4')
  })

  it('quotes the scoped package name in the composition patch', () => {
    const patch = read('cordis.patch.yml')
    expect(patch).toContain(`name: '${PACKAGE_NAME}'`)
    expect(patch).toContain('- id: git-review')
    // A bare `@` scalar is what crashes `dsh web` while parsing the patch.
    expect(patch).not.toMatch(/name:\s+@/u)
  })

  it('declares the DSH 0.3 engine range and the Node the platform requires', () => {
    const manifest = JSON.parse(read('package.json')) as { engines?: { dsh?: string; node?: string } }
    // 0.3.0-rc.1 is the floor: the caret range also admits later 0.3 prereleases and 0.3.0.
    expect(manifest.engines?.dsh).toBe('^0.3.0-rc.1')
    // DSH 0.2.3-alpha.1 raised the Node floor to 24.22.3 (or 26.13.1); mirror it here.
    expect(manifest.engines?.node).toBe('^24.22.3 || >=26.13.1')
  })

  it('keeps the tab id and kind unique to this package', () => {
    expect(TAB_ID).toBe(PACKAGE_NAME)
    expect(TAB_KIND).toBe('git-review')
    expect(GIT_NAMESPACE).toBe('gitReview')
  })
})
