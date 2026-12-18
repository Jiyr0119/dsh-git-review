/**
 * The `gitReview` Typert Remote service: Git facts and the three safe writes.
 *
 * The gateway discovers these endpoints through source-mode reflection, so the method
 * signatures stay `(request, signal)` with simple parameter names, and every method
 * validates its own input (the gateway only proves JSON safety).
 *
 * Repository roots are allowlisted on **real** paths: the host's registered
 * workspaces, the deployed workspace root, or the calling session's cwd. Symlinks are
 * resolved before the comparison, so a link inside a workspace cannot be used to read
 * or write a repository outside it. Anything else is refused before git runs, so a
 * client cannot ask the host to inspect an arbitrary directory.
 *
 * Every endpoint — reads and writes alike — re-resolves the worktree root with
 * `git rev-parse --show-toplevel` and re-checks it against the allowlist; the root a
 * client sends is a hint, never a permission.
 *
 * @module @jiyr0119/dsh-git-review/host/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { lstatSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { GIT_NAMESPACE, hunkDigest } from '../shared'
import type { BranchesPayload, BranchesRequest, CommitPayload, CommitRequest, DiffPayload, DiffRequest, DiscardRequest, GitFileChange, HunkRequest, LogPayload, LogRequest, StageRequest, StatusPayload, StatusRequest, SwitchRequest, UnstageRequest } from '../shared'
import type { GitReviewConfig } from '../index'
import { amendArgs, applyArgs, baseDiffArgs, branchListArgs, cleanArgs, commitArgs, currentBranchArgs, diffArgs, GitRequestError, GitUnavailableError, hunkPatch, limitPatch, logArgs, nameStatusArgs, parseCommitMessage, parseDiffLimit, parseLog, parseLogLimit, parseNameStatus, parsePorcelainV2, parseRelPath, parseRevision, repoRootArgs, restoreArgs, runGit, stageArgs, statusArgs, switchArgs, unstageArgs, untrackedDiffArgs } from './git'
import { collectAllowedRoots, isInsideOrEqual, normalizeRoot, realRoot, type RootSources } from './roots'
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
    /** The hunk the client displayed is no longer the hunk at that index. */
    'git-review/stale-hunk': { readonly index?: number }
    /** A worktree path resolves outside the repository through a symlink. */
    'git-review/path-not-allowed': { readonly field?: string }
  }
}

/** Host services this plugin uses when present. */
interface GitHostServices extends RootSources {
  subprocess?: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>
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
   * the calling session's cwd, each resolved to its real path so symlinks cannot
   * widen the boundary.
   * @param sessionId - optional calling session.
   * @returns the allowed real roots, or `null` when none is known (fail closed).
   */
  private allowedRoots(sessionId?: string): readonly string[] | null {
    return collectAllowedRoots(this.services, sessionId)
  }

