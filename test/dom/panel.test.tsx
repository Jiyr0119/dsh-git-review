import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Panel, type PanelActions } from '../../src/client/panel'
import { DICTS } from '../../src/client/locales'
import type { BranchesOutcome, DiffOutcome, LogOutcome, StatusOutcome, WriteOutcome } from '../../src/client/remote'
import type { GitFileChange } from '../../src/shared'

const t = (key: string): string => key

const file = (path: string, index: string, worktree: string, untracked = false): GitFileChange =>
  ({ path, index, worktree, untracked })

const ready = (files: GitFileChange[], branch = 'main'): StatusOutcome => ({
  ok: true,
  root: '/repo',
  status: { branch, ahead: 1, behind: 0, files },
})

const patch = (): DiffOutcome => ({
  ok: true,
  patch: 'diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-const a = 1\n+const a = 2',
  truncated: false,
  untracked: false,
  limit: 262_144,
})

const okWrite = (files: GitFileChange[], commit?: string): WriteOutcome => ({
  ok: true,
  root: '/repo',
  status: { branch: 'main', ahead: 1, behind: 0, files },
  ...(commit === undefined ? {} : { commit }),
})

const actions = (overrides: Partial<PanelActions> = {}): PanelActions => ({
  stage: vi.fn(async () => okWrite([file('src/a.ts', 'M', '.')])),
  unstage: vi.fn(async () => okWrite([file('src/a.ts', '.', 'M')])),
  stageHunk: vi.fn(async () => okWrite([file('src/a.ts', 'M', 'M')])),
  unstageHunk: vi.fn(async () => okWrite([file('src/a.ts', 'M', 'M')])),
  discard: vi.fn(async () => okWrite([file('src/a.ts', '.', 'M')])),
  commit: vi.fn(async () => okWrite([], 'abc1234')),
  switchBranch: vi.fn(async () => okWrite([file('src/a.ts', '.', 'M')])),
  ...overrides,
})


const twoHunkPatch = (): DiffOutcome => ({
  ok: true,
  patch: 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+A\n@@ -9 +9 @@\n-b\n+B',
  truncated: false,
  untracked: false,
  limit: 262_144,
})

const branches = (): BranchesOutcome => ({ ok: true, root: '/repo', current: 'main', detached: false, branches: ['main', 'dev'] })

const renderPanel = (props: {
  loadStatus: (base: string | null) => Promise<StatusOutcome>
  loadDiff?: (root: string, path: string, staged: boolean) => Promise<DiffOutcome>
  loadBranches?: () => Promise<BranchesOutcome>
  loadLog?: () => Promise<LogOutcome>
  act?: PanelActions
  t?: (key: string) => string
}) => render(
  <Panel
    t={props.t ?? t}
    root="/repo"
    loadStatus={props.loadStatus}
    loadDiff={props.loadDiff ?? vi.fn(async () => patch())}
    loadBranches={props.loadBranches ?? vi.fn(async () => branches())}
    loadLog={props.loadLog ?? vi.fn(async (): Promise<LogOutcome> => ({ ok: true, root: '/repo', entries: [] }))}
    actions={props.act ?? actions()}
  />,
)

