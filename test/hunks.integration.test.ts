/**
 * End-to-end hunk staging against a real repository.
 *
 * The service is driven through a child_process adapter that implements the platform
 * subprocess seam, so the patch that crosses stdin is the one real git applies — the
 * unit tests prove the wiring, this proves the semantics.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { hunkDigest, hunkPatch, splitPatch } from '../src/shared'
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

const LINES = Array.from({ length: 40 }, (_, index) => `line ${String(index + 1)}`)

/** A repository whose a.txt has two changes far enough apart to be two hunks. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-hunks-'))
  created.push(dir)
  git(dir, ['init', '-q'])
  writeFileSync(join(dir, 'a.txt'), `${LINES.join('\n')}\n`)
  writeFileSync(join(dir, 'b.txt'), 'b\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'init'])
  const changed = [...LINES]
  changed[1] = 'LINE 2'
  changed[34] = 'LINE 35'
  writeFileSync(join(dir, 'a.txt'), `${changed.join('\n')}\n`)
  return dir
}

const signal = new AbortController().signal

describe.skipIf(!hasGit)('hunk staging against real git', () => {
  it('stages the chosen hunk only, then takes it back out', async () => {
    const repo = makeRepo()
    const service = makeService(repo)

    const status = await service.status({ root: repo }, signal)
    const diff = await service.diff({ root: status.root, path: 'a.txt' }, signal)
    const { hunks } = splitPatch(diff.patch)
    expect(hunks).toHaveLength(2)

    await service.stageHunk({ root: status.root, path: 'a.txt', index: 1, digest: hunkDigest(hunkPatch(diff.patch, 1)) }, signal)

    const staged = git(repo, ['diff', '--cached', '--', 'a.txt'])
    expect(staged).toContain('+LINE 35')
    expect(staged).not.toContain('+LINE 2')

    const worktree = git(repo, ['diff', '--', 'a.txt'])
    expect(worktree).toContain('+LINE 2')
    expect(worktree).not.toContain('+LINE 35')

    // The staged side now has exactly one hunk; reverse it back out.
    const stagedDiff = await service.diff({ root: status.root, path: 'a.txt', staged: true }, signal)
    await service.unstageHunk({ root: status.root, path: 'a.txt', index: 0, digest: hunkDigest(hunkPatch(stagedDiff.patch, 0)) }, signal)
    expect(git(repo, ['diff', '--cached', '--', 'a.txt'])).toBe('')
    expect(git(repo, ['diff', '--', 'a.txt'])).toContain('+LINE 2')
  })

  it('refuses a hunk index that no longer matches the displayed patch', async () => {
    const repo = makeRepo()
    const service = makeService(repo)

    const status = await service.status({ root: repo }, signal)
    const displayed = await service.diff({ root: status.root, path: 'a.txt' }, signal)
    expect(splitPatch(displayed.patch).hunks).toHaveLength(2)
    const digest = hunkDigest(hunkPatch(displayed.patch, 1))

    // A concurrent edit inserts a hunk above the two the reviewer is looking at, so the
    // index that used to mean "LINE 35" now means the line-9 change they never saw.
    const changed = [...LINES]
    changed[1] = 'LINE 2'
    changed[8] = 'LINE 9'
    changed[34] = 'LINE 35'
    writeFileSync(join(repo, 'a.txt'), `${changed.join('\n')}\n`)

    await expect(
      service.stageHunk({ root: status.root, path: 'a.txt', index: 1, digest }, signal),
    ).rejects.toMatchObject({ code: 'git-review/stale-hunk' })

    // Nothing reached the index: the reviewer never saw the line-9 change.
    expect(git(repo, ['diff', '--cached', '--', 'a.txt'])).toBe('')
    expect(git(repo, ['diff', '--', 'a.txt'])).toContain('+LINE 9')
  })

  it('stages a hunk when the file is already partly staged', async () => {
    const repo = makeRepo()
    git(repo, ['add', 'a.txt'])
    const changed = [...LINES]
    changed[1] = 'LINE 2'
    changed[34] = 'LINE 35'
    changed[20] = 'LINE 21'
    writeFileSync(join(repo, 'a.txt'), `${changed.join('\n')}\n`)

    const service = makeService(repo)
    const status = await service.status({ root: repo }, signal)
    const diff = await service.diff({ root: status.root, path: 'a.txt' }, signal)
    expect(splitPatch(diff.patch).hunks).toHaveLength(1)

    await service.stageHunk({ root: status.root, path: 'a.txt', index: 0, digest: hunkDigest(hunkPatch(diff.patch, 0)) }, signal)

    const staged = git(repo, ['diff', '--cached', '--', 'a.txt'])
    expect(staged).toContain('+LINE 21')
    expect(git(repo, ['diff', '--', 'a.txt'])).toBe('')
  })

  it('discards the worktree side of a tracked file', async () => {
    const repo = makeRepo()
    const service = makeService(repo)

    const status = await service.status({ root: repo }, signal)
    await service.discard({ root: status.root, path: 'a.txt' }, signal)

    expect(git(repo, ['status', '--porcelain', '--', 'a.txt'])).toBe('')
  })

  it('deletes an untracked file', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'u.txt'), 'u\n')
    const service = makeService(repo)

    const status = await service.status({ root: repo }, signal)
    expect(status.status.files.map((file) => file.path)).toContain('u.txt')

    await service.discard({ root: status.root, path: 'u.txt' }, signal)

    expect(existsSync(join(repo, 'u.txt'))).toBe(false)
  })

  it('refuses hunk staging for an untracked file', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'u.txt'), 'u\n')
    const service = makeService(repo)

    const status = await service.status({ root: repo }, signal)
    await expect(service.stageHunk({ root: status.root, path: 'u.txt', index: 0, digest: '0'.repeat(16) }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
  })
})
