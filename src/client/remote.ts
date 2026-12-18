/**
 * Client-side access to the `gitReview` Remote namespace.
 *
 * The namespace is mounted by the plugin itself (`ctx.remote.$mount`), because the
 * platform only mounts built-in namespaces statically. Descriptors mirror the shape
 * the Typert generator would produce: strict codecs with a `create()` factory.
 */
import { GIT_NAMESPACE, PACKAGE_NAME } from '../shared'
import type { BranchesPayload, BranchesRequest, CommitPayload, CommitRequest, DiffPayload, DiffRequest, DiscardRequest, GitStatus, HunkRequest, LogEntry, LogPayload, LogRequest, StageRequest, StatusPayload, StatusRequest, SwitchRequest, UnstageRequest } from '../shared'

/** One Remote failure as it crosses the wire. */
export interface RemoteFailureLike {
  readonly code?: string
  readonly message?: string
}

/** Wire envelope of one Remote call. */
export type RemoteResultLike<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error?: RemoteFailureLike }

/** A strict codec: shape must match generated output. */
export interface StrictCodec<Value = unknown> {
  readonly mode: 'strict'
  readonly typeSymbol: string
  readonly create: () => { parse(value: unknown): Value }
  readonly description?: string
}

/** One invocation parameter. */
export interface GitParameter {
  readonly name: string
  readonly wire: string
  readonly source: 'json'
  readonly codec: StrictCodec
  readonly description?: string
}

/** One direct Remote method descriptor. */
export interface GitDescriptor {
  readonly id: string
  readonly service: string
  readonly namespace: string
  readonly method: string
  readonly invocation: { readonly kind: 'direct' }
  readonly parameters: readonly GitParameter[]
  readonly cancellation?: { readonly parameter: 'signal' }
  readonly result: StrictCodec
  readonly description?: string
}

/** Host-for-Client contribution consumed by `ctx.remote.$mount()`. */
export interface GitContribution {
  readonly package: string
  readonly descriptors: readonly GitDescriptor[]
}

/** Structural subset of `ctx.remote`. */
export interface RemoteLike {
  $mount(contribution: GitContribution): Promise<() => Promise<void>>
  readonly gitReview?: GitFace
}