describe('Git panel', () => {
  it('lists changed files with status badges and the branch', async () => {
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M'), file('docs/new.md', '?', '?', true)])) })

    expect(await screen.findByText('src/a.ts')).not.toBeNull()
    expect(screen.getByText('docs/new.md')).not.toBeNull()
    expect(screen.getByText(/main ↑1/u)).not.toBeNull()
    expect(screen.getByText('.M')).not.toBeNull()
    expect(screen.getByText('??')).not.toBeNull()
  })

  it('loads the worktree diff when a file is selected', async () => {
    const loadDiff = vi.fn(async () => patch())
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), loadDiff })

    fireEvent.click(await screen.findByText('src/a.ts'))

    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', false, null, undefined))
    expect(await screen.findByText('-const a = 1')).not.toBeNull()
  })

  it('asks for the staged side when only the index changed', async () => {
    const loadDiff = vi.fn(async () => patch())
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/b.ts', 'M', '.')])), loadDiff })

    fireEvent.click(await screen.findByText('src/b.ts'))

    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'src/b.ts', true, null, undefined))
  })

  it('explains that untracked files have no diff', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('new.md', '?', '?', true)])),
      loadDiff: vi.fn(async (): Promise<DiffOutcome> => ({ ok: true, patch: '', truncated: false, untracked: true, limit: 262_144 })),
    })

    fireEvent.click(await screen.findByText('new.md'))

    expect(await screen.findByText('panel.untrackedDiff')).not.toBeNull()
  })

  it('renders an untracked file patch when the Host has one', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('new.md', '?', '?', true)])),
      loadDiff: vi.fn(async (): Promise<DiffOutcome> => ({
        ok: true,
        patch: 'diff --git a/new.md b/new.md\n--- /dev/null\n+++ b/new.md\n@@ -0,0 +1 @@\n+# hi',
        truncated: false,
        untracked: true,
        limit: 262_144,
      })),
    })

    fireEvent.click(await screen.findByText('new.md'))

    expect(await screen.findByText('+# hi')).not.toBeNull()
    expect(screen.queryByText('panel.untrackedDiff')).toBeNull()
  })

  it('says a comparison is empty instead of claiming a clean tree', async () => {
    const loadStatus = vi.fn(async (_base: string | null) => ready([]))
    renderPanel({ loadStatus })

    await screen.findByText('panel.empty')
    fireEvent.change(screen.getByRole('combobox', { name: 'panel.compareLabel' }), { target: { value: 'HEAD~1' } })

    expect(await screen.findByText('panel.emptyCompare HEAD~1')).not.toBeNull()
    expect(screen.queryByText('panel.empty')).toBeNull()
  })

  it('reports untracked files the Host hid', async () => {
    renderPanel({ loadStatus: vi.fn(async () => ({ ...ready([]), hiddenUntracked: 2 })) })

    expect(await screen.findByText('panel.hiddenUntracked 2')).not.toBeNull()
  })

  it('shows the empty state for a clean tree', async () => {
    renderPanel({ loadStatus: vi.fn(async () => ready([])) })
    expect(await screen.findByText('panel.empty')).not.toBeNull()
  })

  it('renders a status failure instead of throwing', async () => {
    renderPanel({
      loadStatus: vi.fn(async (): Promise<StatusOutcome> => ({ ok: false, code: 'not-a-repo', error: 'not a git repository: /repo' })),
    })
    expect(await screen.findByText(/not a git repository/u)).not.toBeNull()
  })

  it('re-reads the open patch when only its content changed', async () => {
    let hunk = '+a1'
    const loadDiff = vi.fn(async (): Promise<DiffOutcome> => ({
      ok: true,
      patch: `@@ -1 +1 @@\n${hunk}`,
      truncated: false,
      untracked: false,
      limit: 262_144,
    }))
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), loadDiff })

    fireEvent.click(await screen.findByText('src/a.ts'))
    expect(await screen.findByText('+a1')).not.toBeNull()

    // Same status letters, new content: only the file text changed.
    hunk = '+a2'
    fireEvent(window, new Event('focus'))

    await waitFor(() => expect(loadDiff).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('+a2')).not.toBeNull()
  })

  it('does not stack polls while one is still in flight', async () => {
    let settle: ((value: StatusOutcome) => void) | null = null
    const loadStatus = vi.fn()
      .mockResolvedValueOnce(ready([file('src/a.ts', '.', 'M')]))
      .mockImplementation(() => new Promise<StatusOutcome>((resolve) => { settle = resolve }))
    renderPanel({ loadStatus })

    await screen.findByText('src/a.ts')
    fireEvent(window, new Event('focus'))
    fireEvent(window, new Event('focus'))

    expect(loadStatus).toHaveBeenCalledTimes(2)
    settle!(ready([file('src/a.ts', '.', 'M')]))
    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(2))
  })

  it('flags a status that could not be refreshed but keeps the list', async () => {
    const loadStatus = vi.fn()
      .mockResolvedValueOnce(ready([file('src/a.ts', '.', 'M')]))
      .mockResolvedValue({ ok: false, code: 'git-review/timeout', error: 'git status timed out' })
    renderPanel({ loadStatus })

    await screen.findByText('src/a.ts')
    fireEvent(window, new Event('focus'))

    expect(await screen.findByText('panel.staleStatus')).not.toBeNull()
    expect(screen.getByText('src/a.ts')).not.toBeNull()
  })

  it('keeps the list visible while a manual refresh is in flight', async () => {
    let settle: ((value: StatusOutcome) => void) | null = null
    const loadStatus = vi.fn()
      .mockResolvedValueOnce(ready([file('src/a.ts', '.', 'M')]))
      .mockImplementationOnce(() => new Promise<StatusOutcome>((resolve) => { settle = resolve }))
    renderPanel({ loadStatus })

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: 'panel.refresh' }))

    expect(screen.getByText('src/a.ts')).not.toBeNull()
    expect(screen.queryByText('panel.loading')).toBeNull()

    settle!(ready([file('src/a.ts', '.', 'M')]))
    await waitFor(() => expect(screen.getByRole('button', { name: 'panel.refresh' }).getAttribute('aria-busy')).toBe('false'))
  })

  it('refreshes on demand', async () => {
    const loadStatus = vi.fn(async () => ready([file('src/a.ts', '.', 'M')]))
    renderPanel({ loadStatus })

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: 'panel.refresh' }))

    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(2))
  })

  it('stages the selected file and applies the returned status', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), act })

    fireEvent.click(await screen.findByText('src/a.ts'))
    fireEvent.click(await screen.findByRole('button', { name: 'panel.stage' }))

    await waitFor(() => expect(act.stage).toHaveBeenCalledWith('/repo', 'src/a.ts'))
    // The returned status has M in the index, so the row badge changes.
    await waitFor(() => expect(screen.getByText('M.')).not.toBeNull())
  })

  it('unstages the selected file', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])), act })

    fireEvent.click(await screen.findByText('src/a.ts'))
    fireEvent.click(await screen.findByRole('button', { name: 'panel.unstage' }))

    await waitFor(() => expect(act.unstage).toHaveBeenCalledWith('/repo', 'src/a.ts'))
  })

  it('switches between the worktree and the index side of a file changed in both', async () => {
    const loadDiff = vi.fn(async () => patch())
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', 'M')])), loadDiff })

    fireEvent.click(await screen.findByText('src/a.ts'))
    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', false, null, undefined))

    fireEvent.click(screen.getByRole('button', { name: 'panel.staged' }))
    await waitFor(() => expect(loadDiff).toHaveBeenLastCalledWith('/repo', 'src/a.ts', true, null, undefined))

    fireEvent.click(screen.getByRole('button', { name: 'panel.worktree' }))
    await waitFor(() => expect(loadDiff).toHaveBeenLastCalledWith('/repo', 'src/a.ts', false, null, undefined))
  })

  it('drops a slow diff for a row the user already left', async () => {
    const pending = new Map<string, (value: DiffOutcome) => void>()
    const loadDiff = vi.fn((_root: string, path: string) => new Promise<DiffOutcome>((resolve) => {
      pending.set(path, resolve)
    }))
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('a.txt', '.', 'M'), file('b.txt', '.', 'M')])),
      loadDiff,
    })

    fireEvent.click(await screen.findByText('a.txt'))
    fireEvent.click(await screen.findByText('b.txt'))
    await waitFor(() => expect(pending.size).toBe(2))

    pending.get('b.txt')?.({ ok: true, patch: '+B', truncated: false, untracked: false, limit: 262_144 })
    expect(await screen.findByText('+B')).not.toBeNull()

    pending.get('a.txt')?.({ ok: true, patch: '+A', truncated: false, untracked: false, limit: 262_144 })
    await waitFor(() => expect(screen.queryByText('+A')).toBeNull())
    expect(screen.getByText('+B')).not.toBeNull()
  })

  it('keeps commit disabled until something is staged and a message is written', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])),
      act,
    })

    await screen.findByText('src/a.ts')
    expect(screen.getByRole('button', { name: 'panel.commit' }).hasAttribute('disabled')).toBe(true)
  })

  it('commits the staged changes and reports the commit', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      act,
    })

    await screen.findByText('src/a.ts')
    fireEvent.change(screen.getByLabelText('panel.commitLabel'), { target: { value: 'fix: the thing' } })
    fireEvent.click(screen.getByRole('button', { name: 'panel.commit' }))

    await waitFor(() => expect(act.commit).toHaveBeenCalledWith('/repo', 'fix: the thing', false))
    expect(await screen.findByText(/abc1234/u)).not.toBeNull()
  })

  it('stages one hunk of the worktree diff', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])),
      loadDiff: vi.fn(async () => twoHunkPatch()),
      act,
    })

    fireEvent.click(await screen.findByText('src/a.ts'))
    const buttons = await screen.findAllByRole('button', { name: /panel\.stageHunk/u })
    expect(buttons).toHaveLength(2)

    fireEvent.click(buttons[1] ?? buttons[0]!)
    await waitFor(() => expect(act.stageHunk).toHaveBeenCalledWith('/repo', 'src/a.ts', 1, expect.any(String)))
  })

  it('unstages one hunk of the staged diff', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      loadDiff: vi.fn(async () => twoHunkPatch()),
      act,
    })

    fireEvent.click(await screen.findByText('src/a.ts'))
    const buttons = await screen.findAllByRole('button', { name: /panel\.unstageHunk/u })
    fireEvent.click(buttons[0]!)

    await waitFor(() => expect(act.unstageHunk).toHaveBeenCalledWith('/repo', 'src/a.ts', 0, expect.any(String)))
  })

  it('disables hunk buttons while a write is followed by a patch reload', async () => {
    let resolveReload: ((value: DiffOutcome) => void) | null = null
    let calls = 0
    const loadDiff = vi.fn((_root: string, path: string) => {
      calls += 1
      if (calls === 1) return Promise.resolve(twoHunkPatch())
      return new Promise<DiffOutcome>((resolve) => { resolveReload = resolve })
    })
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), loadDiff, act })

    fireEvent.click(await screen.findByText('src/a.ts'))
    const buttons = await screen.findAllByRole('button', { name: /panel\.stageHunk/u })
    fireEvent.click(buttons[0]!)

    await waitFor(() => expect(act.stageHunk).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByRole('button', { name: /panel\.stageHunk/u })[0]!.hasAttribute('disabled')).toBe(true))

    resolveReload!(twoHunkPatch())
    await waitFor(() => expect(screen.getAllByRole('button', { name: /panel\.stageHunk/u })[0]!.hasAttribute('disabled')).toBe(false))
  })

  it('sends the displayed digest and re-reads the patch when the hunk went stale', async () => {
    const loadDiff = vi.fn(async () => twoHunkPatch())
    const act = actions({
      stageHunk: vi.fn(async (): Promise<WriteOutcome> => ({
        ok: false,
        code: 'git-review/stale-hunk',
        error: 'the displayed hunk changed before the write; reload the diff',
      })),
    })
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), loadDiff, act })

    fireEvent.click(await screen.findByText('src/a.ts'))
    const buttons = await screen.findAllByRole('button', { name: /panel\.stageHunk/u })
    fireEvent.click(buttons[1]!)

    await waitFor(() => expect(act.stageHunk).toHaveBeenCalledWith('/repo', 'src/a.ts', 1, expect.any(String)))
    // The failure is recoverable: the patch is read again instead of leaving a dead view.
    await waitFor(() => expect(loadDiff).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('alert')).not.toBeNull()
  })

  it('flags a conflicted file and offers no hunk buttons for it', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'U', 'U')])),
      loadDiff: vi.fn(async () => twoHunkPatch()),
    })

    fireEvent.click(await screen.findByText('src/a.ts'))

    expect(await screen.findByText('panel.conflictHint')).not.toBeNull()
    expect(screen.getByText('panel.conflict')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /panel\.stageHunk/u })).toBeNull()
    // Staging is still the reviewer's call: it marks the file resolved.
    expect(screen.getByRole('button', { name: 'panel.stage' })).not.toBeNull()
  })

  it('offers no hunk button for an untracked file', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('new.md', '?', '?', true)])),
      loadDiff: vi.fn(async (): Promise<DiffOutcome> => ({
        ok: true,
        patch: 'diff --git a/new.md b/new.md\n--- /dev/null\n+++ b/new.md\n@@ -0,0 +1 @@\n+# hi',
        truncated: false,
        untracked: true,
        limit: 262_144,
      })),
    })

    fireEvent.click(await screen.findByText('new.md'))
    expect(await screen.findByText('+# hi')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /panel\.stageHunk/u })).toBeNull()
  })

  it('does not let a double click confirm a discard', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), act })

    fireEvent.click(await screen.findByText('src/a.ts'))
    fireEvent.click(screen.getByRole('button', { name: 'panel.discard' }), { detail: 1 })
    // The arm and the confirm are the same button, so a fast second click arrives with
    // detail 2: it must not count as the confirmation.
    fireEvent.click(screen.getByRole('button', { name: 'panel.discardConfirm' }), { detail: 2 })
    expect(act.discard).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'panel.discardConfirm' }), { detail: 1 })
    await waitFor(() => expect(act.discard).toHaveBeenCalledWith('/repo', 'src/a.ts'))
  })

  it('arms discard before it discards', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), act })

    fireEvent.click(await screen.findByText('src/a.ts'))
    fireEvent.click(await screen.findByRole('button', { name: 'panel.discard' }))
    expect(act.discard).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('button', { name: 'panel.discardConfirm' }))
    await waitFor(() => expect(act.discard).toHaveBeenCalledWith('/repo', 'src/a.ts'))
  })

  it('filters the list by side and by path', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([
        file('staged.txt', 'M', '.'),
        file('worktree.txt', '.', 'M'),
        file('new.md', '?', '?', true),
      ])),
    })

    await screen.findByText('staged.txt')
    fireEvent.click(screen.getByRole('button', { name: /panel.filterStaged/u }))
    expect(screen.getByText('staged.txt')).not.toBeNull()
    expect(screen.queryByText('worktree.txt')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /panel.filterAll/u }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'worktree' } })
    expect(screen.getByText('worktree.txt')).not.toBeNull()
    expect(screen.queryByText('staged.txt')).toBeNull()
  })

  it('moves the selection with the arrow keys', async () => {
    const loadDiff = vi.fn(async () => patch())
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('a.txt', '.', 'M'), file('b.txt', '.', 'M')])),
      loadDiff,
    })

    await screen.findByText('a.txt')
    fireEvent.keyDown(screen.getByRole('list'), { key: 'ArrowDown' })
    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'a.txt', false, null, undefined))

    fireEvent.keyDown(screen.getByRole('list'), { key: 'ArrowDown' })
    await waitFor(() => expect(loadDiff).toHaveBeenLastCalledWith('/repo', 'b.txt', false, null, undefined))
  })

  it('compares against a base revision and hides the write actions', async () => {
    const loadStatus = vi.fn(async (_base: string | null) => ready([
      { path: 'src/a.ts', index: 'M', worktree: '.', untracked: false, letter: 'M' },
    ]))
    const loadDiff = vi.fn(async () => patch())
    renderPanel({ loadStatus, loadDiff })

    await screen.findByText('src/a.ts')
    fireEvent.change(screen.getByRole('combobox', { name: 'panel.compareLabel' }), { target: { value: 'HEAD~1' } })

    await waitFor(() => expect(loadStatus).toHaveBeenLastCalledWith('HEAD~1'))
    expect(screen.getByText(/panel.baseHint/u)).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'panel.stage' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'panel.discard' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'panel.commit' })).toBeNull()
    expect(screen.queryByRole('button', { name: /panel.filterAll/u })).toBeNull()

    fireEvent.click(screen.getByText('src/a.ts'))
    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', false, 'HEAD~1', undefined))
  })

  it('checks out a branch from the selector', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([])), act })

    const select = await screen.findByRole('combobox', { name: 'panel.branchLabel' })
    fireEvent.change(select, { target: { value: 'dev' } })

    await waitFor(() => expect(act.switchBranch).toHaveBeenCalledWith('dev'))
  })

  it('amends the previous commit without a message', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])), act })

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('checkbox', { name: 'panel.amend' }))
    fireEvent.click(screen.getByRole('button', { name: 'panel.commit' }))

    await waitFor(() => expect(act.commit).toHaveBeenCalledWith('/repo', '', true))
  })

  it('allows an amend even with nothing staged', async () => {
    const act = actions()
    renderPanel({ loadStatus: vi.fn(async () => ready([])), act })

    await screen.findByText('panel.empty')
    fireEvent.click(screen.getByRole('checkbox', { name: 'panel.amend' }))
    expect(screen.getByRole('button', { name: 'panel.commit' }).hasAttribute('disabled')).toBe(false)
  })

  it('requests a larger patch when asked for more', async () => {
    const loadDiff = vi.fn(async (): Promise<DiffOutcome> => ({
      ok: true,
      patch: '+a\n+b',
      truncated: true,
      untracked: false,
      limit: 4_096,
    }))
    renderPanel({ loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])), loadDiff })

    fireEvent.click(await screen.findByText('src/a.ts'))
    fireEvent.click(await screen.findByRole('button', { name: 'panel.showMore' }))

    await waitFor(() => expect(loadDiff).toHaveBeenLastCalledWith('/repo', 'src/a.ts', false, null, 8_192))
  })
})

