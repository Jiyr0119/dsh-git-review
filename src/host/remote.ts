/**
 * The `gitReview` Typert Remote service: read-only Git facts for the panel.
 *
 * The gateway discovers these endpoints through source-mode reflection, so the method
 * signatures stay `(request, signal)` with simple parameter names, and every method
 * validates its own input (the gateway only proves JSON safety).
 *
 * Repository roots are allowlisted: the host's registered workspaces, the deployed
 * workspace root, or the calling session's cwd. Anything else is refused before git
 * runs, so a client cannot ask the host to inspect an arbitrary directory.
 *
 * @module @jiyr0119/dsh-git-review/host/remote
 */
import { isAbsolute, normalize as normalizePath, relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { GIT_NAMESPACE } from '../shared'
import type { CommitPayload, CommitRequest, DiffPayload, DiffRequest, StageRequest, StatusPayload, StatusRequest, UnstageRequest } from '../shared'
import type { GitReviewConfig } from '../index'
import { commitArgs, diffArgs, GitRequestError, GitUnavailableError, limitPatch, parseCommitMessage, parseRelPath, parsePorcelainV2, repoRootArgs, runGit, stageArgs, unstageArgs, untrackedDiffArgs } from './git'
import { readField } from './settings'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The owner refused a payload that failed business validation. */
    'git-review/bad-request': { readonly field?: string }
    /** The requested root is not one of the host's allowed workspaces. */
    'git-review/root-not-allowed': { readonly root?: string }
    /** The root is not inside a Git worktree. */
    'git-review/not-a-repo': { readonly root?: string }
    /** No `git` executable is resolvable by the host. */
    'git-review/git-unavailable': {}
    /** The invocation exceeded its deadline. */
    'git-review/timeout': {}
    /** git exited non-zero for an unexpected reason. */
    'git-review/failed': { readonly reason?: string }
    /** The repository root is not inside any allowed workspace. */
    'git-review/outside-workspace': { readonly root?: string }
    /** `git commit` found nothing staged. */
    'git-review/nothing-to-commit': {}
    /** A write command failed for a reason git reported. */
    'git-review/write-failed': { readonly reason?: string }
  }
}

/** Host services this plugin uses when present. */
interface GitHostServices {
  registry?: { list(): ReadonlyArray<{ path?: unknown }> }
  sandbox?: { workspaceRoot?: unknown }
  sessions?: { get(id: string): { header?: { cwd?: unknown } } | undefined }
  subprocess?: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>
}

/** Strip trailing separators so `/a/b/` and `/a/b` compare equal. */
function normalizeRoot(root: string): string {
  const normalized = normalizePath(root)
  return normalized.length > 1 && normalized.endsWith(sep) ? normalized.slice(0, -1) : normalized
}

/**
 * Is `child` equal to or inside `parent`?
 * @param child - absolute path.
 * @param parent - absolute path.
 */
