/**
 * Display metadata is what the Plugin Manager reads before the plugin is ever activated:
 * title, description, icon and the one-image detail page. A typo in any of it is
 * invisible to the test suite and to the build, and only shows up as generic artwork and
 * an npm-name title in the panel — so every file the manager resolves is checked here.
 *
 * XML is parsed with jsdom's XML mode (a devDependency), which fails loudly on malformed
 * markup instead of silently accepting a string that would not decode as an image.
 */
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { DICTS } from '../src/client/locales'

const root = process.cwd()
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')
const size = (file: string): number => statSync(resolve(root, file)).size

interface LocaleMeta {
  readonly title: string
  readonly description: string
  readonly detail: string
}

/** Read one `locale/<id>.json` and return its `meta` object. */
function meta(file: string): LocaleMeta {
  const parsed = JSON.parse(read(file)) as { meta?: Partial<LocaleMeta> }
  expect(parsed.meta, file).toBeDefined()
  const value = parsed.meta as Partial<LocaleMeta>
  expect(typeof value.title, file).toBe('string')
  expect(typeof value.description, file).toBe('string')
  expect(typeof value.detail, file).toBe('string')
  return value as LocaleMeta
}

/** Parse an SVG and fail on a parser error instead of returning a broken document. */
function parseSvg(file: string): Document {
  const dom = new JSDOM(read(file), { contentType: 'image/svg+xml' })
  const document = dom.window.document
  expect(document.querySelector('parsererror'), `${file} is not well-formed XML`).toBeNull()
  expect(document.documentElement.tagName, file).toBe('svg')
  return document
}

/** Elements and attributes that would make an asset non-self-contained. */
function assertSelfContained(document: Document, file: string): void {
  for (const tag of ['script', 'style', 'text', 'image', 'foreignObject', 'animate', 'animateTransform', 'animateMotion', 'set', 'font']) {
    expect(document.querySelector(tag), `${file} must not contain <${tag}>`).toBeNull()
  }
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of element.attributes) {
      expect(attribute.name.startsWith('on'), `${file} has an event handler (${attribute.name})`).toBe(false)
      expect(attribute.name, `${file} must not use inline style`).not.toBe('style')
      expect(attribute.name, `${file} must not reference an external resource`).not.toMatch(/^(?:href|xlink:href)$/u)
    }
  }
  expect(read(file)).not.toMatch(/url\(/u)
}

/**
 * Every drawn point of a path must sit inside the declared optical box. Commands are
 * resolved against the current pen position, so relative commands (`h`, `v`, `c`, …)
 * are checked in canvas space rather than as raw deltas.
 */
function pathNumbers(element: Element): number[] {
  const tokens = (element.getAttribute('d') ?? '').match(/[MLHVCZmlhvcz]|-?(?:\d+\.?\d*|\.\d+)/gu) ?? []
  const points: number[] = []
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  let command = ''
  let firstMove = false
  let index = 0
  const read = (): number => Number(tokens[index++] ?? '0')
  while (index < tokens.length) {
    const token = tokens[index] ?? ''
    if (/^[a-z]$/iu.test(token)) {
      command = token
      index += 1
      if (command === 'Z' || command === 'z') {
        x = startX
        y = startY
      }
      firstMove = true
      continue
    }
    const relative = command === command.toLowerCase()
    const at = (nx: number, ny: number): [number, number] => (relative ? [x + nx, y + ny] : [nx, ny])
    const upper = command.toUpperCase()
    if (upper === 'M' && firstMove) {
      const [nx, ny] = at(read(), read())
      x = nx
      y = ny
      startX = nx
      startY = ny
      firstMove = false
      points.push(x, y)
    } else if (upper === 'M') {
      // Extra coordinate pairs after `M` are implicit `L`s sharing the moveto's relativity.
      const [nx, ny] = at(read(), read())
      x = nx
      y = ny
      points.push(x, y)
    } else if (upper === 'L') {
      const [nx, ny] = at(read(), read())
      x = nx
      y = ny
      points.push(x, y)
    } else if (upper === 'H') {
      x = relative ? x + read() : read()
      points.push(x, y)
    } else if (upper === 'V') {
      y = relative ? y + read() : read()
      points.push(x, y)
    } else if (upper === 'C') {
      const [c1x, c1y] = at(read(), read())
      const [c2x, c2y] = at(read(), read())
      const [nx, ny] = at(read(), read())
      points.push(c1x, c1y, c2x, c2y, nx, ny)
      x = nx
      y = ny
    } else {
      throw new Error(`unsupported path command ${command}`)
    }
  }
  return points
}