describe('amend context and commit history', () => {
  const logWith = (...entries: { hash: string, subject: string }[]): (() => Promise<LogOutcome>) =>
    vi.fn(async (): Promise<LogOutcome> => ({ ok: true, root: '/repo', entries }))

  it('compares against a commit picked from the history list', async () => {
    const loadStatus = vi.fn(async (_base: string | null) => ready([file('src/a.ts', 'M', '.')]))
    renderPanel({
      loadStatus,
      loadLog: vi.fn(async (): Promise<LogOutcome> => ({ ok: true, root: '/repo', entries: [{ hash: 'abc1234', subject: 'feat: prior' }] })),
    })

    fireEvent.click(await screen.findByRole('button', { name: /abc1234/u }))
    await waitFor(() => expect(loadStatus).toHaveBeenLastCalledWith('abc1234'))
    expect(screen.getByText(/panel.baseHint/u)).not.toBeNull()
  })

  it('re-reads the history when HEAD moves outside the panel', async () => {
    let head = 'aaaaaaa'
    const loadStatus = vi.fn(async (): Promise<StatusOutcome> => ({
      ok: true,
      root: '/repo',
      status: { branch: 'main', ahead: 1, behind: 0, files: [file('src/a.ts', '.', 'M')], head },
    }))
    const loadLog = vi.fn(async (): Promise<LogOutcome> => ({ ok: true, root: '/repo', entries: [] }))
    renderPanel({ loadStatus, loadLog })

    await screen.findByText('src/a.ts')
    await waitFor(() => expect(loadLog).toHaveBeenCalledTimes(1))

    head = 'bbbbbbb'
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(loadLog).toHaveBeenCalledTimes(2))
  })

  it('prefills the previous subject when amend is armed', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      loadLog: logWith({ hash: 'abc1234', subject: 'feat: prior' }),
    })

    const box = screen.getByLabelText('panel.commitLabel') as HTMLTextAreaElement
    fireEvent.click(await screen.findByRole('checkbox', { name: 'panel.amend' }))

    await waitFor(() => expect(box.value).toBe('feat: prior'))
    expect(screen.getByText(/panel.amendTarget abc1234 feat: prior/u)).not.toBeNull()
  })

  it('never overwrites a draft the reviewer typed', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      loadLog: logWith({ hash: 'abc1234', subject: 'feat: prior' }),
    })

    const box = screen.getByLabelText('panel.commitLabel') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'draft: mine' } })
    fireEvent.click(await screen.findByRole('checkbox', { name: 'panel.amend' }))
    expect(box.value).toBe('draft: mine')
  })

  it('takes the prefilled subject back out when amend is turned off', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      loadLog: logWith({ hash: 'abc1234', subject: 'feat: prior' }),
    })

    const box = screen.getByLabelText('panel.commitLabel') as HTMLTextAreaElement
    const check = await screen.findByRole('checkbox', { name: 'panel.amend' })
    fireEvent.click(check)
    await waitFor(() => expect(box.value).toBe('feat: prior'))
    fireEvent.click(check)
    expect(box.value).toBe('')
  })

  it('resets the amend switch after a successful commit', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      loadLog: logWith({ hash: 'abc1234', subject: 'feat: prior' }),
      act,
    })

    const check = await screen.findByRole('checkbox', { name: 'panel.amend' })
    fireEvent.click(check)
    await waitFor(() => expect((screen.getByLabelText('panel.commitLabel') as HTMLTextAreaElement).value).toBe('feat: prior'))
    fireEvent.click(screen.getByRole('button', { name: 'panel.commit' }))

    await waitFor(() => expect(act.commit).toHaveBeenCalledWith('/repo', 'feat: prior', true))
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'panel.amend' }) as HTMLInputElement).checked).toBe(false))
    expect((screen.getByLabelText('panel.commitLabel') as HTMLTextAreaElement).value).toBe('')
  })

  it('says a blank amendment keeps the previous message', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      loadLog: logWith(),
    })

    fireEvent.click(await screen.findByRole('checkbox', { name: 'panel.amend' }))
    await waitFor(() => expect(screen.getByText('panel.amendNoEdit')).not.toBeNull())
    expect(screen.getByText('panel.noHistory')).not.toBeNull()
  })
})

