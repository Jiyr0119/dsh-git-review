/**
 * Git access for the Host half.
 *
 * Three rules shape this module:
 * 1. **No shell.** Everything is an argv array; paths are never interpolated into a
 *    command string.
 * 2. **No pathspec magic.** Every call runs with `--literal-pathspecs`, so a wire path
 *    such as `:(glob)**` is a file name, never a pattern that stages the whole tree.
 * 3. **Bounded.** Every invocation has a timeout and a collected-output cap, and the
 *    returned patch is cut at a byte limit.
 * 4. **Pure where it matters.** Parsing and path validation are plain functions, so the
 *    porcelain grammar is unit tested without spawning anything.
 * 5. **No inherited git state.** Every child starts with all `GIT_*` variables tombstoned,
 *    so the caller's shell cannot redirect the repository, index, object store or config
 *    away from the allowed root; read-only commands additionally force
 *    `core.fsmonitor=false`, so repository config cannot launch a monitor command on a
 *    read. Repository hooks on `commit` remain intentional (see the README).
 *
 * @module @jiyr0119/dsh-git-review/host/git
 */
import { sep } from 'node:path'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { hunkPatch, splitPatch } from '../shared'
export { hunkPatch } from '../shared'
import type { GitFileChange, GitStatus } from '../shared'

/** Default per-invocation timeout. */
export const GIT_TIMEOUT_MS = 15_000

/** Hard cap for collected stdout: large diffs are cut down afterwards. */
export const GIT_STDOUT_MAX_BYTES = 4 * 1024 * 1024

/**
 * Environment keys that redirect git away from the worktree it was pointed at.
 *
 * The fixed list documents the critical overrides even when they are absent from the
 * parent environment; {@link gitChildEnv} also tombstones every other inherited `GIT_*`
 * key, which covers `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_VALUE_<n>` and future overrides.
 */
export const GIT_ENV_CLEARED: readonly string[] = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_CONFIG',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_NOSYSTEM',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_PARAMETERS',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_CEILING_DIRECTORIES',
  'GIT_DISCOVERY_ACROSS_FILESYSTEM',
]

/**
 * Environment overrides for one git child: tombstone every inherited `GIT_*` key.
 *
 * The subprocess seam merges these entries onto its scrubbed parent base, where
 * `undefined` removes an ambient entry. Non-git variables are left to that base.
 * @param environment - inherited environment to inspect (the parent process by default).
 * @returns an env map whose values are all `undefined`, one per cleared key.
 */
export function gitChildEnv(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of GIT_ENV_CLEARED) env[key] = undefined
  for (const key of Object.keys(environment)) {
    if (key.startsWith('GIT_')) env[key] = undefined
  }
  return env
}

/**
 * Git verbs that only read repository state. `core.fsmonitor` is forced off for these
 * invocations so a repository's config cannot run a monitor command on a read.
 */
export const GIT_READ_ONLY_VERBS: ReadonlySet<string> = new Set([
  'status',
  'diff',
  'log',
  'for-each-ref',
  'rev-parse',
  'branch',
  'ls-files',
])

/**
 * Read-only hardening options for one git invocation.
 * @param args - git arguments, with the verb first.
 * @returns `-c core.fsmonitor=false` for read-only verbs, otherwise nothing.
 */
export function readOnlyConfigArgs(args: readonly string[]): readonly string[] {
  return GIT_READ_ONLY_VERBS.has(args[0] ?? '') ? ['-c', 'core.fsmonitor=false'] : []
}

/** One `git` run's facts. */
export interface GitRunResult {
  /** Exit code, null when the process died from a signal. */
  readonly code: number | null
  /** Collected stdout (bounded tail when the hard cap was hit). */
  readonly stdout: string
  /** Collected stderr, trimmed. */
  readonly stderr: string
  /** True when the process was aborted by our deadline. */
  readonly timedOut: boolean
}

/** Rejected before git is started — a caller mistake, not a git failure. */
export class GitRequestError extends Error {
  /** Offending wire field. */
  readonly field: string

  /**
   * @param field - wire field that failed validation.
   * @param message - human diagnostic.
   */
  constructor(field: string, message: string) {
    super(message)
    this.name = 'GitRequestError'
    this.field = field
  }
}

/** Git is not installed or not resolvable in the Host execution world. */
export class GitUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GitUnavailableError'
  }
}

/**
 * Run one git command in a repository.
 * @param subprocess - platform subprocess seam.
 * @param root - absolute repository root.
 * @param args - git arguments, without the executable.
 * @param signal - caller cancellation.
 * @param input - bytes written to stdin and closed before exit (patch application).
 * @returns exit facts and collected output.
 * @throws GitUnavailableError when `git` cannot be resolved.
 */