/** The mounted namespace face. */
export interface GitFace {
  status(request: StatusRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  diff(request: DiffRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  stage(request: StageRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  unstage(request: UnstageRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  stageHunk(request: HunkRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  unstageHunk(request: HunkRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  discard(request: DiscardRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  commit(request: CommitRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  branches(request: BranchesRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  switchBranch(request: SwitchRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
  log(request: LogRequest, signal?: AbortSignal): Promise<RemoteResultLike<unknown>>
}

/** Branch listing, flattened for rendering. */
export type BranchesOutcome =
  | { readonly ok: true; readonly root: string; readonly current: string | null; readonly detached: boolean; readonly branches: readonly string[] }
  | { readonly ok: false; readonly code: string; readonly error: string }

/** Commit headline outcome, flattened for rendering. */
export type LogOutcome =
  | { readonly ok: true; readonly root: string; readonly entries: readonly LogEntry[] }
  | { readonly ok: false; readonly code: string; readonly error: string }

/** Status outcome, flattened for rendering. */
export type StatusOutcome =
  | { readonly ok: true; readonly root: string; readonly status: GitStatus; readonly hiddenUntracked?: number }
  | { readonly ok: false; readonly code: string; readonly error: string }

/** Write outcome: the fresh status after a stage/unstage/commit. */
export type WriteOutcome =
  | { readonly ok: true; readonly root: string; readonly status: GitStatus; readonly commit?: string }
  | { readonly ok: false; readonly code: string; readonly error: string }

/** Diff outcome, flattened for rendering. */
export type DiffOutcome =
  | { readonly ok: true; readonly patch: string; readonly truncated: boolean; readonly untracked: boolean; readonly limit: number }
  | { readonly ok: false; readonly code: string; readonly error: string }

function strictCodec<Value>(typeSymbol: string, parse: (value: unknown) => Value, description?: string): StrictCodec<Value> {
  return { mode: 'strict', typeSymbol, create: () => ({ parse }), ...description === undefined ? {} : { description } }
}

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${field} must be an object`)
  return value as Record<string, unknown>
}

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new TypeError(`${field} must be a string`)
  return value
}

function optionalString(value: unknown, field: string): string | undefined {
  return value === undefined ? undefined : asString(value, field)
}

function asBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new TypeError(`${field} must be a boolean`)
  return value
}

function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${field} must be a finite number`)
  return value
}

const STATUS_REQUEST_CODEC = strictCodec<StatusRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/status:request`,
  (value) => {
    const raw = asRecord(value, 'status.request')
    return {
      root: asString(raw.root, 'status.request.root'),
      ...(raw.base === undefined ? {} : { base: asString(raw.base, 'status.request.base') }),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'status.request.sessionId') }),
    }
  },
  'repository root, optional comparison base and the calling session.',
)

const STATUS_RESULT_CODEC = strictCodec<StatusPayload>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/status:result`,
  (value) => {
    const raw = asRecord(value, 'status.result')
    const status = asRecord(raw.status, 'status.result.status')
    const files = Array.isArray(status.files) ? status.files.map((entry) => {
      const file = asRecord(entry, 'status.result.status.files[]')
      return {
        path: asString(file.path, 'file.path'),
        ...(file.origPath === undefined ? {} : { origPath: asString(file.origPath, 'file.origPath') }),
        index: asString(file.index, 'file.index'),
        worktree: asString(file.worktree, 'file.worktree'),
        untracked: asBoolean(file.untracked, 'file.untracked'),
      }
    }) : []
    return {
      root: asString(raw.root, 'status.result.root'),
      ...(raw.hiddenUntracked === undefined ? {} : { hiddenUntracked: asNumber(raw.hiddenUntracked, 'status.result.hiddenUntracked') }),
      ...(raw.base === undefined ? {} : { base: raw.base === null ? null : asString(raw.base, 'status.result.base') }),
      status: {
        branch: status.branch === null ? null : asString(status.branch, 'status.branch'),
        ahead: typeof status.ahead === 'number' ? status.ahead : 0,
        behind: typeof status.behind === 'number' ? status.behind : 0,
        files,
        ...(status.head === undefined ? {} : { head: status.head === null ? null : asString(status.head, 'status.head') }),
      },
    }
  },
  'branch facts and one entry per changed path.',
)

const COMMIT_REQUEST_CODEC = strictCodec<CommitRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/commit:request`,
  (value) => {
    const raw = asRecord(value, 'commit.request')
    return {
      root: asString(raw.root, 'commit.request.root'),
      message: asString(raw.message, 'commit.request.message'),
      ...(raw.amend === undefined ? {} : { amend: asBoolean(raw.amend, 'commit.request.amend') }),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'commit.request.sessionId') }),
    }
  },
  'worktree root and the commit message.',
)

const COMMIT_RESULT_CODEC = strictCodec<CommitPayload>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/commit:result`,
  (value) => {
    const raw = asRecord(value, 'commit.result')
    const base = STATUS_RESULT_CODEC.create().parse(value)
    return { ...base, commit: asString(raw.commit, 'commit.result.commit') }
  },
  'the fresh status plus the new commit id.',
)

const PATH_REQUEST_CODEC = strictCodec<StageRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/path:request`,
  (value) => {
    const raw = asRecord(value, 'path.request')
    return {
      root: asString(raw.root, 'path.request.root'),
      path: asString(raw.path, 'path.request.path'),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'path.request.sessionId') }),
    }
  },
  'worktree root and the repository-relative path.',
)

const HUNK_REQUEST_CODEC = strictCodec<HunkRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/hunk:request`,
  (value) => {
    const raw = asRecord(value, 'hunk.request')
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 0) {
      throw new TypeError('hunk.request.index must be a non-negative integer')
    }
    return {
      root: asString(raw.root, 'hunk.request.root'),
      path: asString(raw.path, 'hunk.request.path'),
      index: raw.index,
      digest: asString(raw.digest, 'hunk.request.digest'),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'hunk.request.sessionId') }),
    }
  },
  'worktree root, repository-relative path, hunk index and displayed-hunk digest.',
)

const DISCARD_REQUEST_CODEC = strictCodec<DiscardRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/discard:request`,
  (value) => {
    const raw = asRecord(value, 'discard.request')
    return {
      root: asString(raw.root, 'discard.request.root'),
      path: asString(raw.path, 'discard.request.path'),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'discard.request.sessionId') }),
    }
  },
  'worktree root and the repository-relative path to discard.',
)

const DIFF_REQUEST_CODEC = strictCodec<DiffRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/diff:request`,
  (value) => {
    const raw = asRecord(value, 'diff.request')
    return {
      root: asString(raw.root, 'diff.request.root'),
      path: asString(raw.path, 'diff.request.path'),
      staged: raw.staged === undefined ? undefined : asBoolean(raw.staged, 'diff.request.staged'),
      ...(raw.base === undefined ? {} : { base: asString(raw.base, 'diff.request.base') }),
      ...(raw.limit === undefined ? {} : { limit: asNumber(raw.limit, 'diff.request.limit') }),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'diff.request.sessionId') }),
    }
  },
  'repository root, relative path and which side of the index to show.',
)