describe('progress and failure feedback', () => {
  it('keeps a branch-switch failure visible in the read-only comparison view', async () => {
    const en = (key: string): string => DICTS.en[key] ?? key
    const act = actions({
      switchBranch: vi.fn(async (): Promise<WriteOutcome> => ({
        ok: false,
        code: 'git-review/write-failed',
        error: 'error: Your local changes would be overwritten',
      })),
    })
    renderPanel({ t: en, loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])), act })

    await screen.findByText('src/a.ts')
    const [branch, compare] = screen.getAllByRole('combobox')
    fireEvent.change(compare!, { target: { value: 'HEAD~1' } })
    await waitFor(() => expect(screen.queryByRole('button', { name: en('panel.commit') })).toBeNull())

    fireEvent.change(branch!, { target: { value: 'dev' } })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('git refused this write')
  })

  it('keeps the patch mounted and refocuses the next hunk after staging one', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])),
      loadDiff: vi.fn(async () => twoHunkPatch()),
      act,
    })

    fireEvent.click(await screen.findByText('src/a.ts'))
    const pre = (await screen.findByLabelText('panel.diffLabel')) as HTMLPreElement
    pre.scrollTop = 120

    const buttons = await screen.findAllByRole('button', { name: /panel\.stageHunk/u })
    buttons[0]!.focus()
    fireEvent.click(buttons[0]!)

    await waitFor(() => expect(act.stageHunk).toHaveBeenCalledWith('/repo', 'src/a.ts', 0, expect.any(String)))
    await waitFor(() => expect(screen.getByLabelText('panel.diffLabel')).toBe(pre))
    expect(pre.scrollTop).toBe(120)
    expect((document.activeElement as HTMLElement).dataset.hunkIndex).toBe('0')
  })
})

