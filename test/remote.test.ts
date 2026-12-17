/**
 * The Remote service is the security boundary: these tests drive it through a stub
 * Cordis context and a stub subprocess seam, so the allowlist, the real-path
 * resolution and the exact argv of every git call are checked without spawning git.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { GitReviewService } from '../src/host/remote'
import { normalizeRoot } from '../src/host/roots'
import { hunkDigest, hunkPatch } from '../src/shared'
import type { GitReviewConfig } from '../src/index'

type FakeRun = { code?: number; stdout?: string; stderr?: string }
type Handler = (argv: readonly string[], cwd: string) => FakeRun

const scratch = mkdtempSync(join(tmpdir(), 'dsh-remote-'))

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** One recorded spawn: argv plus the stdio dispositions (stdin carries a patch). */
interface SpawnSpec {
  readonly argv: readonly string[]
  readonly cwd: string
  readonly stdio: { readonly stdin: unknown }
}

/** A subprocess seam that records argv and replies from `handler`. */
function fakeSubprocess(handler: Handler): {
  readonly calls: string[][]
  readonly specs: SpawnSpec[]
  readonly seam: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>
} {
  const calls: string[][] = []
  const specs: SpawnSpec[] = []
  const seam = {
    resolveExecutable: async (): Promise<string> => '/usr/bin/git',
    spawn(options: { argv: readonly string[], cwd: string, stdio: { stdin: unknown } }) {
      calls.push([...options.argv])
      specs.push(options)
      const run = handler(options.argv, options.cwd)
      return {
        done: Promise.resolve({ exitCode: run.code ?? 0 }),
        collected: {
          stdout: { readFrom: () => ({ text: run.stdout ?? '' }) },
          stderr: { readFrom: () => ({ text: run.stderr ?? '' }) },
        },
      }
    },
  }
  return { calls, specs, seam: seam as unknown as Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'> }
}

/** Minimal Cordis context: services are injected synchronously when present. */
function stubContext(services: Record<string, unknown>): never {
  return {
    reflect: { provide() {} },
    inject(deps: string[], callback: (scope: Record<string, unknown>) => unknown) {
      if (deps.every((name) => name in services)) callback(services)
    },
  } as never
}

interface ServiceOptions {
  readonly seam: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>
  readonly workspaces?: readonly string[]
  readonly session?: { readonly id: string, readonly cwd: string }
  readonly config?: GitReviewConfig
}

function makeService(options: ServiceOptions): GitReviewService {
  const services: Record<string, unknown> = {
    subprocess: options.seam,
    workspaceRegistry: { list: () => (options.workspaces ?? []).map((path) => ({ path })) },
  }
  if (options.session !== undefined) {
    const session = options.session
    services.sessions = { get: (id: string) => (id === session.id ? { header: { cwd: session.cwd } } : undefined) }
  }
  return new GitReviewService(stubContext(services), options.config ?? {})
}

const signal = new AbortController().signal

describe('root allowlist', () => {
  it('accepts a registered workspace and runs every call through the platform seam', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '1 .M N... 100644 100644 100644 aaaa bbbb a.txt\0' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.status({ root: '/repo' }, signal)

    expect(payload.root).toBe('/repo')
    expect(payload.status.files).toEqual([{ path: 'a.txt', index: '.', worktree: 'M', untracked: false }])
    expect(calls).toHaveLength(2)
    // Global hardening flags are on every invocation, before the git verb.
    expect(calls[0]?.slice(1, 5)).toEqual(['-C', '/repo', '--no-pager', '--literal-pathspecs'])
    expect(calls[1]?.slice(5)).toEqual(['status', '--porcelain=v2', '--branch', '-uall', '-z'])
  })

  it('refuses a root outside the allowlist before spawning git', async () => {
    const { calls, seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.status({ root: '/etc' }, signal)).rejects.toMatchObject({ code: 'git-review/root-not-allowed' })
    expect(calls).toHaveLength(0)
  })

  it('refuses a symlink inside the workspace that points at another repository', async () => {
    const outside = join(scratch, 'outside-repo')
    const workspace = join(scratch, 'workspace')
    mkdirSync(outside)
    mkdirSync(workspace)
    symlinkSync(outside, join(workspace, 'link'))

    const { calls, seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: [workspace] })

    for (const call of [
      () => service.status({ root: join(workspace, 'link') }, signal),
      () => service.diff({ root: join(workspace, 'link'), path: 'a.txt' }, signal),
      () => service.stage({ root: join(workspace, 'link'), path: 'a.txt' }, signal),
      () => service.unstage({ root: join(workspace, 'link'), path: 'a.txt' }, signal),
      () => service.commit({ root: join(workspace, 'link'), message: 'nope' }, signal),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'git-review/root-not-allowed' })
    }
    expect(calls).toHaveLength(0)
  })

  it('accepts a workspace that is itself opened through a symlink', async () => {
    const real = join(scratch, 'real-workspace')
    const alias = join(scratch, 'alias-workspace')
    mkdirSync(real)
    symlinkSync(real, alias)

    const realPath = normalizeRoot(realpathSync.native(real))
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: `${realPath}\n` }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: [alias] })

    await expect(service.status({ root: alias }, signal)).resolves.toMatchObject({ root: realPath })
  })

  it('refuses a repository root that sits above the workspace', async () => {
    const { seam } = fakeSubprocess(() => ({ stdout: '/ws\n' }))
    const service = makeService({ seam, workspaces: ['/ws/project'] })

    await expect(service.status({ root: '/ws/project' }, signal)).rejects.toMatchObject({ code: 'git-review/outside-workspace' })
  })

  it('uses the calling session cwd as an allowed root', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, session: { id: 's1', cwd: '/repo' } })

    await expect(service.status({ root: '/repo', sessionId: 's1' }, signal)).resolves.toMatchObject({ root: '/repo' })
    await expect(service.status({ root: '/repo', sessionId: 'other' }, signal)).rejects.toMatchObject({ code: 'git-review/root-not-allowed' })
  })

  it('rejects a malformed request object and a non-string root', async () => {
    const { seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.status(null as never, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    await expect(service.status({ root: 42 as never }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
  })
})

describe('status', () => {
  it('hides untracked files when the setting is off', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '1 .M N... 100644 100644 100644 aaaa bbbb a.txt\0? u.txt\0' }
    })
    const service = makeService({ seam, workspaces: ['/repo'], config: { showUntracked: false } })

    const payload = await service.status({ root: '/repo' }, signal)
    expect(payload.status.files.map((file) => file.path)).toEqual(['a.txt'])
  })

  it('maps a non-repository failure onto not-a-repo', async () => {
    const { seam } = fakeSubprocess(() => ({ code: 128, stderr: 'fatal: not a git repository (or any of the parent directories)' }))
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.status({ root: '/repo' }, signal)).rejects.toMatchObject({ code: 'git-review/not-a-repo' })
  })
})

