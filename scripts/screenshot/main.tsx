/**
 * Screenshot harness entry.
 *
 * Mounts the real `Panel` component — the same module the plugin ships — with fixture
 * loaders, then reproduces the one interaction a screenshot needs (open a row, type a
 * commit message). `scripts/screenshot.mjs` builds this page, measures it and captures it
 * with headless Chrome; nothing here is a mock-up of the markup.
 */
import { createRoot } from 'react-dom/client'
import { Panel, type PanelActions } from '../../src/client/panel'
import { DICTS } from '../../src/client/locales'
import type { BranchesOutcome, DiffOutcome, StatusOutcome, WriteOutcome } from '../../src/client/remote'
import { COMMITS, FALLBACK_PATCH, SCENARIOS } from './fixtures'

const REPO_ROOT = '/Users/dev/workspace/dsh-git-review'

const scenarioId = new URLSearchParams(location.search).get('scenario') ?? 'review-en-dark'
const scenario = SCENARIOS[scenarioId]
if (scenario === undefined) throw new Error(`unknown scenario: ${scenarioId}`)

document.documentElement.dataset.theme = scenario.theme
const dict = DICTS[scenario.locale]
const t = (key: string): string => dict[key] ?? key

/** Let pending promises and React effects settle. */
const settle = (ms = 40): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

/** Branch the fixture repository is on; the comparison scenario sits on `main`. */
const BRANCH = scenario.base === null ? 'feat/hunk-actions' : 'main'

/** The status the panel lists; the fixture is the source of truth. */
const status = (): StatusOutcome => ({
  ok: true,
  root: REPO_ROOT,
  status: { branch: BRANCH, ahead: 2, behind: 0, files: scenario.files },
})

const branches = (): BranchesOutcome => ({
  ok: true,
  root: REPO_ROOT,
  current: BRANCH,
  detached: false,
  branches: ['main', 'feat/hunk-actions', 'release/0.3'],
})

/** Patch for one (path, side) pair, falling back to a harmless placeholder. */
const patchFor = (path: string, staged: boolean, base: string | null): string =>
  scenario.patches[`${path}:${base === null ? (staged ? 'staged' : 'worktree') : 'base'}`] ?? FALLBACK_PATCH

const diff = (path: string, staged: boolean, base: string | null): DiffOutcome => {
  const file = scenario.files.find((entry) => entry.path === path)
  const patch = patchFor(path, staged, base)
  return {
    ok: true,
    patch,
    truncated: false,
    untracked: file?.untracked === true,
    limit: 262_144,
  }
}

/** Writes are not exercised by a screenshot; keep the promise shape. */
const write = (): Promise<WriteOutcome> => Promise.resolve({ ok: true, root: REPO_ROOT, status: { branch: BRANCH, ahead: 2, behind: 0, files: scenario.files } })

const actions: PanelActions = {
  stage: write,
  unstage: write,
  stageHunk: write,
  unstageHunk: write,
  discard: write,
  commit: write,
  switchBranch: write,
}

/** Type into a controlled input the way React listens for it. */
function typeInto(element: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Pick one option in a controlled `<select>`, the way React listens for it. */
function chooseIn(element: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
  setter?.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

async function capture(): Promise<void> {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <Panel
      t={t}
      root={REPO_ROOT}
      loadStatus={() => Promise.resolve(status())}
      loadDiff={(_root, path, staged, base) => Promise.resolve(diff(path, staged, base))}
      loadBranches={() => Promise.resolve(branches())}
      loadLog={() => Promise.resolve({ ok: true, root: REPO_ROOT, entries: COMMITS })}
      actions={actions}
    />,
  )

  await settle()
  await settle()

  // A comparison listing only exists once the panel's own selector asks for it.
  if (scenario.base !== null) {
    const compare = document.querySelectorAll<HTMLSelectElement>('#root select')[1]
    if (compare !== undefined) chooseIn(compare, scenario.base)
    await settle()
    await settle()
  }

  const target = scenario.select
  if (target !== null) {
    const row = [...document.querySelectorAll<HTMLButtonElement>('#root ul li button')]
      .find((button) => button.textContent?.includes(target))
    row?.click()
    await settle()
    await settle()
  }

  if (scenario.message !== '') {
    const box = document.querySelector<HTMLTextAreaElement>('#dsh-git-message')
    if (box !== null) typeInto(box, scenario.message)
    await settle()
  }

  // Report the exact pixel box the page needs so the capture is free of empty margins.
  const frame = document.getElementById('frame') as HTMLElement
  const rect = frame.getBoundingClientRect()
  document.body.dataset.shot = `${String(Math.ceil(rect.width))}x${String(Math.ceil(rect.height))}`
}

void capture()
