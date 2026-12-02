/**
 * Regenerate the README screenshots.
 *
 * Builds `scripts/screenshot` with Vite, serves the bundle from a throwaway HTTP server
 * (an ES module cannot load over `file://`), then asks headless Chrome for each scenario:
 * one `--dump-dom` pass to measure the page, one `--screenshot` pass at that exact size.
 *
 * Usage: `pnpm screenshots` (needs Google Chrome; override with `CHROME=/path/to/chrome`).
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

async function main() {
  console.log('building screenshot harness…')
  const { build } = await import('vite')
  await build({ configFile: path.join(pages, 'vite.config.ts'), logLevel: 'warn' })

  await mkdir(outDir, { recursive: true })
  const { origin, close } = await serve(bundle)
  const profile = path.join(tmpdir(), `dsh-git-review-shots-${String(process.pid)}`)

  try {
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