describe('diff', () => {
  it('resolves the worktree root before diffing, even when the client sends a subdirectory', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      return { stdout: 'diff --git a/a.txt b/a.txt\n' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.diff({ root: '/repo/src', path: 'a.txt' }, signal)

    expect(payload).toEqual({ patch: 'diff --git a/a.txt b/a.txt\n', truncated: false, untracked: false, limit: 256 * 1024 })
    expect(calls.map((argv) => argv[2])).toEqual(['/repo/src', '/repo', '/repo'])
    expect(calls[2]?.slice(5)).toEqual(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--', 'a.txt'])
  })

  it('renders an untracked file through --no-index and accepts exit 1', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 1, stderr: 'error: pathspec did not match' }
      return { code: 1, stdout: 'diff --git a/new.md b/new.md\n+# hi\n' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.diff({ root: '/repo', path: 'new.md' }, signal)
    expect(payload).toMatchObject({ untracked: true, truncated: false })
    expect(payload.patch).toContain('+# hi')
    expect(calls[2]?.slice(5)).toEqual(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-index', '--', '/dev/null', 'new.md'])
  })

  it('asks for the staged side when requested', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.diff({ root: '/repo', path: 'a.txt', staged: true }, signal)
    expect(calls[2]?.slice(5)).toContain('--cached')
  })

  it('refuses an untracked path that escapes the worktree through a directory symlink', async () => {
    // Reproduction of the M6 finding: `linkdir -> /outside` makes `--no-index` follow
    // the link and return a file from outside the workspace.
    const repo = join(scratch, 'symlink-repo')
    const outside = join(scratch, 'symlink-outside')
    mkdirSync(repo)
    mkdirSync(outside)
    writeFileSync(join(outside, 'passwd'), 'secret\n')
    symlinkSync(outside, join(repo, 'linkdir'))
    const real = normalizeRoot(realpathSync.native(repo))

    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: `${real}\n` }
      if (argv.includes('ls-files')) return { code: 1, stderr: 'error: pathspec did not match' }
      return { code: 1, stdout: 'diff --git a/linkdir/passwd b/linkdir/passwd\n+secret\n' }
    })
    const service = makeService({ seam, workspaces: [repo] })

    await expect(service.diff({ root: repo, path: 'linkdir/passwd' }, signal))
      .rejects.toMatchObject({ code: 'git-review/path-not-allowed' })
    // Refused before the untracked probe and before `git diff --no-index` can read it.
    expect(calls).toHaveLength(1)
    expect(calls.some((argv) => argv.includes('--no-index'))).toBe(false)
  })

  it('allows a symlink that resolves inside the worktree', async () => {
    const repo = join(scratch, 'inside-link-repo')
    mkdirSync(repo)
    writeFileSync(join(repo, 'real.txt'), 'inside\n')
    symlinkSync(join(repo, 'real.txt'), join(repo, 'alias.txt'))
    const real = normalizeRoot(realpathSync.native(repo))

    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: `${real}\n` }
      if (argv.includes('ls-files')) return { code: 1, stderr: 'error: pathspec did not match' }
      return { code: 1, stdout: 'diff --git a/alias.txt b/alias.txt\n+inside\n' }
    })
    const service = makeService({ seam, workspaces: [repo] })

    await expect(service.diff({ root: repo, path: 'alias.txt' }, signal))
      .resolves.toMatchObject({ untracked: true })
  })
})

