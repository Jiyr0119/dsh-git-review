/**
 * Integration check against a real repository: the porcelain grammar is easy to get
 * subtly wrong, and only real git output proves the parser. Skipped when git is not on
 * PATH (the unit tests still cover the grammar).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { commitArgs, diffArgs, parsePorcelainV2, repoRootArgs, stageArgs, statusArgs, unstageArgs, untrackedDiffArgs } from '../src/host/git'

const hasGit = ((): boolean => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const identity = ['-c', 'user.name=DSH Test', '-c', 'user.email=test@example.com']
const run = (cwd: string, args: readonly string[]): string =>
  execFileSync('git', [...identity, ...args], { cwd, encoding: 'utf8' })

const repo = hasGit ? mkdtempSync(join(tmpdir(), 'dsh-git-review-')) : ''

afterAll(() => {
  if (repo !== '') rmSync(repo, { recursive: true, force: true })
})

describe.skipIf(!hasGit)('real git output', () => {
  it('parses a worktree edit, a staged add, a rename and an untracked file', () => {
    run(repo, ['init', '-q'])
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    writeFileSync(join(repo, 'b file.txt'), 'b\n')
    run(repo, ['add', '.'])
    run(repo, ['commit', '-q', '-m', 'init'])

    writeFileSync(join(repo, 'a.txt'), 'ONE\ntwo\n')
    writeFileSync(join(repo, 'c.txt'), 'c\n')
    run(repo, ['add', 'c.txt'])
    run(repo, ['mv', 'b file.txt', 'b renamed.txt'])
    writeFileSync(join(repo, 'u.txt'), 'u\n')

    const status = parsePorcelainV2(run(repo, ['status', '--porcelain=v2', '--branch', '-z']))
    const byPath = new Map(status.files.map((file) => [file.path, file]))

    expect(status.branch).not.toBeNull()
    expect(byPath.get('a.txt')).toMatchObject({ index: '.', worktree: 'M', untracked: false })
    expect(byPath.get('c.txt')).toMatchObject({ index: 'A', worktree: '.', untracked: false })
    expect(byPath.get('b renamed.txt')).toMatchObject({ index: 'R', worktree: '.', origPath: 'b file.txt' })
    expect(byPath.get('u.txt')).toMatchObject({ untracked: true })
  })

  it('resolves the worktree root from a subdirectory', () => {
    mkdirSync(join(repo, 'sub'), { recursive: true })
    writeFileSync(join(repo, 'sub', 's.txt'), 's\n')
    const toplevel = run(join(repo, 'sub'), repoRootArgs).trim()
    expect(realpathSync(toplevel)).toBe(realpathSync(repo))
  })

  it('produces the unified diff the panel renders', () => {
    const patch = run(repo, diffArgs('a.txt', false))
    expect(patch).toContain('diff --git a/a.txt b/a.txt')
    expect(patch).toContain('-one')
    expect(patch).toContain('+ONE')
    expect(patch).toContain('+two')

    const staged = run(repo, diffArgs('c.txt', true))
    expect(staged).toContain('new file mode')
    expect(staged).toContain('+c')
  })
})

describe.skipIf(!hasGit)('real git write commands', () => {
  it('stages, unstages and commits with the exact argv the Remote uses', () => {
    const work = mkdtempSync(join(tmpdir(), 'dsh-git-review-w-'))
    try {
      run(work, ['init', '-q'])
      writeFileSync(join(work, 'a.txt'), 'one\n')
      run(work, ['add', '.'])
      run(work, ['commit', '-q', '-m', 'init'])
      writeFileSync(join(work, 'a.txt'), 'two\n')

      run(work, stageArgs('a.txt'))
      expect(run(work, ['status', '--porcelain=v2'])).toContain('1 M. ')

      run(work, unstageArgs('a.txt'))
      expect(run(work, ['status', '--porcelain=v2'])).toContain('1 .M ')

      run(work, stageArgs('a.txt'))
      run(work, commitArgs('fix: $(not a shell)'))
      const log = run(work, ['log', '-1', '--pretty=%s'])
      expect(log.trim()).toBe('fix: $(not a shell)')
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

describe.skipIf(!hasGit)('untracked diff', () => {
  it('renders an untracked file as an all-additions patch', () => {
    const work = mkdtempSync(join(tmpdir(), 'dsh-git-review-u-'))
    try {
      run(work, ['init', '-q'])
      writeFileSync(join(work, 'new file.md'), '# hello\n')
      const result = spawnSync('git', [...identity, ...untrackedDiffArgs('new file.md')], { cwd: work, encoding: 'utf8' })
      // --no-index exits 1 whenever the inputs differ, which is the normal case.
      expect(result.status).toBe(1)
      expect(result.stdout).toContain('+# hello')
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

describe.skipIf(!hasGit)('hardened argv', () => {
  it('lists files inside an untracked directory instead of the collapsed record', () => {
    const work = mkdtempSync(join(tmpdir(), 'dsh-git-review-d-'))
    try {
      run(work, ['init', '-q'])
      mkdirSync(join(work, 'newdir', 'sub'), { recursive: true })
      writeFileSync(join(work, 'newdir', 'a.txt'), 'a\n')
      writeFileSync(join(work, 'newdir', 'sub', 'b.txt'), 'b\n')

      const status = parsePorcelainV2(run(work, statusArgs))

      expect(status.files.map((file) => file.path).sort()).toEqual(['newdir/a.txt', 'newdir/sub/b.txt'])
      expect(status.files.every((file) => file.untracked)).toBe(true)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  it('reads a magic-looking pathspec as a literal file name', () => {
    const work = mkdtempSync(join(tmpdir(), 'dsh-git-review-m-'))
    try {
      run(work, ['init', '-q'])
      writeFileSync(join(work, 'a.txt'), 'a\n')
      writeFileSync(join(work, 'b.txt'), 'b\n')

      // Without the global flag this stages everything; with it, the pattern is a name.
      const magic = spawnSync('git', ['--literal-pathspecs', 'add', '--', ':(glob)**'], { cwd: work, encoding: 'utf8' })
      expect(magic.status).not.toBe(0)

      const literal = spawnSync('git', ['--literal-pathspecs', 'add', '--', 'a.txt'], { cwd: work, encoding: 'utf8' })
      expect(literal.status).toBe(0)
      expect(run(work, ['status', '--porcelain=v2'])).toContain('1 A. ')
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
