/**
 * Keeps the README screenshots honest: every image a README points at must exist, must be a
 * PNG, and must be the locale's own capture. A typo here is invisible until someone opens the
 * rendered page, which is the one place this plugin is advertised.
 *
 * The main README uses absolute raw.githubusercontent.com URLs so npm renders the images;
 * the localized README lives beside the screenshots and uses paths relative to its own
 * directory. Both forms are checked against the real file.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')

/** Absolute image URLs must point at this repository's own raw files. */
const RAW_PREFIX = 'https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/'

/** Every image path a document references, in `src="…"` or `![](…)` form. */
function imagePaths(document: string): string[] {
  const found = [
    ...[...document.matchAll(/src="([^"]+)"/gu)].map((match) => match[1]),
    ...[...document.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/gu)].map((match) => match[1]),
  ]
  return [...new Set(found as string[])]
}

/** Where an image lives in the checkout, whether the document used an absolute or relative URL. */
function localImage(document: string, image: string): string {
  if (image.startsWith(RAW_PREFIX)) return resolve(root, image.slice(RAW_PREFIX.length))
  return resolve(root, dirname(document), image)
}

const cases = [
  { file: 'README.md', locale: 'en' },
  { file: 'docs/README.zh.md', locale: 'zh' },
] as const

describe('README placement', () => {
  it('keeps exactly one root README so npm publishes README.md, not README.zh.md', () => {
    expect(existsSync(resolve(root, 'README.md'))).toBe(true)
    // npm's readme detection globs `{README,README.*}` and picked the Chinese file on the
    // publish runner; the localized copy must therefore live outside the package root.
    expect(existsSync(resolve(root, 'README.zh.md'))).toBe(false)
    expect(existsSync(resolve(root, 'docs/README.zh.md'))).toBe(true)
  })
})

describe('README screenshots', () => {
  for (const { file, locale } of cases) {
    describe(file, () => {
      // Badges are remote shields.io images; only local screenshots must be real PNGs.
      const images = imagePaths(read(file)).filter((path) => path.startsWith(RAW_PREFIX) || !/^https?:/iu.test(path))

      it('references at least one screenshot', () => {
        expect(images.filter((path) => path.includes('screenshots/')).length).toBeGreaterThan(0)
      })

      it('points at files that exist and are real PNGs', () => {
        for (const image of images) {
          const absolute = localImage(file, image)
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

describe('README Star CTA', () => {
  const ctas = [
    {
      file: 'README.md',
      ask: "⭐ If you find this useful, give it a Star — it makes the author's day",
      cta: '★ Give a Star',
    },
    {
      file: 'docs/README.zh.md',
      ask: '⭐ 顺手留颗 Star，作者能高兴一整天',
      cta: '行，给你一颗 Star',
    },
  ] as const

  for (const { file, ask, cta } of ctas) {
    it(`${file} puts a centered Star link to this repository above the body`, () => {
      const document = read(file)
      const block = `<p align="center">\n  ${ask} &nbsp;·&nbsp; <a href="https://github.com/Jiyr0119/dsh-git-review">${cta}</a>\n</p>`
      const at = document.indexOf(block)
      expect(at, `${file} is missing the centered Star CTA`).toBeGreaterThan(-1)
      // Top placement: the CTA precedes the first section heading and the body copy.
      const firstSection = document.indexOf('\n## ')
      expect(firstSection).toBeGreaterThan(at)
    })
  }
})