describe('package entrypoints for display metadata', () => {
  const manifest = JSON.parse(read('package.json')) as {
    version: string
    exports: Record<string, unknown>
    files: string[]
    dependencies?: Record<string, string>
    description: string
  }

  it('exports the locale resources and the icon without dropping the runtime exports', () => {
    expect(manifest.exports['./locale/*.json']).toBe('./locale/*.json')
    expect(manifest.exports['./icon']).toBe('./icon.svg')
    for (const kept of ['.', './client', './src/*', './package.json']) expect(manifest.exports, kept).toHaveProperty(kept)
  })

  it('packs the metadata it exports', () => {
    for (const entry of ['lib', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs']) {
      expect(manifest.files, entry).toContain(entry)
    }
  })

  it('keeps the bilingual description as a fallback and adds no runtime dependency', () => {
    // The top-level description is only the fallback for locales without a locale file;
    // it stays bilingual, and the panel never uses it as display copy.
    expect(manifest.description).toContain(' | ')
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(['@deepseek-ai/schemastery'])
  })

  it('declares 0.7.7 and the matching changelog heading', () => {
    expect(manifest.version).toBe('0.7.7')
    expect(read('CHANGELOG.md')).toMatch(/^## \[0\.7\.7\] - \d{4}-\d{2}-\d{2}$/mu)
  })
})

describe('locale metadata', () => {
  it('declares short titles in the shared voice', () => {
    expect(meta('locale/en.json').title).toBe('Git review')
    expect(meta('locale/zh.json').title).toBe('Git 审阅')
  })

  it('writes descriptions that fit the spec length and stay plain text', () => {
    const zh = meta('locale/zh.json').description
    const en = meta('locale/en.json').description
    expect([...zh].length).toBeGreaterThanOrEqual(90)
    expect([...zh].length).toBeLessThanOrEqual(200)
    // The spec's "90–200 字" is read as Chinese characters here: a total length that is
    // padded with Latin/symbols (the old description had 82 Hanzi in 142 chars) does not
    // describe the product in Chinese.
    expect((zh.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu) ?? []).length, 'zh needs 90+ Hanzi')
      .toBeGreaterThanOrEqual(90)
    expect(en.length).toBeGreaterThanOrEqual(120)
    expect(en.length).toBeLessThanOrEqual(260)
    for (const [id, text] of [['zh', zh], ['en', en]] as const) {
      // Plain prose: no markdown, no emoji, no marketing line breaks.
      expect(text, id).not.toMatch(/[*_`#>[\]]|!\[/u)
      expect(text, id).not.toMatch(/\p{Extended_Pictographic}/u)
      expect(text, id).not.toContain('\n')
    }
  })

  it('names the entry point with the real UI label and states the Git prerequisite', () => {
    // The tab title, not the panel heading, is the label a user sees and searches for;
    // the command name and the "workspace must be a Git repository" limit are part of
    // the description contract, so both locales are checked against the shipped strings.
    expect(DICTS.en['tab.title']).toBe('Git Review')
    expect(DICTS.zh['tab.title']).toBe('Git 变更')
    for (const id of ['en', 'zh'] as const) {
      const text = meta(`locale/${id}.json`).description
      expect(text, `${id} must name the real tab label`).toContain(DICTS[id]['tab.title'])
      expect(text, `${id} must name the /git command`).toContain('/git')
      expect(text, `${id} must state the Git repository prerequisite`).toMatch(/Git (?:repo|仓库)/u)
      expect(text, `${id} must state that nothing is pushed`).toMatch(/push/u)
    }
  })

  it('describes the real write boundary: discard and branch switching are writes too', () => {
    // The old copy said "writes are the index and commit", under-reporting destructive
    // abilities: discard rewrites/deletes worktree files and switch changes HEAD.
    for (const [id, discard, branch] of [
      ['en', /discard/iu, /switch(?:es|ing)? branches?/iu],
      ['zh', /丢弃/u, /切换本地分支/u],
    ] as const) {
      const text = meta(`locale/${id}.json`).description
      expect(text, `${id} must mention discard`).toMatch(discard)
      expect(text, `${id} must mention switching branches`).toMatch(branch)
      expect(text, `${id} must mention commit hooks`).toMatch(/hooks/u)
    }
  })

  it('names a detail document that exists and stays inside the package', () => {
    for (const [locale, expected] of [['en', 'docs/DETAIL.md'], ['zh', 'docs/DETAIL.zh.md']] as const) {
      const detail = meta(`locale/${locale}.json`).detail
      expect(detail).toBe(expected)
      expect(detail.endsWith('.md')).toBe(true)
      expect(read(detail).length).toBeGreaterThan(0)
    }
  })
})

describe('detail documents and their image', () => {
  for (const file of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
    it(`${file} is exactly one image line`, () => {
      const lines = read(file).trimEnd().split('\n')
      expect(lines).toHaveLength(1)
      const match = /^!\[([^\]]+)\]\(([^)\s]+)\)$/u.exec(lines[0] ?? '')
      expect(match, `${file} must be a single markdown image`).not.toBeNull()
      expect((match?.[1] ?? '').length, `${file} needs meaningful alt text`).toBeGreaterThan(10)
      expect(match?.[2], `${file} must point at preview.svg`).toBe('preview.svg')
      expect(size(resolve(root, 'docs', match?.[2] ?? ''))).toBeGreaterThan(0)
    })
  }

  it('uses one theme-independent 640x300 preview image under the size cap', () => {
    const document = parseSvg('docs/preview.svg')
    const svg = document.documentElement
    expect(svg.getAttribute('width')).toBe('640')
    expect(svg.getAttribute('height')).toBe('300')
    expect(svg.getAttribute('viewBox')).toBe('0 0 640 300')
    assertSelfContained(document, 'docs/preview.svg')
    expect(size('docs/preview.svg')).toBeLessThanOrEqual(1024 * 1024)
  })

  it('keeps the preview content at least 32 canvas units from every edge', () => {
    // The image is shapes only (rect/circle), so the bounds are exact. A 1-unit stroke
    // radius is added to each side, keeping even the outline inside the safe area.
    const document = parseSvg('docs/preview.svg')
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const rect of document.querySelectorAll('rect')) {
      const x = Number(rect.getAttribute('x') ?? 0)
      const y = Number(rect.getAttribute('y') ?? 0)
      const width = Number(rect.getAttribute('width') ?? 0)
      const height = Number(rect.getAttribute('height') ?? 0)
      const stroke = Number(rect.getAttribute('stroke-width') ?? 0) / 2
      minX = Math.min(minX, x - stroke)
      minY = Math.min(minY, y - stroke)
      maxX = Math.max(maxX, x + width + stroke)
      maxY = Math.max(maxY, y + height + stroke)
    }
    for (const circle of document.querySelectorAll('circle')) {
      const cx = Number(circle.getAttribute('cx') ?? 0)
      const cy = Number(circle.getAttribute('cy') ?? 0)
      const radius = Number(circle.getAttribute('r') ?? 0)
      minX = Math.min(minX, cx - radius)
      minY = Math.min(minY, cy - radius)
      maxX = Math.max(maxX, cx + radius)
      maxY = Math.max(maxY, cy + radius)
    }
    expect(minX).toBeGreaterThanOrEqual(32)
    expect(minY).toBeGreaterThanOrEqual(32)
    expect(maxX).toBeLessThanOrEqual(608)
    expect(maxY).toBeLessThanOrEqual(268)
  })
})

describe('plugin icon', () => {
  it('is a 36x36 self-contained icon within the family palette', () => {
    const document = parseSvg('icon.svg')
    const svg = document.documentElement
    expect(svg.getAttribute('width')).toBe('36')
    expect(svg.getAttribute('height')).toBe('36')
    expect(svg.getAttribute('viewBox')).toBe('0 0 36 36')
    assertSelfContained(document, 'icon.svg')
    expect(size('icon.svg')).toBeLessThanOrEqual(256 * 1024)

    const strokes = new Set<string>()
    const fills = new Set<string>()
    for (const element of document.querySelectorAll('*')) {
      const stroke = element.getAttribute('stroke')
      const fill = element.getAttribute('fill')
      if (stroke !== null && stroke !== 'none') strokes.add(stroke)
      if (fill !== null && fill !== 'none') fills.add(fill)
    }
    // One ink plus one brand accent, exactly as the five-plugin icon family requires.
    expect([...strokes]).toEqual(['#7C8698'])
    expect([...fills]).toEqual(['#247BBF'])
  })

  it('draws with the 2 px round line family and keeps geometry in the optical box', () => {
    const document = parseSvg('icon.svg')
    const svg = document.documentElement
    const group = document.querySelector('g')
    expect(group, 'icon.svg needs one stroke group').not.toBeNull()
    expect(group?.getAttribute('stroke-width')).toBe('2')
    expect(group?.getAttribute('stroke-linecap')).toBe('round')
    expect(group?.getAttribute('stroke-linejoin')).toBe('round')
    // The calibrated family draft inherits `fill="none"` from the root `<svg>`.
    expect(group?.getAttribute('fill') ?? svg.getAttribute('fill')).toBe('none')

    const paths = [...document.querySelectorAll('path')]
    // Calibrated draft: trunk + fork curve share one path, the three diff rows one path.
    expect(paths.length).toBeGreaterThanOrEqual(3)
    for (const path of paths) {
      for (const value of pathNumbers(path)) {
        expect(value).toBeGreaterThanOrEqual(5)
        expect(value).toBeLessThanOrEqual(31)
      }
    }
    const dot = document.querySelector('circle')
    expect(dot).not.toBeNull()
    const cx = Number(dot?.getAttribute('cx') ?? 0)
    const cy = Number(dot?.getAttribute('cy') ?? 0)
    const r = Number(dot?.getAttribute('r') ?? 0)
    expect(cx - r).toBeGreaterThanOrEqual(5)
    expect(cx + r).toBeLessThanOrEqual(31)
    expect(cy - r).toBeGreaterThanOrEqual(5)
    expect(cy + r).toBeLessThanOrEqual(31)
  })
})