describe('review polish', () => {
  it('shows the dual line numbers and the +/− totals', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])),
      loadDiff: vi.fn(async () => patch()),
    })

    fireEvent.click(await screen.findByText('src/a.ts'))

    expect(await screen.findByText('@@ -1 +1 @@')).not.toBeNull()
    expect(screen.getByText('+1')).not.toBeNull()
    expect(screen.getByText('−1')).not.toBeNull()
    expect(screen.getByText('-const a = 1')).not.toBeNull()
    expect(screen.getByText('+const a = 2')).not.toBeNull()
  })

  it('toggles long-line wrapping without losing the diff', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])),
      loadDiff: vi.fn(async () => patch()),
    })

    fireEvent.click(await screen.findByText('src/a.ts'))
    const pre = await screen.findByLabelText('panel.diffLabel')
    const toggle = screen.getByRole('button', { name: 'panel.wrap' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(pre.className).toContain('wrapped')
    expect(screen.getByText('-const a = 1')).not.toBeNull()
  })

  it('commits on ⌘/Ctrl+Enter from the message box', async () => {
    const act = actions()
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', 'M', '.')])),
      act,
    })

    await screen.findByText('src/a.ts')
    const box = screen.getByLabelText('panel.commitLabel')
    fireEvent.change(box, { target: { value: 'fix: keyboard' } })
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })

    await waitFor(() => expect(act.commit).toHaveBeenCalledWith('/repo', 'fix: keyboard', false))
  })

  it('focuses the filter with /', async () => {
    renderPanel({
      loadStatus: vi.fn(async () => ready([file('src/a.ts', '.', 'M')])),
    })

    const row = await screen.findByText('src/a.ts')
    fireEvent.keyDown(row, { key: '/' })

    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
  })

  it('leaves a read-only comparison with one click', async () => {
    const loadStatus = vi.fn(async (_base: string | null) => ready([file('src/a.ts', '.', 'M')]))
    renderPanel({ loadStatus })

    fireEvent.change(await screen.findByRole('combobox', { name: 'panel.compareLabel' }), { target: { value: 'HEAD~1' } })
    expect(await screen.findByText(/panel.baseHint/u)).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'panel.backToWorktree' }))

    await waitFor(() => expect(loadStatus).toHaveBeenLastCalledWith(null))
  })
})
