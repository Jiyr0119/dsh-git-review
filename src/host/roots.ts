/**
 * The repository-root trust boundary.
 *
 * Roots are compared on **real** paths, never on lexical ones: a symlink that lives
 * inside a workspace must not become a window onto the filesystem outside it, and a
 * workspace opened through a symlink (macOS `/tmp`, a linked project directory) must
 * still be recognisable. Both directions are decided by `realpath`, with a lexical
 * fallback for paths that do not exist yet.
 *
 * @module @jiyr0119/dsh-git-review/host/roots
 */
import { realpathSync } from 'node:fs'
import { isAbsolute, normalize as normalizePath, relative, sep } from 'node:path'

/** Strip trailing separators so `/a/b/` and `/a/b` compare equal. */
export function normalizeRoot(root: string): string {
  const normalized = normalizePath(root)
  return normalized.length > 1 && normalized.endsWith(sep) ? normalized.slice(0, -1) : normalized
}

/**
 * Resolve a path to its physical form.
 *
 * Follows symlinks when the path exists and falls back to the normalized lexical
 * form otherwise (a path that does not exist cannot be inspected by git anyway).
 * @param root - absolute path from the wire or from a host service.
 * @returns the normalized real path.
 */
export function realRoot(root: string): string {
  try {
    return normalizeRoot(realpathSync.native(root))
  } catch {
    return normalizeRoot(root)
  }
}

/**
 * Is `child` equal to or inside `parent`?
 * @param child - absolute real path.
 * @param parent - absolute real path.
 */
export function isInsideOrEqual(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Host services that contribute allowed roots, all optional (older compositions). */
export interface RootSources {
  /** Registered workspaces. */
  registry?: { list(): ReadonlyArray<{ path?: unknown }> }
  /** Deployed sandbox workspace root. */
  sandbox?: { workspaceRoot?: unknown }
  /** Session registry, used for the calling session's cwd. */
  sessions?: { get(id: string): { header?: { cwd?: unknown } } | undefined }
}

/**
 * Roots this call may inspect: registered workspaces ∪ deployed workspace root ∪
 * the calling session's cwd, each resolved to its real path.
 * @param sources - the host services that are mounted.
 * @param sessionId - optional calling session.
 * @returns the allowed real roots, or `null` when none is known (fail closed).
 */
export function collectAllowedRoots(sources: RootSources, sessionId?: string): readonly string[] | null {
  const roots = new Set<string>()
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value !== '') roots.add(realRoot(value))
  }
  try {
    for (const workspace of sources.registry?.list() ?? []) add(workspace.path)
  } catch {
    // A registry that is still starting must not drop the other known roots.
  }
  add(sources.sandbox?.workspaceRoot)
  if (sessionId !== undefined && sessionId !== '') {
    try {
      add(sources.sessions?.get(sessionId)?.header?.cwd)
    } catch {
      // Session already gone: the other roots still decide.
    }
  }
  return roots.size === 0 ? null : [...roots]
}