function isInsideOrEqual(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Host half of the plugin. */
export class GitReviewService extends TypertRemoteService {
  private readonly config: GitReviewConfig
  private readonly services: GitHostServices = {}

  /**
   * @param ctx - owning Cordis context; the service is rejected when it is disposed.
   * @param config - resolved plugin settings.
   */
  constructor(ctx: Context, config: GitReviewConfig = {}) {
    super(ctx, GIT_NAMESPACE)
    this.config = config
    ctx.inject(['workspaceRegistry'], (scope) => {
      const registry = (scope as unknown as { workspaceRegistry?: GitHostServices['registry'] }).workspaceRegistry
      if (registry !== undefined && typeof registry.list === 'function') this.services.registry = registry
    })
    ctx.inject(['sandboxPolicy'], (scope) => {
      const sandbox = (scope as unknown as { sandboxPolicy?: GitHostServices['sandbox'] }).sandboxPolicy
      if (sandbox !== undefined && typeof sandbox.workspaceRoot === 'string') this.services.sandbox = sandbox
    })
    ctx.inject(['sessions'], (scope) => {
      const sessions = (scope as unknown as { sessions?: GitHostServices['sessions'] }).sessions
      if (sessions !== undefined && typeof sessions.get === 'function') this.services.sessions = sessions
    })
    ctx.inject(['subprocess'], (scope) => {
      const subprocess = (scope as unknown as { subprocess?: GitHostServices['subprocess'] }).subprocess
      if (subprocess !== undefined && typeof subprocess.spawn === 'function') this.services.subprocess = subprocess
    })
  }

  /**
   * Roots this call may inspect: registered workspaces ∪ deployed workspace root ∪
   * the calling session's cwd.
   * @param sessionId - optional calling session.
   * @returns the allowed roots, or `null` when none is known (fail closed).
   */
  private allowedRoots(sessionId?: string): readonly string[] | null {
    const roots = new Set<string>()
    const add = (value: unknown): void => {
      if (typeof value === 'string' && value !== '') roots.add(normalizeRoot(value))
    }
    try {
      for (const workspace of this.services.registry?.list() ?? []) add(workspace.path)
    } catch {
      // A registry that is still starting must not drop the other known roots.
    }
    add(this.services.sandbox?.workspaceRoot)
    if (sessionId !== undefined && sessionId !== '') {
      try {
        add(this.services.sessions?.get(sessionId)?.header?.cwd)
      } catch {
        // Session already gone: the other roots still decide.
      }
    }
    return roots.size === 0 ? null : [...roots]
  }

  /**
   * Require that `root` is allowed.
   * @param root - requested absolute root.
   * @param sessionId - optional calling session.
   * @returns the normalized root.
   */
  private requireRoot(root: unknown, sessionId?: string): string {
    if (typeof root !== 'string' || root === '') throw new RemoteError('git-review/bad-request', 'root must be a non-empty string', { field: 'root' })
    const normalized = normalizeRoot(root)
    const allowed = this.allowedRoots(sessionId)
    if (allowed === null || !allowed.some((candidate) => isInsideOrEqual(normalized, candidate))) {
      throw new RemoteError('git-review/root-not-allowed', `the root is not an allowed workspace: ${normalized}`, { root: normalized })
    }
    return normalized
  }

  /**
   * Map git failures onto stable Remote codes.
   * @param error - anything thrown by the git layer.
   */
  private rethrow(error: unknown): never {
    if (error instanceof RemoteError) throw error
    if (error instanceof GitRequestError) {
      throw new RemoteError('git-review/bad-request', error.message, { field: error.field })
    }
    if (error instanceof GitUnavailableError) {
      throw new RemoteError('git-review/git-unavailable', error.message, {})
    }
    throw new RemoteError('git-review/failed', error instanceof Error ? error.message : String(error), { reason: String(error) })
  }

  /**
   * Resolve the worktree root of an allowed workspace directory.
   *
   * Porcelain paths are always relative to the worktree root, so every later call uses
   * that root. A worktree root above the allowed workspace is refused: the panel reviews
   * the workspace, and walking up would read files the user did not open.
   *
   * @param subprocess - subprocess seam.
   * @param root - allowed workspace directory.
   * @param sessionId - optional calling session.
   * @param signal - cancellation channel.
   * @returns the normalized worktree root.
   */
  private async resolveRepoRoot(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    root: string,
    sessionId: string | undefined,
    signal: AbortSignal,
  ): Promise<string> {
    const run = await runGit(subprocess, root, repoRootArgs, signal)
    if (run.timedOut) throw new RemoteError('git-review/timeout', 'git rev-parse timed out', {})
    if (run.code !== 0) {
      if (/not a git repository/iu.test(run.stderr)) {
        throw new RemoteError('git-review/not-a-repo', `not a git repository: ${root}`, { root })
      }
      throw new RemoteError('git-review/failed', run.stderr === '' ? `git rev-parse exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
    }
    const repoRoot = normalizeRoot(run.stdout.trim())
    if (repoRoot === '') throw new RemoteError('git-review/not-a-repo', `git reported an empty worktree root for ${root}`, { root })
    const allowed = this.allowedRoots(sessionId) ?? []
    if (!allowed.some((candidate) => isInsideOrEqual(repoRoot, candidate))) {
      throw new RemoteError(
        'git-review/outside-workspace',
        `the repository root ${repoRoot} is outside this workspace; open the repository root as the workspace`,
        { root: repoRoot },
      )
    }
    return repoRoot
  }

  /**
   * Read the repository status.
   * @param request - root and optional session id.
   * @param signal - cancellation channel owned by the gateway.
   * @returns branch facts and the changed files.
   */
  @Remote
  async status(request: StatusRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      return await this.readStatus(subprocess, repoRoot, signal)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Move one path into the index.
   * @param request - worktree root and repository-relative path.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status after staging.
   */
  @Remote
  async stage(request: StageRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const path = this.requirePath(request.path)
      await this.runWrite(subprocess, repoRoot, stageArgs(path), signal)
      return await this.readStatus(subprocess, repoRoot, signal)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Move one path back out of the index.
   * @param request - worktree root and repository-relative path.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status after unstaging.
   */
  @Remote
  async unstage(request: UnstageRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const path = this.requirePath(request.path)
      await this.runWrite(subprocess, repoRoot, unstageArgs(path), signal)
      return await this.readStatus(subprocess, repoRoot, signal)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Commit the staged changes.
   * @param request - worktree root and commit message.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status plus the new commit id.
   */
  @Remote
  async commit(request: CommitRequest, signal: AbortSignal): Promise<CommitPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const message = this.requireMessage(request.message)
      await this.runWrite(subprocess, repoRoot, commitArgs(message), signal)
      const head = await runGit(subprocess, repoRoot, ['rev-parse', '--short', 'HEAD'], signal)
      const status = await this.readStatus(subprocess, repoRoot, signal)
      return { ...status, commit: head.stdout.trim() }
    } catch (error) {
      this.rethrow(error)
    }
  }

  /** Reject a non-object request before touching it. */
  private assertRequest(request: unknown): asserts request is { root?: unknown; sessionId?: string } {
    if (request === null || typeof request !== 'object') {
      throw new RemoteError('git-review/bad-request', 'request must be an object', { field: 'request' })
    }
  }

  /** The subprocess seam, or a stable failure when the host does not mount it. */
  private requireSubprocess(): Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'> {
    const subprocess = this.services.subprocess
    if (subprocess === undefined) throw new RemoteError('git-review/git-unavailable', 'the host has no subprocess service', {})
    return subprocess
  }

  /** Validate a repository-relative path. */
  private requirePath(value: unknown): string {
    try {
      return parseRelPath(value)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /** Validate a commit message. */
  private requireMessage(value: unknown): string {
    try {
      return parseCommitMessage(value)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Run one mutating git command and classify its failure.
   * @param args - command arguments.
   */
  private async runWrite(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    repoRoot: string,
    args: readonly string[],
    signal: AbortSignal,
  ): Promise<void> {
    const run = await runGit(subprocess, repoRoot, args, signal)
    if (run.timedOut) throw new RemoteError('git-review/timeout', `git ${args[0] ?? ''} timed out`, {})
    if (run.code === 0) return
    if (/nothing to commit|no changes added to commit/iu.test(run.stderr)) {
      throw new RemoteError('git-review/nothing-to-commit', run.stderr || 'nothing staged', {})
    }
    throw new RemoteError('git-review/write-failed', run.stderr === '' ? `git ${args[0] ?? ''} exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
  }

  /**
   * Run status in a resolved worktree root.
   * @param repoRoot - resolved root.
   */
  private async readStatus(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    repoRoot: string,
    signal: AbortSignal,
  ): Promise<StatusPayload> {
    const run = await runGit(subprocess, repoRoot, ['status', '--porcelain=v2', '--branch', '-z'], signal)
    if (run.timedOut) throw new RemoteError('git-review/timeout', 'git status timed out', {})
    if (run.code !== 0) {
      if (/not a git repository/iu.test(run.stderr)) {
        throw new RemoteError('git-review/not-a-repo', `not a git repository: ${repoRoot}`, { root: repoRoot })
      }
      throw new RemoteError('git-review/failed', run.stderr === '' ? `git status exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
    }
    const status = parsePorcelainV2(run.stdout)
    const showUntracked = readField(this.config.showUntracked, true, (value): value is boolean => typeof value === 'boolean')
    return {
      root: repoRoot,
      status: showUntracked ? status : { ...status, files: status.files.filter((file) => !file.untracked) },
    }
  }

  /**
   * Read one file's unified diff.
   * @param request - root, repository-relative path and whether to show the staged side.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the patch, cut at the configured size budget.
   */
  @Remote
  async diff(request: DiffRequest, signal: AbortSignal): Promise<DiffPayload> {
    signal.throwIfAborted()
    if (request === null || typeof request !== 'object') {
      throw new RemoteError('git-review/bad-request', 'request must be an object', { field: 'request' })
    }
    const root = this.requireRoot(request.root, request.sessionId)
    let path: string
    try {
      path = parseRelPath(request.path)
    } catch (error) {
      this.rethrow(error)
    }
    const subprocess = this.services.subprocess
    if (subprocess === undefined) throw new RemoteError('git-review/git-unavailable', 'the host has no subprocess service', {})
    try {
      const untracked = await this.isUntracked(subprocess, root, path, signal)
      // An untracked file has no index/HEAD entry; `--no-index` against /dev/null still
      // renders its content as an all-additions patch.
      const run = await runGit(subprocess, root, untracked ? untrackedDiffArgs(path) : diffArgs(path, request.staged === true), signal)
      if (run.timedOut) throw new RemoteError('git-review/timeout', 'git diff timed out', {})
      // `--no-index` exits 1 when the inputs differ, which is the normal case here.
      const acceptable = untracked ? run.code === 0 || run.code === 1 : run.code === 0
      if (!acceptable) {
        throw new RemoteError('git-review/failed', run.stderr === '' ? `git diff exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
      }
      const maxDiffBytes = readField(this.config.maxDiffBytes, 256 * 1024, (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
      return { ...limitPatch(run.stdout, maxDiffBytes), untracked }
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Cheap pre-check so an untracked file returns a clear answer instead of an empty diff.
   * @param path - validated repository-relative path.
   */
  private async isUntracked(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    root: string,
    path: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const run = await runGit(subprocess, root, ['ls-files', '--error-unmatch', '--', path], signal)
    // Exit 1 is git's "not tracked"; anything else (2, timeout) is not our concern here.
    return run.code === 1 && !run.timedOut
  }
}