const DIFF_RESULT_CODEC = strictCodec<DiffPayload>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/diff:result`,
  (value) => {
    const raw = asRecord(value, 'diff.result')
    return {
      patch: asString(raw.patch, 'diff.result.patch'),
      truncated: asBoolean(raw.truncated, 'diff.result.truncated'),
      untracked: asBoolean(raw.untracked, 'diff.result.untracked'),
      limit: asNumber(raw.limit, 'diff.result.limit'),
    }
  },
  'unified diff text, the truncation flag, the untracked flag and the byte budget.',
)

const BRANCHES_REQUEST_CODEC = strictCodec<BranchesRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/branches:request`,
  (value) => {
    const raw = asRecord(value, 'branches.request')
    return {
      root: asString(raw.root, 'branches.request.root'),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'branches.request.sessionId') }),
    }
  },
  'worktree root and the calling session.',
)

const BRANCHES_RESULT_CODEC = strictCodec<BranchesPayload>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/branches:result`,
  (value) => {
    const raw = asRecord(value, 'branches.result')
    const branches = Array.isArray(raw.branches)
      ? raw.branches.map((entry) => asString(entry, 'branches.result.branches[]'))
      : []
    return {
      root: asString(raw.root, 'branches.result.root'),
      current: raw.current === null ? null : asString(raw.current, 'branches.result.current'),
      detached: asBoolean(raw.detached, 'branches.result.detached'),
      branches,
    }
  },
  'current branch, head state and every local branch name.',
)

const SWITCH_REQUEST_CODEC = strictCodec<SwitchRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/switch:request`,
  (value) => {
    const raw = asRecord(value, 'switch.request')
    return {
      root: asString(raw.root, 'switch.request.root'),
      name: asString(raw.name, 'switch.request.name'),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'switch.request.sessionId') }),
    }
  },
  'worktree root and the local branch to check out.',
)

const LOG_REQUEST_CODEC = strictCodec<LogRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/log:request`,
  (value) => {
    const raw = asRecord(value, 'log.request')
    if (raw.limit !== undefined && (typeof raw.limit !== 'number' || !Number.isFinite(raw.limit))) {
      throw new TypeError('log.request.limit must be a finite number')
    }
    return {
      root: asString(raw.root, 'log.request.root'),
      ...(raw.limit === undefined ? {} : { limit: raw.limit }),
      ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'log.request.sessionId') }),
    }
  },
  'worktree root and how many commit headlines to read.',
)

const LOG_RESULT_CODEC = strictCodec<LogPayload>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/log:result`,
  (value) => {
    const raw = asRecord(value, 'log.result')
    const entries = Array.isArray(raw.entries)
      ? raw.entries.map((entry) => {
        const record = asRecord(entry, 'log.result.entries[]')
        return {
          hash: asString(record.hash, 'log.result.entries[].hash'),
          subject: asString(record.subject, 'log.result.entries[].subject'),
        }
      })
      : []
    return { root: asString(raw.root, 'log.result.root'), entries }
  },
  'the newest commit headlines, newest first.',
)

