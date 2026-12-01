/**
 * End-to-end hunk staging against a real repository.
 *
 * The service is driven through a child_process adapter that implements the platform
 * subprocess seam, so the patch that crosses stdin is the one real git applies — the
 * unit tests prove the wiring, this proves the semantics.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { GitReviewService } from '../src/host/remote'
import { splitPatch } from '../src/shared'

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

/** The subprocess seam shape `runGit` uses, implemented over child_process. */
interface SeamSpec {
  readonly argv: readonly string[]
  readonly cwd: string
  readonly stdio: { readonly stdin: unknown }
}

function realSeam(): Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'> {
  const seam = {
    resolveExecutable: async (): Promise<string> => 'git',
    spawn(spec: SeamSpec) {
      const child = spawn(spec.argv[0] ?? 'git', spec.argv.slice(1), { cwd: spec.cwd })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
      const input = typeof spec.stdio.stdin === 'object' && spec.stdio.stdin !== null
        ? (spec.stdio.stdin as { data: string }).data
        : ''
      child.stdin.end(input)
      const done = new Promise<{ exitCode: number | null }>((resolve, reject) => {
        child.on('error', reject)
        child.on('close', (code) => resolve({ exitCode: code }))
      })
      return {
        done,
        collected: {
          stdout: { readFrom: () => ({ text: stdout }) },
          stderr: { readFrom: () => ({ text: stderr }) },
        },
      }
    },
  }
  return seam as unknown as Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>
}

function makeService(root: string): GitReviewService {
  const ctx = {
    reflect: { provide() {} },
    inject(deps: string[], callback: (scope: Record<string, unknown>) => unknown) {
      if (deps.includes('subprocess')) callback({ subprocess: realSeam() })
      else if (deps.includes('workspaceRegistry')) callback({ workspaceRegistry: { list: () => [{ path: root }] } })
      else callback({})
    },
  }
  return new GitReviewService(ctx as never, {})
}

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

    await service.stageHunk({ root: status.root, path: 'a.txt', index: 1 }, signal)

    const staged = git(repo, ['diff', '--cached', '--', 'a.txt'])
    expect(staged).toContain('+LINE 35')
    expect(staged).not.toContain('+LINE 2')

    const worktree = git(repo, ['diff', '--', 'a.txt'])
    expect(worktree).toContain('+LINE 2')
    expect(worktree).not.toContain('+LINE 35')

    // The staged side now has exactly one hunk; reverse it back out.
    await service.unstageHunk({ root: status.root, path: 'a.txt', index: 0 }, signal)
    expect(git(repo, ['diff', '--cached', '--', 'a.txt'])).toBe('')
    expect(git(repo, ['diff', '--', 'a.txt'])).toContain('+LINE 2')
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

    await service.stageHunk({ root: status.root, path: 'a.txt', index: 0 }, signal)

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
    await expect(service.stageHunk({ root: status.root, path: 'u.txt', index: 0 }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
  })
})
