/**
 * Client-side access to the `gitReview` Remote namespace.
 *
 * The namespace is mounted by the plugin itself (`ctx.remote.$mount`), because the
 * platform only mounts built-in namespaces statically. Descriptors mirror the shape
 * the Typert generator would produce: strict codecs with a `create()` factory.
 */
import { GIT_NAMESPACE, PACKAGE_NAME } from '../shared'
import type { DiffPayload, DiffRequest, GitStatus, StatusPayload, StatusRequest } from '../shared'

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
}

/** Status outcome, flattened for rendering. */
export type StatusOutcome =
  | { readonly ok: true; readonly root: string; readonly status: GitStatus }
  | { readonly ok: false; readonly code: string; readonly error: string }

/** Diff outcome, flattened for rendering. */
export type DiffOutcome =
  | { readonly ok: true; readonly patch: string; readonly truncated: boolean; readonly untracked: boolean }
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

const STATUS_REQUEST_CODEC = strictCodec<StatusRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/status:request`,
  (value) => {
    const raw = asRecord(value, 'status.request')
    return { root: asString(raw.root, 'status.request.root'), ...(raw.sessionId === undefined ? {} : { sessionId: optionalString(raw.sessionId, 'status.request.sessionId') }) }
  },
  'repository root and the calling session.',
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
      status: {
        branch: status.branch === null ? null : asString(status.branch, 'status.branch'),
        ahead: typeof status.ahead === 'number' ? status.ahead : 0,
        behind: typeof status.behind === 'number' ? status.behind : 0,
        files,
      },
    }
  },
  'branch facts and one entry per changed path.',
)

const DIFF_REQUEST_CODEC = strictCodec<DiffRequest>(
  `${PACKAGE_NAME}#${GIT_NAMESPACE}/diff:request`,
  (value) => {
    const raw = asRecord(value, 'diff.request')
    return {
      root: asString(raw.root, 'diff.request.root'),
      path: asString(raw.path, 'diff.request.path'),
      staged: raw.staged === undefined ? undefined : asBoolean(raw.staged, 'diff.request.staged'),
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
    }
  },
  'unified diff text, the truncation flag and the untracked flag.',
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
export async function loadStatus(root: string, sessionId?: string): Promise<StatusOutcome> {
  const current = face
  if (current === null) return { ok: false, code: 'no-remote', error: 'the gitReview Remote is not mounted' }
  try {
    const result = await current.status({ root, ...(sessionId === undefined ? {} : { sessionId }) })
    if (!result.ok) return failureOf(result.error, 'status-failed')
    const value = STATUS_RESULT_CODEC.create().parse(result.value)
    return { ok: true, root: value.root, status: value.status }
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
    return { ok: true, patch: value.patch, truncated: value.truncated, untracked: value.untracked }
  } catch (error) {
    return { ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) }
  }
}
