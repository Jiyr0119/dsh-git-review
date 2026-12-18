/**
 * Values and wire types shared by both halves. Dependency-free on purpose: the client
 * half is bundled for the browser, and the bundle-purity plugin rejects platform
 * imports other than the loader externals.
 */

/** Must equal `package.json` `name` and `ID` in `tsdown.config.ts`. */
export const PACKAGE_NAME = '@jiyr0119/dsh-git-review'

/** Cordis service key and Typert Remote namespace of the Host half. */
export const GIT_NAMESPACE = 'gitReview'

/** Sidebar tab implementation id (unique across plugins) and its `kind`. */
export const TAB_ID = PACKAGE_NAME
export const TAB_KIND = 'git-review'

/** One file with a pending change. Letters follow `git status --porcelain=v2`. */
export interface GitFileChange {
  /** Path relative to the repository root. */
  readonly path: string
  /** Previous path for renames/copies. */
  readonly origPath?: string
  /** Index (staged) status letter: `M`, `A`, `D`, `R`, `C`, `U`, `.`. */
  readonly index: string
  /** Worktree status letter, same vocabulary. */
  readonly worktree: string
  /** `true` for `?` records (untracked). */
  readonly untracked: boolean
  /**
   * Single status letter when the list is a comparison against a base revision
   * (`A`, `M`, `D`, `R`, `C`, `T`, `?`). Absent for a working-tree listing, where
   * `index` + `worktree` already describe both sides.
   */
  readonly letter?: string
}

/** Parsed `git status --porcelain=v2 --branch`. */
export interface GitStatus {
  /** Current branch, `(detached)`, or null when git did not report it. */
  readonly branch: string | null
  /** Commits ahead of upstream. */
  readonly ahead: number
  /** Commits behind upstream. */
  readonly behind: number
  /** Changed files, repository-root entries excluded. */
  readonly files: readonly GitFileChange[]
  /**
   * Full commit id of HEAD (`branch.oid`), or null for a repository without commits.
   * A change here means HEAD moved outside the panel — an external commit or checkout.
   */
  readonly head?: string | null
}

