/**
 * Keeps the README screenshots honest: every image a README points at must exist, must be a
 * PNG, and must be the locale's own capture. A typo here is invisible until someone opens the
 * rendered page, which is the one place this plugin is advertised.
 */
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')

/** Every image path a document references, in `src="…"` or `![](…)` form. */
function imagePaths(document: string): string[] {
  const found = [
    ...[...document.matchAll(/src="([^"]+)"/gu)].map((match) => match[1]),
    ...[...document.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/gu)].map((match) => match[1]),
  ]
  return [...new Set(found as string[])]
}

const cases = [
  { file: 'README.md', locale: 'en' },
  { file: 'README.zh.md', locale: 'zh' },
] as const

describe('README screenshots', () => {
  for (const { file, locale } of cases) {
    describe(file, () => {
      const images = imagePaths(read(file))

      it('references at least one screenshot', () => {
        expect(images.filter((path) => path.startsWith('docs/screenshots/')).length).toBeGreaterThan(0)
      })

      it('points at files that exist and are real PNGs', () => {
        for (const image of images) {
          const absolute = resolve(root, image)
          const bytes = readFileSync(absolute)
          expect(statSync(absolute).size, image).toBeGreaterThan(1_000)
          expect(bytes.subarray(1, 4).toString('latin1'), image).toBe('PNG')
        }
      })

      it('uses this locale\'s captures only', () => {
        const other = locale === 'en' ? 'zh' : 'en'
        for (const image of images) expect(image, image).not.toContain(`-${other}-`)
      })
    })
  }
})