export async function runGit(
  subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
  root: string,
  args: readonly string[],
  signal?: AbortSignal,
  input?: string,
): Promise<GitRunResult> {
  let executable: string
  try {
    executable = await subprocess.resolveExecutable('git')
  } catch (error) {
    throw new GitUnavailableError(error instanceof Error ? error.message : String(error))
  }

  const deadline = new AbortController()
  const timer = setTimeout(() => { deadline.abort(new Error('git-timeout')) }, GIT_TIMEOUT_MS)
  const combined = signal === undefined ? deadline.signal : AbortSignal.any([signal, deadline.signal])
  try {
    combined.throwIfAborted()
    const harden = readOnlyConfigArgs(args)
    const handle = subprocess.spawn({
      // `--literal-pathspecs` is global: without it a wire path is a pathspec, and
      // `git add -- ':(glob)**'` stages the whole working tree.
      // `-c core.fsmonitor=false` on reads stops repository config from launching a
      // monitor command; writes keep the repository's own hook semantics.
      argv: [executable, '-C', root, '--no-pager', '--literal-pathspecs', ...harden, ...args],
      cwd: root,
      // Tombstone every inherited GIT_* variable so nothing in the parent environment can
      // redirect git to another repository, index, object store or config file.
      env: gitChildEnv(),
      stdio: {
        stdin: input === undefined ? 'ignore' : { data: input },
        stdout: { maxBytes: GIT_STDOUT_MAX_BYTES },
        stderr: { maxBytes: 64 * 1024 },
      },
      graceMs: 1_000,
      signal: combined,
    })
    const outcome = await handle.done
    const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
    const stderr = (handle.collected.stderr?.readFrom(0).text ?? '').trim()
    return { code: outcome.exitCode, stdout, stderr, timedOut: deadline.signal.aborted }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Parse `git status --porcelain=v2 --branch -z` output.
 *
 * The NUL-delimited form is the only one that survives paths containing newlines or
 * quotes; rename records carry their original path as the following NUL field.
 * @param output - raw stdout.
 * @returns branch facts and one entry per changed path.
 */
export function parsePorcelainV2(output: string): GitStatus {
  const records = output.split('\0')
  if (records.length > 0 && records[records.length - 1] === '') records.pop()

  const files: GitFileChange[] = []
  let branch: string | null = null
  let head: string | null | undefined
  let ahead = 0
  let behind = 0

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (record === '') continue

    if (record.startsWith('# ')) {
      const header = record.slice(2)
      if (header.startsWith('branch.head ')) {
        branch = header.slice('branch.head '.length)
      } else if (header.startsWith('branch.oid ')) {
        const oid = header.slice('branch.oid '.length)
        // A repository without commits reports `(initial)`: there is no HEAD commit yet.
        head = oid === '(initial)' ? null : oid
      } else if (header.startsWith('branch.ab ')) {
        const match = /^branch\.ab \+(\d+) -(\d+)$/u.exec(header)
        if (match !== null) {
          ahead = Number(match[1])
          behind = Number(match[2])
        }
      }
      continue
    }

    const kind = record[0]
    if (kind === '?') {
      files.push({ path: record.slice(2), index: '?', worktree: '?', untracked: true })
      continue
    }
    if (kind === '!') continue

    if (kind === '1' || kind === '2') {
      const parts = record.split(' ')
      const xy = parts[1] ?? '..'
      const path = (kind === '1' ? parts.slice(8) : parts.slice(9)).join(' ')
      if (kind === '2') {
        const origPath = records[i + 1] ?? ''
        i += 1
        files.push({ path, origPath, index: xy[0] ?? '.', worktree: xy[1] ?? '.', untracked: false })
      } else {
        files.push({ path, index: xy[0] ?? '.', worktree: xy[1] ?? '.', untracked: false })
      }
      continue
    }

    if (kind === 'u') {
      const parts = record.split(' ')
      const xy = parts[1] ?? 'UU'
      files.push({ path: parts.slice(10).join(' '), index: xy[0] ?? 'U', worktree: xy[1] ?? 'U', untracked: false })
    }
  }

  return { branch, ahead, behind, files, ...(head === undefined ? {} : { head }) }
}

/**
 * Validate a repository-relative path from the wire.
 * @param value - untrusted wire value.
 * @returns the path unchanged when it is a plain relative path.
 * @throws GitRequestError when it is absolute, empty, oversized, or contains `.`/`..`.
 */
export function parseRelPath(value: unknown): string {
  if (typeof value !== 'string' || value === '') throw new GitRequestError('path', 'path must be a non-empty string')
  if (value.length > 4096) throw new GitRequestError('path', 'path is too long')
  if (value.includes('\0')) throw new GitRequestError('path', 'path must not contain NUL')
  if (value.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(value)) {
    throw new GitRequestError('path', 'path must be repository-relative')
  }
  // Windows accepts `\` as a separator, so `..\..\x` would skip the segment check below.
  if (sep === '\\' && value.includes('\\')) {
    throw new GitRequestError('path', 'path must use forward slashes')
  }
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new GitRequestError('path', 'path must not contain empty, "." or ".." segments')
    }
  }
  return value
}