describe('writes', () => {
  it('stages one literal path — pathspec magic is never interpreted', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.stage({ root: '/repo', path: 'a b.ts' }, signal)
    expect(calls[1]?.slice(5)).toEqual(['add', '--', 'a b.ts'])

    await service.stage({ root: '/repo', path: ':(glob)**' }, signal)
    expect(calls[4]?.slice(5)).toEqual(['add', '--', ':(glob)**'])
    // The global flag is what makes the two identical to git.
    expect(calls[4]).toContain('--literal-pathspecs')
  })

  it('unstages one literal path', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.unstage({ root: '/repo', path: 'a b.ts' }, signal)
    expect(calls[1]?.slice(5)).toEqual(['restore', '--staged', '--', 'a b.ts'])
  })

  it('rejects an absolute or traversing path before git runs', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.stage({ root: '/repo', path: '../escape' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    await expect(service.stage({ root: '/repo', path: '/etc/passwd' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls.every((argv) => !argv.includes('add'))).toBe(true)
  })

  it('maps "nothing to commit" onto its own code', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { code: 1, stderr: 'nothing to commit, working tree clean' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.commit({ root: '/repo', message: 'fix' }, signal)).rejects.toMatchObject({ code: 'git-review/nothing-to-commit' })
  })

  it('rejects a blank or control-character commit message', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.commit({ root: '/repo', message: '   ' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    await expect(service.commit({ root: '/repo', message: 'a\u001bb' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls.every((argv) => !argv.includes('commit'))).toBe(true)
  })

  it('commits the staged changes and returns the fresh status plus the commit id', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('--short')) return { stdout: 'abc1234\n' }
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('status')) return { stdout: '' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.commit({ root: '/repo', message: '  fix: the thing  ' }, signal)

    expect(payload).toMatchObject({ root: '/repo', commit: 'abc1234' })
    expect(payload.status.files).toEqual([])
    expect(calls[1]?.slice(5)).toEqual(['commit', '-m', 'fix: the thing'])
  })
})

describe('hunk writes', () => {
  const PATCH = [
    'diff --git a/a.txt b/a.txt',
    'index 1111111..2222222 100644',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,2 +1,2 @@',
    '-one',
    '+ONE',
    ' two',
    '@@ -10,2 +10,2 @@',
    '-ten',
    '+TEN',
    ' eleven',
    '',
  ].join('\n')

  it('applies exactly one hunk to the index, through stdin', async () => {
    const { calls, specs, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      if (argv.includes('diff')) return { stdout: PATCH }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.stageHunk({ root: '/repo', path: 'a.txt', index: 1 }, signal)

    expect(calls[2]?.slice(5)).toEqual(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--', 'a.txt'])
    expect(calls[3]?.slice(5)).toEqual(['apply', '--cached', '--whitespace=nowarn'])
    const stdin = specs[3]?.stdio.stdin as { data: string }
    expect(stdin.data).toContain('@@ -10,2 +10,2 @@')
    expect(stdin.data).not.toContain('@@ -1,2 +1,2 @@')
    expect(stdin.data).toContain('diff --git a/a.txt b/a.txt')
  })

  it('reverses one hunk of the staged diff', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('diff')) return { stdout: PATCH }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.unstageHunk({ root: '/repo', path: 'a.txt', index: 0 }, signal)

    expect(calls[1]?.slice(5)).toContain('--cached')
    expect(calls[2]?.slice(5)).toContain('--reverse')
  })

  it('refuses an untracked file and an out-of-range hunk', async () => {
    const untracked = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 1, stderr: 'not tracked' }
      return { stdout: '' }
    })
    const service = makeService({ seam: untracked.seam, workspaces: ['/repo'] })
    await expect(service.stageHunk({ root: '/repo', path: 'new.md', index: 0 }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(untracked.calls.every((argv) => !argv.includes('apply'))).toBe(true)

    const ranged = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      if (argv.includes('diff')) return { stdout: PATCH }
      return { stdout: '' }
    })
    const other = makeService({ seam: ranged.seam, workspaces: ['/repo'] })
    await expect(other.stageHunk({ root: '/repo', path: 'a.txt', index: 9 }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    await expect(other.stageHunk({ root: '/repo', path: 'a.txt', index: -1 }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(ranged.calls.every((argv) => !argv.includes('apply'))).toBe(true)
  })

  it('refuses a hunk whose digest no longer matches the re-read patch', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      if (argv.includes('diff')) return { stdout: PATCH }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.stageHunk({ root: '/repo', path: 'a.txt', index: 0, digest: '0000000000000000' }, signal))
      .rejects.toMatchObject({ code: 'git-review/stale-hunk' })
    expect(calls.every((argv) => !argv.includes('apply'))).toBe(true)
  })

  it('applies the hunk when the digest matches what the client displayed', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      if (argv.includes('diff')) return { stdout: PATCH }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })
    const digest = hunkDigest(hunkPatch(PATCH, 1))

    await service.stageHunk({ root: '/repo', path: 'a.txt', index: 1, digest }, signal)
    expect(calls.some((argv) => argv.includes('apply'))).toBe(true)
  })

  it('rejects a malformed digest before spawning git', async () => {
    const { calls, seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.stageHunk({ root: '/repo', path: 'a.txt', index: 0, digest: 'nope' }, signal))
      .rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls).toHaveLength(0)
  })

  it('surfaces a failed apply as write-failed', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      if (argv.includes('diff')) return { stdout: PATCH }
      return { code: 1, stderr: 'error: patch does not apply' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })
    await expect(service.stageHunk({ root: '/repo', path: 'a.txt', index: 0 }, signal)).rejects.toMatchObject({ code: 'git-review/write-failed' })
  })
})

