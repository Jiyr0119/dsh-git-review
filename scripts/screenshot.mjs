/**
 * Regenerate the README screenshots.
 *
 * Builds `scripts/screenshot` with Vite, serves the bundle from a throwaway HTTP server
 * (an ES module cannot load over `file://`), then asks headless Chrome for each scenario:
 * one `--dump-dom` pass to measure the page, one `--screenshot` pass at that exact size.
 *
 * Usage: `pnpm screenshots` (needs Google Chrome; override with `CHROME=/path/to/chrome`).
 *        `pnpm check:ui` instead renders each scenario into a real 420×800 sidebar and
 *        asserts layout facts (no horizontal overflow, commit box reachable, no wrapped
 *        button labels, readable text contrast). It writes no PNGs.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm, mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const pages = path.join(here, 'screenshot')
const bundle = path.join(pages, '.out')
const outDir = path.join(repo, 'docs', 'screenshots')

/** Scenario id → output file name. */
const SHOTS = [
  ['review-en-dark', 'review-en-dark.png'],
  ['review-en-light', 'review-en-light.png'],
  ['compare-en-dark', 'compare-en-dark.png'],
  ['review-zh-dark', 'review-zh-dark.png'],
  ['review-zh-light', 'review-zh-light.png'],
  ['compare-zh-dark', 'compare-zh-dark.png'],
]

const CHROME_CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]

const chrome = CHROME_CANDIDATES.find((candidate) => candidate !== undefined && existsSync(candidate))
if (chrome === undefined) {
  console.error('No Chrome binary found. Set CHROME=/path/to/chrome.')
  process.exit(1)
}

/** Run a command to completion and resolve with its stdout. */
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stdout)
      else reject(new Error(`${command} exited ${String(code)}\n${stderr.slice(-2000)}`))
    })
  })
}

/** Minimal static server for the built bundle. */
async function serve(root) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const name = url.pathname === '/' ? '/index.html' : url.pathname
    const file = path.join(root, path.normalize(name).replace(/^([.]{2}[/\\])+/, ''))
    readFile(file).then((body) => {
      response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' })
      response.end(body)
    }, () => {
      response.writeHead(404)
      response.end('not found')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { origin: `http://127.0.0.1:${String(port)}`, close: () => new Promise((resolve) => server.close(resolve)) }
}

/** Chrome flags shared by measurement and capture. */
const flags = (profile) => [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  `--user-data-dir=${profile}`,
  '--virtual-time-budget=4000',
]

/** Scenarios the gate renders: the six captures plus every locale on the review page. */
const CHECK_LOCALES = ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']

/** Render one page at 420×800 and return its reported layout metrics. */
async function checkPage(chrome, profile, origin, scenario, locale) {
  const query = new URLSearchParams({ scenario, check: '1' })
  if (locale !== undefined) query.set('locale', locale)
  const page = `${origin}/?${query.toString()}`
  const dom = await run(chrome, [...flags(profile), '--window-size=420,800', '--dump-dom', page])
  const raw = /data-metrics="([^"]+)"/u.exec(dom)
  if (raw === null) throw new Error(`page did not report metrics for ${query.toString()}`)
  return JSON.parse(Buffer.from(raw[1], 'base64').toString('utf8'))
}

/** Turn metrics into a list of gate failures. */
function gateProblems(metrics) {
  const problems = []
  if (metrics.panelScrollWidth > metrics.panelClientWidth + 1) {
    problems.push(`horizontal overflow (${String(metrics.panelScrollWidth)}px in ${String(metrics.panelClientWidth)}px)`)
  }
  if (metrics.commitBottom !== null && metrics.commitBottom > metrics.viewportHeight) {
    problems.push(`commit box below the fold (${String(Math.round(metrics.commitBottom))}px > ${String(metrics.viewportHeight)}px)`)
  }
  if (metrics.overflowingButtons.length > 0) {
    problems.push(`labels overflow: ${metrics.overflowingButtons.join(', ')}`)
  }
  if (metrics.lowContrast.length > 0) {
    problems.push(`text under 4.5:1: ${metrics.lowContrast.join(' | ')}`)
  }
  return problems
}

async function main() {
  const check = process.argv.includes('--check')
  console.log('building screenshot harness…')
  const { build } = await import('vite')
  await build({ configFile: path.join(pages, 'vite.config.ts'), logLevel: 'warn' })

  await mkdir(outDir, { recursive: true })
  const { origin, close } = await serve(bundle)
  const profile = path.join(tmpdir(), `dsh-git-review-shots-${String(process.pid)}`)

  try {
    if (check) {
      const runs = [
        ...SHOTS.map(([scenario]) => ({ scenario, locale: undefined, label: scenario })),
        ...CHECK_LOCALES.map((locale) => ({ scenario: 'review-en-dark', locale, label: `review-en-dark:${locale}` })),
      ]
      let failures = 0
      for (const { scenario, locale, label } of runs) {
        const metrics = await checkPage(chrome, profile, origin, scenario, locale)
        if (process.env.DEBUG_METRICS !== undefined) console.log(label, metrics)
        const problems = gateProblems(metrics)
        const contrast = metrics.patchMinContrast === null ? 'n/a' : metrics.patchMinContrast.toFixed(2)
        const reach = metrics.commitBottom === null ? 'no commit box' : `commit ${String(Math.round(metrics.commitBottom))}/${String(metrics.viewportHeight)}px`
        if (problems.length === 0) {
          console.log(`  ok  ${label.padEnd(28)} ${reach}  patch min contrast ${contrast}`)
        } else {
          failures += 1
          console.error(`  FAIL ${label}\n       - ${problems.join('\n       - ')}`)
        }
      }
      if (failures > 0) {
        console.error(`check:ui failed (${String(failures)} page(s))`)
        process.exitCode = 1
      } else {
        console.log(`check:ui passed (${String(runs.length)} pages)`)
      }
      return
    }

    for (const [scenario, name] of SHOTS) {
      const page = `${origin}/?scenario=${scenario}`

      // Pass 1: let the page settle and read back the box it needs.
      const dom = await run(chrome, [...flags(profile), '--window-size=1400,2400', '--dump-dom', page])
      const size = /data-shot="(\d+)x(\d+)"/u.exec(dom)
      if (size === null) throw new Error(`page did not report its size for ${scenario}`)
      const [, width, height] = size

      // Pass 2: capture at exactly that size, at 2× for a crisp README image.
      const target = path.join(outDir, name)
      await run(chrome, [
        ...flags(profile),
        '--force-device-scale-factor=2',
        `--window-size=${width},${height}`,
        `--screenshot=${target}`,
        page,
      ])
      const bytes = (await readFile(target)).length
      console.log(`  ${name}  ${width}×${height} (${String(Math.round(bytes / 1024))} KiB)`)
    }
  } finally {
    await close()
    await rm(profile, { recursive: true, force: true })
  }

  console.log(`wrote ${String(SHOTS.length)} screenshots to docs/screenshots`)
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
