/**
 * The commit-history endpoint against a real repository: newest-first order, a body that
 * must not leak into the one-line headline, the requested count, and the unborn-HEAD case
 * that a `git init` workspace hits before its first commit.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-log-'))
  created.push(dir)
  git(dir, ['init', '-q'])
  return dir
}

describe.skipIf(!hasGit)('commit history', () => {
  it('returns the newest headline first and keeps the body out of it', async () => {
    const dir = makeRepo()
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-q', '-m', 'feat: first', '-m', 'a body that must not leak'])
    writeFileSync(join(dir, 'a.txt'), 'two\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-q', '-m', 'fix: second'])

    const payload = await makeService(dir).log({ root: dir }, signal)
    expect(payload.root).toBe(realpathSync(dir))
    expect(payload.entries.map((entry) => entry.subject)).toEqual(['fix: second', 'feat: first'])
    expect(payload.entries[0]?.hash).toMatch(/^[0-9a-f]{7,}$/u)
    expect(payload.entries[0]?.subject).not.toContain('body')
  })

  it('honours the requested count without going past the newest commit', async () => {
    const dir = makeRepo()
    for (const name of ['one', 'two', 'three']) {
      writeFileSync(join(dir, 'a.txt'), `${name}\n`)
      git(dir, ['add', '.'])
      git(dir, ['commit', '-q', '-m', `commit ${name}`])
    }

    const payload = await makeService(dir).log({ root: dir, limit: 2 }, signal)
    expect(payload.entries.map((entry) => entry.subject)).toEqual(['commit three', 'commit two'])
  })

  it('reports an unborn HEAD as an empty history', async () => {
    const dir = makeRepo()
    writeFileSync(join(dir, 'a.txt'), 'untracked\n')

    await expect(makeService(dir).log({ root: dir }, signal)).resolves.toEqual({ root: realpathSync(dir), entries: [] })
  })
})