/** The contribution mounted once per client context. */
export const GIT_CONTRIBUTION: GitContribution = {
  package: PACKAGE_NAME,
  descriptors: [
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/status`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'status',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: STATUS_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Read git status for an allowed workspace root.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/log`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'log',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: LOG_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: LOG_RESULT_CODEC,
      description: 'Read the newest commit headlines for amend context and the history list.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/diff`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'diff',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: DIFF_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: DIFF_RESULT_CODEC,
      description: 'Read one file unified diff (worktree or index side).',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/stage`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'stage',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: PATH_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Stage one path and return the fresh status.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/unstage`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'unstage',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: PATH_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Unstage one path and return the fresh status.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/stageHunk`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'stageHunk',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: HUNK_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Apply one hunk of the worktree diff to the index.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/unstageHunk`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'unstageHunk',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: HUNK_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Reverse one hunk of the staged diff out of the index.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/discard`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'discard',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: DISCARD_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Discard the worktree side of one path (delete if untracked).',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/branches`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'branches',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: BRANCHES_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: BRANCHES_RESULT_CODEC,
      description: 'List the local branches and the checked-out one.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/switchBranch`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'switchBranch',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: SWITCH_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT_CODEC,
      description: 'Check out one local branch and return the fresh status.',
    },
    {
      id: `${PACKAGE_NAME}#${GIT_NAMESPACE}/commit`,
      service: GIT_NAMESPACE,
      namespace: GIT_NAMESPACE,
      method: 'commit',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: COMMIT_REQUEST_CODEC }],
      cancellation: { parameter: 'signal' },
      result: COMMIT_RESULT_CODEC,
      description: 'Commit the staged changes and return the fresh status and commit id.',
    },
  ],
}

let face: GitFace | null = null

/** Install or clear the mounted namespace face. */
export function setGitFace(value: GitFace | null): void {
  face = value
}

function failureOf(error: RemoteFailureLike | undefined, fallback: string): { ok: false; code: string; error: string } {
  return { ok: false, code: error?.code ?? fallback, error: error?.message ?? fallback }
}

/**
 * Read the repository status.
 * @param root - absolute repository root.
 * @param sessionId - optional calling session.
 * @returns the parsed status or a flattened failure.
 */
export async function loadStatus(root: string, sessionId?: string, base?: string): Promise<StatusOutcome> {
  const current = face
  if (current === null) return { ok: false, code: 'no-remote', error: 'the gitReview Remote is not mounted' }
  try {
    const result = await current.status({
      root,
      ...(base === undefined ? {} : { base }),
      ...(sessionId === undefined ? {} : { sessionId }),
    })
    if (!result.ok) return failureOf(result.error, 'status-failed')
    const value = STATUS_RESULT_CODEC.create().parse(result.value)
    return { ok: true, root: value.root, status: value.status, ...(value.hiddenUntracked === undefined ? {} : { hiddenUntracked: value.hiddenUntracked }) }
  } catch (error) {
    return { ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) }
  }
}

/**
 * Read the newest commit headlines.
 * @param root - worktree root reported by `status`.
 * @param limit - how many headlines to ask for (clamped by the Host).
 * @param sessionId - optional calling session.
 */
export async function loadLog(root: string, limit?: number, sessionId?: string): Promise<LogOutcome> {
  const current = face
  if (current === null) return { ok: false, code: 'no-remote', error: 'the gitReview Remote is not mounted' }
  try {
    const result = await current.log({
      root,
      ...(limit === undefined ? {} : { limit }),
      ...(sessionId === undefined ? {} : { sessionId }),
    })
    if (!result.ok) return failureOf(result.error, 'log-failed')
    const value = LOG_RESULT_CODEC.create().parse(result.value)
    return { ok: true, root: value.root, entries: value.entries }
  } catch (error) {
    return { ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) }
  }
}

/**
 * Read one file diff.
 * @param request - root, path and staged flag.
 * @returns the patch or a flattened failure.
 */
export async function loadDiff(request: DiffRequest): Promise<DiffOutcome> {
  const current = face
  if (current === null) return { ok: false, code: 'no-remote', error: 'the gitReview Remote is not mounted' }
  try {
    const result = await current.diff(request)
    if (!result.ok) return failureOf(result.error, 'diff-failed')
    const value = DIFF_RESULT_CODEC.create().parse(result.value)
    return { ok: true, patch: value.patch, truncated: value.truncated, untracked: value.untracked, limit: value.limit }
  } catch (error) {
    return { ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) }
  }
}