describe('discard', () => {
  it('restores a tracked file in the worktree', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.discard({ root: '/repo', path: 'a.txt' }, signal)

    expect(calls[2]?.slice(5)).toEqual(['restore', '--worktree', '--', 'a.txt'])
    expect(payload.root).toBe('/repo')
  })

  it('deletes an untracked file', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 1, stderr: 'not tracked' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.discard({ root: '/repo', path: 'u.txt' }, signal)

    expect(calls[2]?.slice(5)).toEqual(['clean', '-f', '--', 'u.txt'])
  })
})

describe('untracked filtering', () => {
  it('counts the untracked files it hid instead of reporting a clean tree', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '# branch.head main\0? u.txt\0' }
    })
    const service = makeService({ seam, workspaces: ['/repo'], config: { showUntracked: false } })

    const payload = await service.status({ root: '/repo' }, signal)
    expect(payload.hiddenUntracked).toBe(1)
    expect(payload.status.files).toEqual([])
  })

  it('omits the count when nothing was hidden', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '# branch.head main\0? u.txt\0' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.status({ root: '/repo' }, signal)).resolves.toMatchObject({ root: '/repo' })
    const payload = await service.status({ root: '/repo' }, signal)
    expect(payload.hiddenUntracked).toBeUndefined()
  })
})