/** `status` request (client → Host). */
export interface StatusRequest {
  /** Absolute repository root, validated against the Host allowlist. */
  readonly root: string
  /** Review changes since this revision instead of the working-tree listing. */
  readonly base?: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** `status` response. */
export interface StatusPayload {
  /** Resolved repository root. */
  readonly root: string
  /** Parsed status. */
  readonly status: GitStatus
  /** The comparison base this listing was computed against, when one was asked for. */
  readonly base?: string | null
  /**
   * Number of untracked paths the Host filtered out because `showUntracked` is off.
   * Without it an empty listing would claim the tree is clean.
   */
  readonly hiddenUntracked?: number
}

/** `diff` request (client → Host). */
export interface DiffRequest {
  /** Absolute repository root. */
  readonly root: string
  /** Repository-relative path from the status list. */
  readonly path: string
  /** Show the staged (index vs HEAD) diff instead of the worktree diff. */
  readonly staged?: boolean
  /** Ask for a larger patch budget than the configured one (bytes, clamped by the Host). */
  readonly limit?: number
  /** Diff against this revision instead of the worktree / index baseline. */
  readonly base?: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** `diff` response. */
export interface DiffPayload {
  /** Unified diff text (empty when there is nothing to show). */
  readonly patch: string
  /** True when the patch was cut at the configured size limit. */
  readonly truncated: boolean
  /** True for untracked files: git has no diff to show. */
  readonly untracked: boolean
  /** Byte budget actually applied to this patch. */
  readonly limit: number
}

/** `log` request (client → Host): the newest commits, used for amend context. */
export interface LogRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** How many headlines to read (clamped by the Host). */
  readonly limit?: number
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** One commit headline. */
export interface LogEntry {
  /** Abbreviated commit id (`%h`). */
  readonly hash: string
  /** First line of the commit message (`%s`). */
  readonly subject: string
}

/** `log` response. */
export interface LogPayload {
  /** Resolved worktree root. */
  readonly root: string
  /** Newest first; empty for a repository without commits. */
  readonly entries: readonly LogEntry[]
}

/** `stage` request (client → Host): move one path into the index. */
export interface StageRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Repository-relative path. */
  readonly path: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** `unstage` request (client → Host): move one path back out of the index. */
export interface UnstageRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Repository-relative path. */
  readonly path: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** `commit` request (client → Host). */
export interface CommitRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Commit message; validated on both sides. Blank is only valid with `amend`. */
  readonly message: string
  /** Replace the previous commit instead of adding one. */
  readonly amend?: boolean
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** `commit` response: the fresh status plus the new commit id. */
export interface CommitPayload extends StatusPayload {
  /** Abbreviated commit id reported by git. */
  readonly commit: string
}

/** `stageHunk` request (client → Host): move one hunk of the worktree diff into the index. */
export interface HunkRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Repository-relative path. */
  readonly path: string
  /** Zero-based hunk index in the diff the client displayed. */
  readonly index: number
  /**
   * Digest of the hunk text the client displayed. Required: the Host re-reads the diff
   * and refuses the write with `bad-request` when it is missing and with `stale-hunk`
   * when the hunk it finds no longer has this digest (a concurrent edit). Without it a
   * shifted index could apply content the reviewer never saw.
   */
  readonly digest: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** `discard` request (client → Host): throw away the worktree side of one path. */
export interface DiscardRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Repository-relative path. */
  readonly path: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** A unified diff split into its file header and its hunks, in order. */
export interface PatchSegments {
  /** Lines before the first hunk: `diff --git`, `index`, `---`, `+++`, mode lines. */
  readonly header: string
  /** One entry per hunk, each starting with its `@@` line. */
  readonly hunks: readonly string[]
}

/**
 * Split a unified diff into the file header and its hunks.
 *
 * A hunk body can never start with `@@`: context lines are prefixed with a space,
 * additions with `+` and removals with `-`, so the marker is unambiguous.
 * @param patch - unified diff text (empty or binary patches yield no hunks).
 * @returns the header (without hunks) and one string per hunk.
 */
export function splitPatch(patch: string): PatchSegments {
  const lines = patch.split('\n')
  // A combined diff (unmerged file) marks its sections with `@@@`; those cannot be
  // sliced and fed to `git apply`, so they stay in the header instead of becoming hunks.
  const isHunkStart = (line: string): boolean => line.startsWith('@@') && !line.startsWith('@@@')
  const first = lines.findIndex(isHunkStart)
  if (first === -1) return { header: patch, hunks: [] }
  const header = lines.slice(0, first).join('\n')
  const hunks: string[] = []
  let current: string[] | null = null
  for (const line of lines.slice(first)) {
    if (isHunkStart(line)) {
      if (current !== null) hunks.push(current.join('\n'))
      current = [line]
      continue
    }
    current?.push(line)
  }
  if (current !== null) hunks.push(current.join('\n'))
  return { header, hunks }
}

/**
 * One hunk of a patch, with the file header, as a standalone patch `git apply` accepts.
 * @param patch - unified diff the hunk index refers to.
 * @param index - zero-based hunk index.
 * @returns the applicable patch text.
 * @throws Error when the patch has no hunks or the index is out of range.
 */
export function hunkPatch(patch: string, index: number): string {
  const { header, hunks } = splitPatch(patch)
  if (!Number.isInteger(index) || index < 0 || index >= hunks.length) {
    throw new RangeError(`hunk ${String(index)} is out of range (${String(hunks.length)} hunks)`)
  }
  const body = hunks[index] ?? ''
  const text = header === '' ? body : `${header}\n${body}`
  return text.endsWith('\n') ? text : `${text}\n`
}

/**
 * 64-bit FNV-1a over a hunk's text, as 16 hex characters.
 *
 * This is a staleness check, not a security boundary: it lets the Host notice that the
 * patch it just re-read no longer matches the patch the reviewer clicked. Collisions are
 * irrelevant here because the allowlist and path validation are the real boundary.
 * @param text - the exact hunk text (header included) the client displayed.
 * @returns a stable 16-character hex digest.
 */
export function hunkDigest(text: string): string {
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(text)) {
    hash = ((hash ^ BigInt(byte)) * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

/** `branches` request (client → Host). */
export interface BranchesRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}

/** One repository's local branches. */
export interface BranchesPayload {
  /** Resolved worktree root. */
  readonly root: string
  /** Checked-out branch, or `null` when HEAD is detached. */
  readonly current: string | null
  /** True when HEAD is not on a branch. */
  readonly detached: boolean
  /** Local branch names, sorted by git. */
  readonly branches: readonly string[]
}

/** `switchBranch` request (client → Host). */
export interface SwitchRequest {
  /** Absolute worktree root returned by `status`. */
  readonly root: string
  /** Local branch name. */
  readonly name: string
  /** Calling session, used to add its cwd to the allowlist. */
  readonly sessionId?: string
}
