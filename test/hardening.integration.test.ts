/**
 * End-to-end hardening against real git: the unit tests prove the argv/env contract,
 * these prove the behaviour it buys — directory/symlink writes are refused before git
 * touches them, a missing hunk digest cannot reach `git apply`, inherited GIT_*
 * variables cannot redirect the worktree, and repository config cannot run an
 * fsmonitor command on a read.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { hunkDigest, hunkPatch } from '../src/shared'
import { normalizeRoot } from '../src/host/roots'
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

/** A committed repository with two tracked files and one untracked file. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-harden-'))
  created.push(dir)
  git(dir, ['init', '-q'])
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  writeFileSync(join(dir, 'gone.txt'), 'gone\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'init'])
  return normalizeRoot(realpathSync.native(dir))
}

const signal = new AbortController().signal

describe.skipIf(!hasGit)('mutable paths against real git', () => {
  it('refuses directory and symlink targets while tracked deletions still stage/discard', async () => {
    const repo = makeRepo()
    mkdirSync(join(repo, 'newdir'))
    writeFileSync(join(repo, 'newdir', 'keep.txt'), 'keep\n')
    writeFileSync(join(repo, 'u.txt'), 'u\n')
    symlinkSync(join(repo, 'a.txt'), join(repo, 'a-link.txt'))

    const service = makeService(repo)
    const status = await service.status({ root: repo }, signal)
    const root = status.root

    // The L2 reproduction: discarding the untracked directory must not delete it.
    await expect(service.discard({ root, path: 'newdir' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(existsSync(join(repo, 'newdir', 'keep.txt'))).toBe(true)
    await expect(service.stage({ root, path: 'newdir' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(git(repo, ['diff', '--cached', '--name-only'])).toBe('')

    // Neither link is staged, restored or cleaned.
    for (const call of [
      () => service.stage({ root, path: 'a-link.txt' }, signal),
      () => service.unstage({ root, path: 'a-link.txt' }, signal),
      () => service.discard({ root, path: 'a-link.txt' }, signal),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'git-review/bad-request' })
    }
    expect(existsSync(join(repo, 'a-link.txt'))).toBe(true)
    expect(git(repo, ['status', '--porcelain', '--', 'a-link.txt'])).toContain('?? a-link.txt')

    // A regular untracked file is still discarded.
    await service.discard({ root, path: 'u.txt' }, signal)
    expect(existsSync(join(repo, 'u.txt'))).toBe(false)

    // A tracked file deleted from the worktree can still be staged, unstaged and restored.
    rmSync(join(repo, 'a.txt'))
    await service.stage({ root, path: 'a.txt' }, signal)
    expect(git(repo, ['diff', '--cached', '--name-only'])).toContain('a.txt')
    await service.unstage({ root, path: 'a.txt' }, signal)
    expect(git(repo, ['diff', '--cached', '--name-only'])).toBe('')
    await service.discard({ root, path: 'a.txt' }, signal)
    expect(existsSync(join(repo, 'a.txt'))).toBe(true)

    rmSync(join(repo, 'gone.txt'))
    await service.discard({ root, path: 'gone.txt' }, signal)
    expect(existsSync(join(repo, 'gone.txt'))).toBe(true)
  })
})

describe.skipIf(!hasGit)('hunk digest is mandatory against real git', () => {
  it('refuses a missing or stale digest before git apply, then applies the matching hunk', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'a.txt'), 'ONE\n')
    const service = makeService(repo)
    const status = await service.status({ root: repo }, signal)
    const diff = await service.diff({ root: status.root, path: 'a.txt' }, signal)
    const digest = hunkDigest(hunkPatch(diff.patch, 0))

    await expect(service.stageHunk({ root: status.root, path: 'a.txt', index: 0 } as never, signal))
      .rejects.toMatchObject({ code: 'git-review/bad-request' })
    await expect(service.stageHunk({ root: status.root, path: 'a.txt', index: 0, digest: '0'.repeat(16) }, signal))
      .rejects.toMatchObject({ code: 'git-review/stale-hunk' })
    expect(git(repo, ['diff', '--cached', '--name-only'])).toBe('')

    await service.stageHunk({ root: status.root, path: 'a.txt', index: 0, digest }, signal)
    expect(git(repo, ['diff', '--cached', '--name-only'])).toContain('a.txt')
  })
})

/** Run `fn` with extra inherited variables, restoring the previous environment after. */
async function withInheritedEnv(overrides: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const saved = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, process.env[key])
    process.env[key] = value
  }
  try {
    await fn()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

describe.skipIf(!hasGit)('inherited git environment against real git', () => {
  it('ignores GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and GIT_CONFIG_* from the parent', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'a.txt'), 'ONE\n')

    await withInheritedEnv({
      GIT_DIR: join(repo, 'does-not-exist.git'),
      GIT_WORK_TREE: join(repo, 'wrong-tree'),
      GIT_INDEX_FILE: join(repo, 'wrong-index'),
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.fsmonitor',
      GIT_CONFIG_VALUE_0: join(repo, 'would-run.sh'),
      GIT_OBJECT_DIRECTORY: join(repo, 'wrong-objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: join(repo, 'wrong-alternates'),
    }, async () => {
      // Control: raw git inherits these variables and fails; the Host must not.
      expect(() => execFileSync('git', [...identity, 'status', '--porcelain'], { cwd: repo, stdio: 'ignore' })).toThrow()
      const service = makeService(repo)
      const status = await service.status({ root: repo }, signal)
      expect(status.root).toBe(repo)
      expect(status.status.files.map((file) => file.path)).toContain('a.txt')
    })
  })
})

describe.skipIf(!hasGit)('core.fsmonitor is disabled for reads against real git', () => {
  it('does not run a repository fsmonitor hook on status or diff', async () => {
    const repo = makeRepo()
    const marker = join(repo, 'monitor-ran')
    const hook = join(repo, 'monitor.sh')
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`)
    chmodSync(hook, 0o755)
    git(repo, ['config', 'core.fsmonitor', hook])

    // Control: plain `git status` runs the configured hook, so its absence below is
    // evidence the read-only override worked rather than that the hook never fires.
    git(repo, ['status', '--porcelain'])
    expect(existsSync(marker)).toBe(true)
    rmSync(marker)

    const service = makeService(repo)
    const status = await service.status({ root: repo }, signal)
    expect(status.root).toBe(repo)
    expect(existsSync(marker)).toBe(false)

    writeFileSync(join(repo, 'a.txt'), 'ONE\n')
    const diff = await service.diff({ root: repo, path: 'a.txt' }, signal)
    expect(diff.patch).toContain('+ONE')
    expect(existsSync(marker)).toBe(false)
  })
})