describe('comparison base', () => {
  it('lists the changes since a base, including untracked files', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('--name-status')) return { stdout: 'M\0a.txt\0A\0b.txt\0' }
      return { stdout: '# branch.head main\0? u.txt\0' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.status({ root: '/repo', base: 'HEAD~1' }, signal)

    expect(payload.base).toBe('HEAD~1')
    expect(payload.status.files).toEqual([
      { path: 'a.txt', index: 'M', worktree: '.', untracked: false, letter: 'M' },
      { path: 'b.txt', index: 'A', worktree: '.', untracked: false, letter: 'A' },
      { path: 'u.txt', index: '?', worktree: '?', untracked: true },
    ])
    expect(calls[2]?.slice(5)).toEqual(['diff', '--name-status', '-z', '--no-color', '--no-ext-diff', 'HEAD~1'])
  })

  it('diffs one file against the base, or against the base index', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      return { stdout: 'diff --git a/a.txt b/a.txt\n' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.diff({ root: '/repo', path: 'a.txt', base: 'main' }, signal)
    expect(calls[2]?.slice(5)).toEqual(['diff', '--no-color', '--no-ext-diff', '--no-textconv', 'main', '--', 'a.txt'])

    await service.diff({ root: '/repo', path: 'a.txt', base: 'main', staged: true }, signal)
    expect(calls[5]?.slice(5)).toContain('--cached')
    expect(calls[5]?.slice(5)).toContain('main')
  })

  it('rejects a base that looks like an option', async () => {
    const { calls, seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: ['/repo'] })
    await expect(service.status({ root: '/repo', base: '--output=/tmp/x' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls).toHaveLength(0)
  })
})