  /**
   * Require that `root` is allowed.
   *
   * The wire value is resolved through `realpath` before it is compared, so
   * `workspace/link -> /outside/repo` is refused and a workspace that is itself
   * opened through a symlink is accepted.
   *
   * @param root - requested absolute root.
   * @param sessionId - optional calling session.
   * @returns the normalized **real** root.
   */
  private requireRoot(root: unknown, sessionId?: string): string {
    if (typeof root !== 'string' || root === '') throw new RemoteError('git-review/bad-request', 'root must be a non-empty string', { field: 'root' })
    const real = realRoot(root)
    const allowed = this.allowedRoots(sessionId)
    if (allowed === null || !allowed.some((candidate) => isInsideOrEqual(real, candidate))) {
      throw new RemoteError('git-review/root-not-allowed', `the root is not an allowed workspace: ${real}`, { root: real })
    }
    return real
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
    const repoRoot = realRoot(run.stdout.trim())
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
   * Refuse a worktree path that leaves the repository through a symlink.
   *
   * `parseRelPath` only proves the wire value is lexically relative. A repository can
   * contain `linkdir -> /etc`; `git diff --no-index /dev/null linkdir/passwd` would then
   * read `/etc/passwd` and return it as a patch. Walk to the nearest existing ancestor,
   * resolve it physically and require the result to stay inside the real worktree root.
   * A path whose ancestors do not exist yet is left to git (there is nothing to read),
   * and the check is skipped only when the root itself cannot be resolved (the unit
   * tests drive the service with a synthetic root that is not on disk).
   *
   * @param repoRoot - worktree root reported by git (already allowlisted).
   * @param path - validated repository-relative path from the wire.
   * @throws RemoteError `path-not-allowed` when a symlink escapes the repository.
   */
  private requirePathInsideRepo(repoRoot: string, path: string): void {
    let realRepo: string
    try {
      realRepo = normalizeRoot(realpathSync.native(repoRoot))
    } catch {
      return
    }
    let probe = join(realRepo, ...path.split('/'))
    for (;;) {
      let real: string
      try {
        real = normalizeRoot(realpathSync.native(probe))
      } catch {
        const parent = dirname(probe)
        if (parent === probe) return
        probe = parent
        continue
      }
      if (!isInsideOrEqual(real, realRepo)) {
        throw new RemoteError(
          'git-review/path-not-allowed',
          'the path resolves outside the repository through a symlink',
          { field: 'path' },
        )
      }
      return
    }
  }

  /**
   * Refuse a mutating path that exists but is not a regular file.
   *
   * `discard` of an untracked path runs `git clean -f -- <path>`, which deletes a
   * directory recursively; `stage` of a directory adds everything below it; and a
   * symlink is a link entry, not the file the reviewer saw in the diff. The check runs
   * on the real worktree before any mutating git command: a path that no longer exists
   * is left to git (staging or discarding a tracked deletion is legitimate), while an
   * existing directory, symlink, socket, FIFO or device is refused locally. A path that
   * leaves the repository through a symlink is refused by {@link requirePathInsideRepo}.
   *
   * @param repoRoot - resolved worktree root.
   * @param path - validated repository-relative path.
   * @throws RemoteError `bad-request` when the target exists and is not a regular file.
   * @throws RemoteError `path-not-allowed` when a symlink component escapes the worktree.
   */
  private requireMutableTarget(repoRoot: string, path: string): void {
    this.requirePathInsideRepo(repoRoot, path)
    let realRepo: string
    try {
      realRepo = normalizeRoot(realpathSync.native(repoRoot))
    } catch {
      // Synthetic root that is not on disk (unit tests drive the service this way):
      // there is nothing to stat, and git itself will reject a missing worktree.
      return
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(join(realRepo, ...path.split('/')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw new RemoteError('git-review/bad-request', 'path cannot be inspected as a regular file', { field: 'path' })
    }
    if (!stat.isFile()) {
      throw new RemoteError('git-review/bad-request', 'path must be a regular file', { field: 'path' })
    }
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
      const base = request.base === undefined ? undefined : this.requireRevision(request.base, 'base')
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      return await this.readStatus(subprocess, repoRoot, signal, base)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Read the newest commit headlines.
   *
   * Read-only and bounded: the client asks for a count, the Host clamps it. An unborn
   * HEAD (a repository with no commits yet) is reported as an empty list rather than a
   * failure, because "nothing to amend" is a normal state for a fresh workspace.
   *
   * @param request - worktree root and optional count.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the root and the newest headlines.
   */
  @Remote
  async log(request: LogRequest, signal: AbortSignal): Promise<LogPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const limit = this.requireLogLimit(request.limit)
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      return await this.readLog(subprocess, repoRoot, limit, signal)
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
      this.requireMutableTarget(repoRoot, path)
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
      this.requireMutableTarget(repoRoot, path)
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
      const amend = request.amend === true
      let args: readonly string[]
      if (amend) {
        // `--amend` with a blank message keeps the existing one (`--no-edit`).
        const raw = typeof request.message === 'string' ? request.message.trim() : ''
        args = amendArgs(raw === '' ? undefined : this.requireMessage(request.message))
      } else {
        args = commitArgs(this.requireMessage(request.message))
      }
      await this.runWrite(subprocess, repoRoot, args, signal)
      const head = await runGit(subprocess, repoRoot, ['rev-parse', '--short', 'HEAD'], signal)
      const status = await this.readStatus(subprocess, repoRoot, signal)
      return { ...status, commit: head.stdout.trim() }
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Move one hunk of the worktree diff into the index.
   * @param request - worktree root, repository-relative path and hunk index.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status after applying the hunk.
   */
  @Remote
  async stageHunk(request: HunkRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    // Pure wire validation happens before any git process: a malformed request must not
    // cost a spawn, and the fake-seam tests assert exactly that.
    const index = this.requireHunkIndex(request.index)
    const digest = this.requireDigest(request.digest)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const path = this.requirePath(request.path)
      this.requireMutableTarget(repoRoot, path)
      if (await this.isUntracked(subprocess, repoRoot, path, signal)) {
        throw new RemoteError('git-review/bad-request', 'an untracked file has no hunks; stage the whole file', { field: 'path' })
      }
      const patch = await this.readDiff(subprocess, repoRoot, path, false, signal)
      await this.applyPatch(subprocess, repoRoot, this.checkedHunk(patch, index, digest), false, signal)
      return await this.readStatus(subprocess, repoRoot, signal)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Take one hunk of the staged diff back out of the index.
   * @param request - worktree root, repository-relative path and hunk index.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status after reversing the hunk.
   */
  @Remote
  async unstageHunk(request: HunkRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const index = this.requireHunkIndex(request.index)
    const digest = this.requireDigest(request.digest)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const path = this.requirePath(request.path)
      this.requireMutableTarget(repoRoot, path)
      const patch = await this.readDiff(subprocess, repoRoot, path, true, signal)
      await this.applyPatch(subprocess, repoRoot, this.checkedHunk(patch, index, digest), true, signal)
      return await this.readStatus(subprocess, repoRoot, signal)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Throw away the worktree side of one path: untracked files are deleted, tracked
   * files are restored from the index. The index is never touched.
   * @param request - worktree root and repository-relative path.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status after discarding.
   */
  @Remote
  async discard(request: DiscardRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const path = this.requirePath(request.path)
      this.requireMutableTarget(repoRoot, path)
      const untracked = await this.isUntracked(subprocess, repoRoot, path, signal)
      await this.runWrite(subprocess, repoRoot, untracked ? cleanArgs(path) : restoreArgs(path), signal)
      return await this.readStatus(subprocess, repoRoot, signal)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * List the repository's local branches.
   * @param request - worktree root.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the current branch and every local branch name.
   */
  @Remote
  async branches(request: BranchesRequest, signal: AbortSignal): Promise<BranchesPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const list = await runGit(subprocess, repoRoot, branchListArgs, signal)
      if (list.timedOut) throw new RemoteError('git-review/timeout', 'git for-each-ref timed out', {})
      if (list.code !== 0) throw new RemoteError('git-review/failed', list.stderr === '' ? `git for-each-ref exited ${String(list.code)}` : list.stderr, { reason: list.stderr })
      const currentRun = await runGit(subprocess, repoRoot, currentBranchArgs, signal)
      if (currentRun.timedOut) throw new RemoteError('git-review/timeout', 'git branch --show-current timed out', {})
      if (currentRun.code !== 0) throw new RemoteError('git-review/failed', currentRun.stderr === '' ? `git branch exited ${String(currentRun.code)}` : currentRun.stderr, { reason: currentRun.stderr })
      const current = currentRun.stdout.trim()
      const branches = list.stdout.split('\n').map((line) => line.trim()).filter((line) => line !== '')
      return { root: repoRoot, current: current === '' ? null : current, detached: current === '', branches }
    } catch (error) {
      this.rethrow(error)
    }
  }

  /**
   * Check out one local branch and return the fresh status.
   *
   * `git switch` carries uncommitted changes when it can and refuses when it would
   * overwrite them; its message is surfaced as-is rather than pre-empted.
   * @param request - worktree root and branch name.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the fresh status on the new branch.
   */
  @Remote
  async switchBranch(request: SwitchRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    this.assertRequest(request)
    const root = this.requireRoot(request.root, request.sessionId)
    const subprocess = this.requireSubprocess()
    try {
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      const name = this.requireRevision(request.name, 'name')
      const run = await runGit(subprocess, repoRoot, switchArgs(name), signal)
      if (run.timedOut) throw new RemoteError('git-review/timeout', 'git switch timed out', {})
      if (run.code !== 0) {
        if (/invalid reference|not a valid|unknown branch|no such branch/iu.test(run.stderr)) {
          throw new RemoteError('git-review/bad-request', `no such branch: ${name}`, { field: 'name' })
        }
        throw new RemoteError('git-review/write-failed', run.stderr === '' ? `git switch exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
      }
      return await this.readStatus(subprocess, repoRoot, signal)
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

  /** Validate a hunk index from the wire. */
  private requireHunkIndex(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new RemoteError('git-review/bad-request', 'index must be a non-negative integer', { field: 'index' })
    }
    return value
  }

  /**
   * Read one side of a file's unified diff.
   * @param staged - the index side instead of the worktree side.
   */
  private async readDiff(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    repoRoot: string,
    path: string,
    staged: boolean,
    signal: AbortSignal,
  ): Promise<string> {
    const run = await runGit(subprocess, repoRoot, diffArgs(path, staged), signal)
    if (run.timedOut) throw new RemoteError('git-review/timeout', 'git diff timed out', {})
    if (run.code !== 0) throw new RemoteError('git-review/failed', run.stderr === '' ? `git diff exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
    return run.stdout
  }

  /**
   * Apply one patch fragment to the index through stdin.
   * @param reverse - take the hunk out of the index instead of adding it.
   */
  private async applyPatch(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    repoRoot: string,
    patch: string,
    reverse: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const run = await runGit(subprocess, repoRoot, applyArgs(reverse), signal, patch)
    if (run.timedOut) throw new RemoteError('git-review/timeout', 'git apply timed out', {})
    if (run.code !== 0) {
      throw new RemoteError('git-review/write-failed', run.stderr === '' ? `git apply exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
    }
  }

  /**
   * Validate a client-requested hunk digest.
   *
   * The digest is required: with only an index, a concurrent edit that inserts or removes
   * a hunk above the displayed ones would silently make `git apply` stage content the
   * reviewer never saw. Missing or malformed digests are refused before any git process.
   * @param value - untrusted wire value.
   * @returns the digest.
   */
  private requireDigest(value: unknown): string {
    if (value === undefined) {
      throw new RemoteError('git-review/bad-request', 'digest is required: send the digest of the displayed hunk', { field: 'digest' })
    }
    if (typeof value !== 'string' || !/^[0-9a-f]{16}$/u.test(value)) {
      throw new RemoteError('git-review/bad-request', 'digest must be 16 lowercase hex characters', { field: 'digest' })
    }
    return value
  }

  /**
   * Slice one hunk and prove it is still the hunk the client displayed.
   *
   * The index alone is not an identity: a concurrent edit can insert a hunk above the
   * displayed ones, which shifts every later index. Without this check `git apply`
   * happily stages content the reviewer never saw.
   * @param patch - the freshly read diff.
   * @param index - hunk index the client sent.
   * @param digest - digest of the hunk text the client displayed (required).
   * @returns the applicable patch text.
   */
  private checkedHunk(patch: string, index: number, digest: string): string {
    let text: string
    try {
      text = hunkPatch(patch, index)
    } catch {
      // The digest proves the client displayed a hunk at this index; if it is gone now,
      // the diff changed between display and click.
      throw new RemoteError('git-review/stale-hunk', 'the hunk no longer exists; reload the diff', { index })
    }
    if (hunkDigest(text) !== digest) {
      throw new RemoteError('git-review/stale-hunk', 'the displayed hunk changed before the write; reload the diff', { index })
    }
    return text
  }

  /** Validate a client-requested commit count. */
  private requireLogLimit(value: unknown): number {
    try {
      return parseLogLimit(value)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /** Validate a client-requested patch budget. */
  private requireDiffLimit(value: unknown): number | undefined {
    try {
      return parseDiffLimit(value)
    } catch (error) {
      this.rethrow(error)
    }
  }

  /** Validate a revision expression (comparison base or branch name). */
  private requireRevision(value: unknown, field: string): string {
    try {
      return parseRevision(value, field)
    } catch (error) {
      this.rethrow(error)
    }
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
   * Run `git log` in a resolved worktree root.
   * @param limit - clamped headline count.
   */
  private async readLog(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    repoRoot: string,
    limit: number,
    signal: AbortSignal,
  ): Promise<LogPayload> {
    const run = await runGit(subprocess, repoRoot, logArgs(limit), signal)
    if (run.timedOut) throw new RemoteError('git-review/timeout', 'git log timed out', {})
    if (run.code !== 0) {
      // `git init` then edit: HEAD has no commit, so `git log` exits 128. That is an
      // empty history, not an error the reviewer can fix.
      if (/does not have any commits yet|bad default revision|unknown revision|ambiguous argument 'HEAD'/iu.test(run.stderr)) {
        return { root: repoRoot, entries: [] }
      }
      throw new RemoteError('git-review/failed', run.stderr === '' ? `git log exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
    }
    return { root: repoRoot, entries: parseLog(run.stdout) }
  }

  /**
   * Run status in a resolved worktree root.
   * @param repoRoot - resolved root.
   */
  private async readStatus(
    subprocess: Pick<SubprocessRuntime, 'spawn' | 'resolveExecutable'>,
    repoRoot: string,
    signal: AbortSignal,
    base?: string,
  ): Promise<StatusPayload> {
    const run = await runGit(subprocess, repoRoot, statusArgs, signal)
    if (run.timedOut) throw new RemoteError('git-review/timeout', 'git status timed out', {})
    if (run.code !== 0) {
      if (/not a git repository/iu.test(run.stderr)) {
        throw new RemoteError('git-review/not-a-repo', `not a git repository: ${repoRoot}`, { root: repoRoot })
      }
      throw new RemoteError('git-review/failed', run.stderr === '' ? `git status exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
    }
    const status = parsePorcelainV2(run.stdout)
    const showUntracked = readField(this.config.showUntracked, true, (value): value is boolean => typeof value === 'boolean')
    const hiddenUntracked = showUntracked ? 0 : status.files.filter((file) => file.untracked).length
    const hidden = hiddenUntracked > 0 ? { hiddenUntracked } : {}
    if (base === undefined) {
      return {
        root: repoRoot,
        ...hidden,
        status: showUntracked ? status : { ...status, files: status.files.filter((file) => !file.untracked) },
      }
    }

    const changed = await runGit(subprocess, repoRoot, nameStatusArgs(base), signal)
    if (changed.timedOut) throw new RemoteError('git-review/timeout', 'git diff --name-status timed out', {})
    if (changed.code !== 0) {
      throw new RemoteError('git-review/failed', changed.stderr === '' ? `git diff exited ${String(changed.code)}` : changed.stderr, { reason: changed.stderr })
    }
    const entries = parseNameStatus(changed.stdout)
    const files: GitFileChange[] = entries.map((entry) => ({
      path: entry.path,
      ...(entry.origPath === undefined ? {} : { origPath: entry.origPath }),
      index: entry.letter,
      worktree: '.',
      untracked: false,
      letter: entry.letter,
    }))
    const seen = new Set(files.map((file) => file.path))
    if (showUntracked) {
      for (const file of status.files) {
        if (file.untracked && !seen.has(file.path)) files.push(file)
      }
    }
    return { root: repoRoot, base, ...hidden, status: { branch: status.branch, ahead: status.ahead, behind: status.behind, files } }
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
      const base = request.base === undefined ? undefined : this.requireRevision(request.base, 'base')
      const requestedLimit = this.requireDiffLimit(request.limit)
      // The root is a hint from the client: re-resolve it before any git call, exactly
      // like the write endpoints do, so a symlink cannot widen the allowlist.
      const repoRoot = await this.resolveRepoRoot(subprocess, root, request.sessionId, signal)
      // The allowlist covers the repository root, not symlinks inside the worktree: an
      // untracked path under `linkdir -> /outside` would otherwise be read by `--no-index`.
      this.requirePathInsideRepo(repoRoot, path)
      const untracked = await this.isUntracked(subprocess, repoRoot, path, signal)
      // An untracked file has no index/HEAD/base entry; `--no-index` against /dev/null
      // still renders its content as an all-additions patch.
      const args = untracked
        ? untrackedDiffArgs(path)
        : base === undefined
          ? diffArgs(path, request.staged === true)
          : baseDiffArgs(base, path, request.staged === true)
      const run = await runGit(subprocess, repoRoot, args, signal)
      if (run.timedOut) throw new RemoteError('git-review/timeout', 'git diff timed out', {})
      // `--no-index` exits 1 when the inputs differ, which is the normal case here.
      const acceptable = untracked ? run.code === 0 || run.code === 1 : run.code === 0
      if (!acceptable) {
        throw new RemoteError('git-review/failed', run.stderr === '' ? `git diff exited ${String(run.code)}` : run.stderr, { reason: run.stderr })
      }
      const maxDiffBytes = requestedLimit
        ?? readField(this.config.maxDiffBytes, 256 * 1024, (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
      return { ...limitPatch(run.stdout, maxDiffBytes), untracked, limit: maxDiffBytes }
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