/** Shared result handling for the three write methods. */
async function writeOutcome(
  call: (face: GitFace) => Promise<RemoteResultLike<unknown>>,
  parse: (value: unknown) => { root: string; status: GitStatus; commit?: string },
  fallback: string,
): Promise<WriteOutcome> {
  const current = face
  if (current === null) return { ok: false, code: 'no-remote', error: 'the gitReview Remote is not mounted' }
  try {
    const result = await call(current)
    if (!result.ok) return failureOf(result.error, fallback)
    const value = parse(result.value)
    return { ok: true, root: value.root, status: value.status, ...(value.commit === undefined ? {} : { commit: value.commit }) }
  } catch (error) {
    return { ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) }
  }
}

/**
 * Stage one path.
 * @param root - worktree root reported by `status`.
 * @param path - repository-relative path.
 * @param sessionId - optional calling session.
 */
export function stagePath(root: string, path: string, sessionId?: string): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.stage({ root, path, ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => STATUS_RESULT_CODEC.create().parse(value),
    'stage-failed',
  )
}

/**
 * Unstage one path.
 * @param root - worktree root reported by `status`.
 * @param path - repository-relative path.
 * @param sessionId - optional calling session.
 */
export function unstagePath(root: string, path: string, sessionId?: string): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.unstage({ root, path, ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => STATUS_RESULT_CODEC.create().parse(value),
    'unstage-failed',
  )
}

/**
 * Stage one hunk; the digest of the displayed hunk is required by the Host.
 * @param digest - digest of the hunk text the client displayed.
 */
export function stageHunkPath(root: string, path: string, index: number, digest: string, sessionId?: string): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.stageHunk({ root, path, index, digest, ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => STATUS_RESULT_CODEC.create().parse(value),
    'stage-hunk-failed',
  )
}

/**
 * Take one hunk back out of the index; the digest of the displayed hunk is required.
 * @param digest - digest of the hunk text the client displayed.
 */
export function unstageHunkPath(root: string, path: string, index: number, digest: string, sessionId?: string): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.unstageHunk({ root, path, index, digest, ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => STATUS_RESULT_CODEC.create().parse(value),
    'unstage-hunk-failed',
  )
}

/** Discard the worktree side of one path. */
export function discardPath(root: string, path: string, sessionId?: string): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.discard({ root, path, ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => STATUS_RESULT_CODEC.create().parse(value),
    'discard-failed',
  )
}

/**
 * List the repository's local branches.
 * @param root - worktree root reported by `status`.
 * @param sessionId - optional calling session.
 */
export async function loadBranches(root: string, sessionId?: string): Promise<BranchesOutcome> {
  const current = face
  if (current === null) return { ok: false, code: 'no-remote', error: 'the gitReview Remote is not mounted' }
  try {
    const result = await current.branches({ root, ...(sessionId === undefined ? {} : { sessionId }) })
    if (!result.ok) return failureOf(result.error, 'branches-failed')
    const value = BRANCHES_RESULT_CODEC.create().parse(result.value)
    return { ok: true, root: value.root, current: value.current, detached: value.detached, branches: value.branches }
  } catch (error) {
    return { ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) }
  }
}

/**
 * Check out one local branch.
 * @param root - worktree root reported by `status`.
 * @param name - branch name; the Host validates it again.
 * @param sessionId - optional calling session.
 */
export function switchBranchTo(root: string, name: string, sessionId?: string): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.switchBranch({ root, name, ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => STATUS_RESULT_CODEC.create().parse(value),
    'switch-failed',
  )
}

/**
 * Commit the staged changes.
 * @param root - worktree root reported by `status`.
 * @param message - commit message; the Host validates it again.
 * @param sessionId - optional calling session.
 */
export function commitChanges(root: string, message: string, sessionId?: string, amend?: boolean): Promise<WriteOutcome> {
  return writeOutcome(
    (current) => current.commit({ root, message, ...(amend === true ? { amend } : {}), ...(sessionId === undefined ? {} : { sessionId }) }),
    (value) => COMMIT_RESULT_CODEC.create().parse(value),
    'commit-failed',
  )
}
