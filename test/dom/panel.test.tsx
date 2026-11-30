import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Panel } from '../../src/client/panel'
import type { DiffOutcome, StatusOutcome } from '../../src/client/remote'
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
})

describe('Git panel', () => {
  it('lists changed files with status badges and the branch', async () => {
    const loadStatus = vi.fn(async () => ready([file('src/a.ts', '.', 'M'), file('docs/new.md', '?', '?', true)]))
    render(<Panel t={t} root="/repo" loadStatus={loadStatus} loadDiff={vi.fn()} />)

    expect(await screen.findByText('src/a.ts')).not.toBeNull()
    expect(screen.getByText('docs/new.md')).not.toBeNull()
    expect(screen.getByText(/main/u)).not.toBeNull()
    expect(screen.getByText('.M')).not.toBeNull()
    expect(screen.getByText('??')).not.toBeNull()
  })

  it('loads the worktree diff when a file is selected', async () => {
    const loadStatus = vi.fn(async () => ready([file('src/a.ts', '.', 'M')]))
    const loadDiff = vi.fn(async () => patch())
    render(<Panel t={t} root="/repo" loadStatus={loadStatus} loadDiff={loadDiff} />)

    fireEvent.click(await screen.findByText('src/a.ts'))

    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', false))
    expect(await screen.findByText('-const a = 1')).not.toBeNull()
    expect(screen.getByText('+const a = 2')).not.toBeNull()
  })

  it('asks for the staged side when only the index changed', async () => {
    const loadStatus = vi.fn(async () => ready([file('src/b.ts', 'M', '.')]))
    const loadDiff = vi.fn(async () => patch())
    render(<Panel t={t} root="/repo" loadStatus={loadStatus} loadDiff={loadDiff} />)

    fireEvent.click(await screen.findByText('src/b.ts'))

    await waitFor(() => expect(loadDiff).toHaveBeenCalledWith('/repo', 'src/b.ts', true))
  })

  it('explains that untracked files have no diff', async () => {
    const loadStatus = vi.fn(async () => ready([file('new.md', '?', '?', true)]))
    const loadDiff = vi.fn(async (): Promise<DiffOutcome> => ({ ok: true, patch: '', truncated: false, untracked: true }))
    render(<Panel t={t} root="/repo" loadStatus={loadStatus} loadDiff={loadDiff} />)

    fireEvent.click(await screen.findByText('new.md'))

    expect(await screen.findByText('panel.untrackedDiff')).not.toBeNull()
  })

  it('shows the empty state for a clean tree', async () => {
    render(<Panel t={t} root="/repo" loadStatus={vi.fn(async () => ready([]))} loadDiff={vi.fn()} />)
    expect(await screen.findByText('panel.empty')).not.toBeNull()
  })

  it('renders a status failure instead of throwing', async () => {
    const loadStatus = vi.fn(async (): Promise<StatusOutcome> => ({ ok: false, code: 'not-a-repo', error: 'not a git repository: /repo' }))
    render(<Panel t={t} root="/repo" loadStatus={loadStatus} loadDiff={vi.fn()} />)
    expect(await screen.findByText(/not a git repository/u)).not.toBeNull()
  })

  it('refreshes on demand', async () => {
    const loadStatus = vi.fn(async () => ready([file('src/a.ts', '.', 'M')]))
    render(<Panel t={t} root="/repo" loadStatus={loadStatus} loadDiff={vi.fn()} />)

    await screen.findByText('src/a.ts')
    fireEvent.click(screen.getByRole('button', { name: 'panel.refresh' }))

    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(2))
  })
})