/**
 * Validate a revision expression (a comparison base or a branch name) from the wire.
 *
 * The value is a positional argument, so it must never look like an option: a leading
 * `-` would let `--output=<file>` write outside the repository.
 * @param value - untrusted wire value.
 * @param field - wire field name used in the diagnostic.
 * @returns the revision unchanged.
 * @throws GitRequestError when it is empty, oversized, an option, or contains whitespace.
 */
export function parseRevision(value: unknown, field = 'base'): string {
  if (typeof value !== 'string' || value === '') throw new GitRequestError(field, `${field} must be a non-empty string`)
  if (value.length > 256) throw new GitRequestError(field, `${field} is too long`)
  if (value.startsWith('-')) throw new GitRequestError(field, `${field} must not start with "-"`)
  if (/[\u0000-\u001f\u007f\s]/u.test(value)) throw new GitRequestError(field, `${field} must not contain whitespace or control characters`)
  return value
}

/** Args that list changed paths between a base revision and the worktree. */
export function nameStatusArgs(base: string): readonly string[] {
  return ['diff', '--name-status', '-z', '--no-color', '--no-ext-diff', base]
}

/**
 * Parse `git diff --name-status -z` output.
 *
 * Each record is a status word and a path; renames and copies add the source path as
 * the following NUL field, before the destination.
 * @param output - raw stdout.
 * @returns one entry per changed path.
 */
export function parseNameStatus(output: string): readonly { letter: string, path: string, origPath?: string }[] {
  const fields = output.split('\0')
  if (fields.length > 0 && fields[fields.length - 1] === '') fields.pop()
  const entries: { letter: string, path: string, origPath?: string }[] = []
  for (let i = 0; i < fields.length; i += 1) {
    const status = fields[i]
    if (status === undefined || status === '') continue
    const letter = status[0] ?? 'M'
    if (letter === 'R' || letter === 'C') {
      const from = fields[i + 1] ?? ''
      const to = fields[i + 2] ?? ''
      entries.push({ letter, path: to, origPath: from })
      i += 2
      continue
    }
    entries.push({ letter, path: fields[i + 1] ?? '' })
    i += 1
  }
  return entries
}

/**
 * Args for one file's diff against a base revision.
 * @param base - validated revision expression.
 * @param path - validated repository-relative path.
 * @param staged - diff the index against the base instead of the worktree.
 */
export function baseDiffArgs(base: string, path: string, staged: boolean): readonly string[] {
  return [
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    ...(staged ? ['--cached'] : []),
    base,
    '--',
    path,
  ]
}

/** Smallest number of commit headlines a client may ask for. */
export const LOG_LIMIT_MIN = 1

/** Largest number of commit headlines the Host will return. */
export const LOG_LIMIT_MAX = 20

/** Headlines read when the client does not ask for a count. */
export const LOG_LIMIT_DEFAULT = 5

/**
 * Clamp a client-requested commit count.
 * @param value - untrusted wire value.
 * @returns the clamped count.
 * @throws GitRequestError when the value is not a finite number.
 */
export function parseLogLimit(value: unknown): number {
  if (value === undefined) return LOG_LIMIT_DEFAULT
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new GitRequestError('limit', 'limit must be a finite number')
  return Math.min(Math.max(Math.floor(value), LOG_LIMIT_MIN), LOG_LIMIT_MAX)
}

/**
 * Args for the newest commit headlines.
 *
 * One record per line, `%h` and `%s` separated by a NUL: a subject may contain the
 * separator's printable lookalikes but never NUL, and `%s` is already a single line.
 * @param limit - clamped count.
 */
export function logArgs(limit: number): readonly string[] {
  return ['log', '-n', String(limit), '--no-color', '--no-show-signature', '--format=%h%x00%s']
}

/**
 * Parse `git log --format=%h%x00%s` output.
 * @param output - raw stdout.
 * @returns one headline per commit, in git's order (newest first).
 */
export function parseLog(output: string): readonly { hash: string, subject: string }[] {
  const entries: { hash: string, subject: string }[] = []
  for (const line of output.split('\n')) {
    if (line === '') continue
    const separator = line.indexOf('\0')
    const hash = separator === -1 ? line : line.slice(0, separator)
    if (hash === '') continue
    const subject = separator === -1 ? '' : line.slice(separator + 1)
    entries.push({ hash, subject })
  }
  return entries
}

/** Args that list the local branch names. */
export const branchListArgs: readonly string[] = ['for-each-ref', '--format=%(refname:short)', 'refs/heads']

