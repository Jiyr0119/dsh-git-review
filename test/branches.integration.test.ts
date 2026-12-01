/**
 * Base comparison and branch switching against a real repository, driven through the
 * same child_process seam as the hunk suite.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { makeService } from './real-seam'

const hasGit = ((): boolean => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const created: string[] = []

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true })
})

const identity = ['-c', 'user.name=DSH Test', '-c', 'user.email=test@example.com']
const git = (cwd: string, args: readonly string[]): string =>
  execFileSync('git', [...identity, ...args], { cwd, encoding: 'utf8' })

const signal = new AbortController().signal

const LINES = Array.from({ length: 30 }, (_, index) => `line ${String(index + 1)}`)

/** main: c1 adds a.txt, c2 changes line 2 and adds b.txt; the worktree changes line 3. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-base-'))
  created.push(dir)
  git(dir, ['init', '-q'])
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  writeFileSync(join(dir, 'a.txt'), `${LINES.join('\n')}\n`)
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'one'])
  const committed = [...LINES]
  committed[1] = 'COMMITTED 2'
  writeFileSync(join(dir, 'a.txt'), `${committed.join('\n')}\n`)
  writeFileSync(join(dir, 'b.txt'), 'b\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'two'])
  git(dir, ['branch', 'feature'])
  const worktree = [...committed]
  worktree[2] = 'WORKTREE 3'
  writeFileSync(join(dir, 'a.txt'), `${worktree.join('\n')}\n`)
  writeFileSync(join(dir, 'u.txt'), 'u\n')
  return dir
}

describe.skipIf(!hasGit)('base comparison and branches', () => {
  it('lists and switches local branches', async () => {
    const repo = makeRepo()
    const service = makeService(repo)

    const before = await service.branches({ root: repo }, signal)
    expect(before.current).toBe('main')
    expect(before.detached).toBe(false)
    expect(before.branches).toEqual(expect.arrayContaining(['main', 'feature']))

    const switched = await service.switchBranch({ root: repo, name: 'feature' }, signal)
    expect(switched.status.branch).toBe('feature')
    expect(git(repo, ['branch', '--show-current']).trim()).toBe('feature')
  })

  it('lists every change since a base, including committed and untracked ones', async () => {
    const repo = makeRepo()
    const service = makeService(repo)

    const status = await service.status({ root: repo, base: 'HEAD~1' }, signal)
    expect(status.base).toBe('HEAD~1')
    const byPath = new Map(status.status.files.map((file) => [file.path, file]))

    expect(byPath.get('a.txt')).toMatchObject({ letter: 'M' })
    expect(byPath.get('b.txt')).toMatchObject({ letter: 'A' })
    expect(byPath.get('u.txt')).toMatchObject({ untracked: true })
  })

  it('diffs a file against the base, committed and worktree changes together', async () => {
    const repo = makeRepo()
    const service = makeService(repo)

    const diff = await service.diff({ root: repo, path: 'a.txt', base: 'HEAD~1' }, signal)

    expect(diff.patch).toContain('+COMMITTED 2')
    expect(diff.patch).toContain('+WORKTREE 3')
  })

  it('rejects a base that looks like an option', async () => {
    const repo = makeRepo()
    const service = makeService(repo)
    await expect(service.status({ root: repo, base: '--output=/tmp/x' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
  })
})
