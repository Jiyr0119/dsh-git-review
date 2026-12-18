/**
 * Test-only subprocess seam: implements the slice of `SubprocessRuntime` that `runGit`
 * uses, on top of node's child_process. Lets the real `GitReviewService` drive real git
 * in an integration test without the DSH host.
 */
import { spawn } from 'node:child_process'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { GitReviewService } from '../src/host/remote'

/** The spawn spec fields this seam reads. */
export interface SeamSpec {
  readonly argv: readonly string[]
  readonly cwd: string
  readonly stdio: { readonly stdin: unknown }
  /** Environment entries merged over the parent; `undefined` removes an ambient key. */
  readonly env?: NodeJS.ProcessEnv
}

/** A seam that runs the real executable, including a batch stdin write. */
export function realSeam(): Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'> {
  const seam = {
    resolveExecutable: async (): Promise<string> => 'git',
    spawn(spec: SeamSpec) {
      // Node's child_process omits `undefined` env values, which is the tombstone the
      // Host uses to strip inherited GIT_* variables.
      const child = spawn(spec.argv[0] ?? 'git', spec.argv.slice(1), {
        cwd: spec.cwd,
        ...(spec.env === undefined ? {} : { env: { ...process.env, ...spec.env } }),
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
      const input = typeof spec.stdio.stdin === 'object' && spec.stdio.stdin !== null
        ? (spec.stdio.stdin as { data: string }).data
        : ''
      // A command that never reads stdin (status, diff, ...) can exit before the write
      // lands; the seam contract is that the caller does not care, so swallow EPIPE.
      child.stdin.on('error', () => {})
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

/** A service whose allowlist is exactly `root`. */
export function makeService(root: string): GitReviewService {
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