/** Args that print the checked-out branch, empty when HEAD is detached. */
export const currentBranchArgs: readonly string[] = ['branch', '--show-current']

/** Args that check out one branch (git refuses to overwrite local changes). */
export function switchArgs(name: string): readonly string[] {
  return ['switch', name]
}

/** Args that resolve the worktree root (porcelain paths are relative to it). */
export const repoRootArgs: readonly string[] = ['rev-parse', '--show-toplevel']

/**
 * Args for the working-tree status listing.
 *
 * `-uall` expands an untracked directory into its files: git otherwise reports the
 * collapsed record `? newdir/`, which cannot be rendered as a patch because
 * `git diff --no-index` refuses to compare a file with a directory.
 */
export const statusArgs: readonly string[] = ['status', '--porcelain=v2', '--branch', '-uall', '-z']

/**
 * Args for one file's unified diff.
 * @param path - validated repository-relative path.
 * @param staged - diff the index against HEAD instead of the worktree.
 */
export function diffArgs(path: string, staged: boolean): readonly string[] {
  return [
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    ...(staged ? ['--cached'] : []),
    '--',
    path,
  ]
}

/** Args for an untracked file's diff (`git diff --no-index` against /dev/null). */
export function untrackedDiffArgs(path: string): readonly string[] {
  return ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-index', '--', '/dev/null', path]
}

/**
 * Cut a patch at the configured byte budget without splitting a UTF-8 code point.
 * @param patch - full patch text.
 * @param maxBytes - byte budget.
 * @returns the visible prefix and whether anything was dropped.
 */
export function limitPatch(patch: string, maxBytes: number): { patch: string; truncated: boolean } {
  if (Buffer.byteLength(patch, 'utf8') <= maxBytes) return { patch, truncated: false }
  const bytes = Buffer.from(patch, 'utf8').subarray(0, maxBytes)
  // Decoding a sliced buffer is safe: Buffer#toString replaces a split tail with U+FFFD,
  // so drop a trailing replacement character rather than rendering it.
  const text = bytes.toString('utf8').replace(/\uFFFD$/u, '')
  return { patch: text, truncated: true }
}

/** Maximum accepted commit message length. */
export const MESSAGE_MAX = 4_000

/** Recursive-add one path to the index (also records deletions). */
export function stageArgs(path: string): readonly string[] {
  return ['add', '--', path]
}

/** Move one path back out of the index (`git restore --staged`). */
export function unstageArgs(path: string): readonly string[] {
  return ['restore', '--staged', '--', path]
}

/** Commit whatever is staged, with the message as a separate argv value. */
export function commitArgs(message: string): readonly string[] {
  return ['commit', '-m', message]
}

/**
 * Rewrite the previous commit.
 * @param message - replacement message; omitted keeps the existing one (`--no-edit`).
 */
export function amendArgs(message?: string): readonly string[] {
  return ['commit', '--amend', ...(message === undefined ? ['--no-edit'] : ['-m', message])]
}

/** Smallest patch budget a client may ask for. */
export const DIFF_LIMIT_MIN = 1_024

/**
 * Clamp a client-requested patch budget.
 * @param value - untrusted wire value.
 * @returns the clamped byte budget, or `undefined` when the client did not ask.
 * @throws GitRequestError when the value is not a finite number.
 */
export function parseDiffLimit(value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new GitRequestError('limit', 'limit must be a finite number')
  return Math.min(Math.max(Math.floor(value), DIFF_LIMIT_MIN), GIT_STDOUT_MAX_BYTES)
}

/**
 * Validate a commit message from the wire.
 * @param value - untrusted wire value.
 * @returns the trimmed message.
 * @throws GitRequestError when it is empty, oversized, or contains NUL/other control characters.
 */
export function parseCommitMessage(value: unknown): string {
  if (typeof value !== 'string') throw new GitRequestError('message', 'message must be a string')
  const message = value.trim()
  if (message === '') throw new GitRequestError('message', 'message must not be blank')
  if (message.length > MESSAGE_MAX) throw new GitRequestError('message', `message must be at most ${MESSAGE_MAX} characters`)
  // Newlines and tabs are legitimate in a commit message; other control characters are not.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(message)) {
    throw new GitRequestError('message', 'message must not contain control characters')
  }
  return message
}

/** Args that apply one patch fragment to the index (`--reverse` takes a hunk back out). */
export function applyArgs(reverse: boolean): readonly string[] {
  return ['apply', '--cached', '--whitespace=nowarn', ...(reverse ? ['--reverse'] : [])]
}

/** Args that restore one path in the worktree from the index. */
export function restoreArgs(path: string): readonly string[] {
  return ['restore', '--worktree', '--', path]
}

/** Args that delete one untracked path (no shell glob: literal pathspecs are global). */
export function cleanArgs(path: string): readonly string[] {
  return ['clean', '-f', '--', path]
}
