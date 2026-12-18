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

const params = new URLSearchParams(location.search)
const scenarioId = params.get('scenario') ?? 'review-en-dark'
const localeOverride = params.get('locale')
const checkMode = params.get('check') === '1'
if (checkMode) {
  document.documentElement.dataset.check = '1'
  // The gate renders the card as a real sidebar slot. Headless Chrome clamps the window
  // width to 500 CSS px even with `--window-size=390,800`, so the requested sidebar
  // width arrives as a query parameter; driving the card from it makes a "390" run
  // measure a 390 px panel (the previous build kept the card at 420 px, which made the
  // narrow gate tautological). `window.innerWidth` is only the fallback.
  const requested = Number(params.get('width') ?? '')
  const checkWidth = Number.isFinite(requested) && requested >= 200 && requested <= 2_000
    ? requested
    : window.innerWidth
  document.documentElement.style.setProperty('--check-width', `${String(checkWidth)}px`)
}
const scenario = SCENARIOS[scenarioId]
if (scenario === undefined) throw new Error(`unknown scenario: ${scenarioId}`)

document.documentElement.dataset.theme = scenario.theme
const dict = DICTS[(localeOverride ?? scenario.locale) as keyof typeof DICTS]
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

  // In check mode report layout facts a screenshot cannot assert: horizontal overflow,
  // whether the commit button is reachable, wrapped labels, and text contrast.
  if (checkMode) {
    const card = document.getElementById('card')
    const panel = document.querySelector<HTMLElement>('#root section')
    const pre = panel?.querySelector('pre') ?? null
    // `.selectors` is the branch/compare row; its flex direction is the visible outcome
    // of the narrow-sidebar query (container-based, so the 390 px card must stack even
    // when headless Chrome clamps the window wider).
    const selectors = panel?.querySelector<HTMLElement>('[class*="selectors"]') ?? null
    const commit = [...document.querySelectorAll<HTMLButtonElement>('#root button')]
      .find((button) => button.textContent === t('panel.commit'))
    const overflowing = panel === null
      ? []
      : [...panel.querySelectorAll<HTMLButtonElement>('button')]
        .filter((button) => button.scrollWidth > button.clientWidth + 1)
        .map((button) => button.textContent ?? '')

    const toRgb = (value: string): [number, number, number] | null => {
      const match = /rgba?\(([^)]+)\)/u.exec(value)
      if (match === null) return null
      const parts = (match[1] ?? '').split(',').map((part) => Number(part.trim()))
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
    }
    const luminance = ([r, g, b]: [number, number, number]): number => {
      const lin = (channel: number): number => {
        const s = channel / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }
    const contrast = (fg: string, bg: string): number | null => {
      const a = toRgb(fg)
      const b = toRgb(bg)
      if (a === null || b === null) return null
      const la = luminance(a)
      const lb = luminance(b)
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    }
    const backgroundOf = (element: Element): string => {
      let node: Element | null = element
      while (node !== null) {
        const bg = getComputedStyle(node).backgroundColor
        if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg
        node = node.parentElement
      }
      return 'rgb(255, 255, 255)'
    }

    // Text outside the patch must clear 4.5:1; disabled controls are exempt.
    const lowContrast: string[] = []
    if (panel !== null) {
      for (const element of panel.querySelectorAll('*')) {
        if (pre !== null && (pre === element || pre.contains(element))) continue
        if (element.children.length > 0) continue
        const text = element.textContent?.trim() ?? ''
        if (text === '') continue
        const control = element.closest('button, input, select, textarea')
        if (control !== null && (control as HTMLButtonElement).disabled === true) continue
        const styles = getComputedStyle(element)
        const value = contrast(styles.color, backgroundOf(element))
        if (value !== null && value < 4.5) lowContrast.push(`${text.slice(0, 24)} ${value.toFixed(2)}`)
      }
    }

    const patchBackground = pre === null ? 'rgb(0,0,0)' : backgroundOf(pre)
    const patchRatios = pre === null
      ? []
      : [...pre.querySelectorAll('div')]
        .map((element) => contrast(getComputedStyle(element).color, patchBackground))
        .filter((value): value is number => value !== null)

    const metrics = {
      rootHeight: document.getElementById('root')?.getBoundingClientRect().height ?? 0,
      panelScrollWidth: panel?.scrollWidth ?? 0,
      panelClientWidth: panel?.clientWidth ?? 0,
      cardWidth: card?.getBoundingClientRect().width ?? 0,
      // Headless Chrome clamps the window to 500 CSS px, so the sidebar width is the
      // requested value while the window can be wider; the gate compares the card and
      // the panel to the request, and only rejects page overflow beyond both.
      viewportWidth: window.innerWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      commitBottom: commit === undefined ? null : commit.getBoundingClientRect().bottom,
      viewportHeight: window.innerHeight,
      overflowingButtons: overflowing,
      selectorsDirection: selectors === null ? null : getComputedStyle(selectors).flexDirection,
      lowContrast: [...new Set(lowContrast)],
      patchMinContrast: patchRatios.length === 0 ? null : Math.min(...patchRatios),
      // Debug facts keep a contrast failure diagnosable from the metrics dump.
      commitStyles: commit === undefined ? null : {
        className: commit.className,
        color: getComputedStyle(commit).color,
        background: getComputedStyle(commit).backgroundColor,
        disabled: commit.disabled,
      },
    }
    // `btoa` only accepts Latin-1; a localized low-contrast label would otherwise throw.
    const bytes = new TextEncoder().encode(JSON.stringify(metrics))
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    document.body.dataset.metrics = btoa(binary)
  }

  // Report the exact pixel box the page needs so the capture is free of empty margins.
  const frame = document.getElementById('frame') as HTMLElement
  const rect = frame.getBoundingClientRect()
  document.body.dataset.shot = `${String(Math.ceil(rect.width))}x${String(Math.ceil(rect.height))}`
}

void capture()