describe('branches', () => {
  it('lists the local branches and the checked-out one', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('for-each-ref')) return { stdout: 'feature\nmain\n' }
      return { stdout: 'main\n' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.branches({ root: '/repo' }, signal)).resolves.toEqual({
      root: '/repo',
      current: 'main',
      detached: false,
      branches: ['feature', 'main'],
    })
  })

  it('reports a detached HEAD', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('for-each-ref')) return { stdout: 'main\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.branches({ root: '/repo' }, signal)).resolves.toMatchObject({ current: null, detached: true })
  })

  it('checks out a branch and returns the fresh status', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('switch')) return { stdout: '' }
      return { stdout: '# branch.head feature\0' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.switchBranch({ root: '/repo', name: 'feature' }, signal)

    expect(calls[1]?.slice(5)).toEqual(['switch', 'feature'])
    expect(payload.status.branch).toBe('feature')
  })

  it('rejects an unknown branch and an option-shaped name', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { code: 1, stderr: 'fatal: invalid reference: nope' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.switchBranch({ root: '/repo', name: 'nope' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    await expect(service.switchBranch({ root: '/repo', name: '--force' }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls.every((argv) => !argv.includes('--force'))).toBe(true)
  })
})

describe('amend and patch budget', () => {
  it('amends with --no-edit when the message is blank', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('--short')) return { stdout: 'abc1234\n' }
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: '' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await service.commit({ root: '/repo', message: '   ', amend: true }, signal)
    expect(calls[1]?.slice(5)).toEqual(['commit', '--amend', '--no-edit'])

    await service.commit({ root: '/repo', message: 'new subject', amend: true }, signal)
    expect(calls[5]?.slice(5)).toEqual(['commit', '--amend', '-m', 'new subject'])
  })

  it('honours and clamps a requested patch budget', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      if (argv.includes('ls-files')) return { code: 0, stdout: 'a.txt\0' }
      return { stdout: 'x'.repeat(4_096) }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const small = await service.diff({ root: '/repo', path: 'a.txt', limit: 1_000 }, signal)
    expect(small.limit).toBe(1_024)
    expect(small.truncated).toBe(true)
    expect(Buffer.byteLength(small.patch, 'utf8')).toBeLessThanOrEqual(1_024)

    const huge = await service.diff({ root: '/repo', path: 'a.txt', limit: 99_999_999 }, signal)
    expect(huge.limit).toBe(4 * 1024 * 1024)
    expect(huge.truncated).toBe(false)

    const fallback = await service.diff({ root: '/repo', path: 'a.txt' }, signal)
    expect(fallback.limit).toBe(256 * 1024)
  })

  it('rejects a non-finite patch budget before spawning git', async () => {
    const { calls, seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: ['/repo'] })
    await expect(service.diff({ root: '/repo', path: 'a.txt', limit: Number.NaN }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls).toHaveLength(0)
  })
})

describe('commit history endpoint', () => {
  it('reads headlines through the seam with the exact log argv', async () => {
    const { calls, seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { stdout: 'abc1234\0feat: the thing\ndef5678\0fix: another\n' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    const payload = await service.log({ root: '/repo', limit: 2 }, signal)
    expect(payload.root).toBe('/repo')
    expect(payload.entries).toEqual([
      { hash: 'abc1234', subject: 'feat: the thing' },
      { hash: 'def5678', subject: 'fix: another' },
    ])
    expect(calls[1]?.slice(5)).toEqual(['log', '-n', '2', '--no-color', '--no-show-signature', '--format=%h%x00%s'])
  })

  it('reports a repository without commits as an empty history', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { code: 128, stderr: "fatal: your current branch 'main' does not have any commits yet" }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.log({ root: '/repo' }, signal)).resolves.toEqual({ root: '/repo', entries: [] })
  })

  it('surfaces an unexpected git failure instead of an empty list', async () => {
    const { seam } = fakeSubprocess((argv) => {
      if (argv.includes('rev-parse')) return { stdout: '/repo\n' }
      return { code: 1, stderr: 'fatal: bad object HEAD' }
    })
    const service = makeService({ seam, workspaces: ['/repo'] })

    await expect(service.log({ root: '/repo' }, signal)).rejects.toMatchObject({ code: 'git-review/failed' })
  })

  it('rejects a non-finite count before spawning git', async () => {
    const { calls, seam } = fakeSubprocess(() => ({ stdout: '' }))
    const service = makeService({ seam, workspaces: ['/repo'] })
    await expect(service.log({ root: '/repo', limit: Number.NaN }, signal)).rejects.toMatchObject({ code: 'git-review/bad-request' })
    expect(calls).toHaveLength(0)
  })
})
