/**
 * Pure rendering helpers for a unified diff.
 *
 * The panel used to colour raw patch lines; a reviewer could not see line numbers, and
 * the file header (`diff --git`, `index`, `---`, `+++`) was repeated above a path that
 * already said the same thing. These helpers turn the patch into rows that carry the
 * old/new line number, keep the original line text intact for the DOM, and count the
 * +/− totals. They are pure so the numbering and truncation rules are unit tested
 * without React.
 */
import { splitPatch } from '../shared'
import type { GitFileChange } from '../shared'

/** One line of a rendered patch. */
export interface DiffTextRow {
  /** Which side the line belongs to (or a `\ No newline` marker line). */
  readonly kind: 'add' | 'del' | 'context' | 'marker'
  /** The `+`, `-` or ` ` prefix; empty for a marker line. */
  readonly sign: string
  /** The line without its sign. `sign + content` is the original patch line. */
  readonly content: string
  /** Old-file line number, or null when the line only exists on the new side. */
  readonly oldNumber: number | null
  /** New-file line number, or null when the line only exists on the old side. */
  readonly newNumber: number | null
}

/** A hunk's `@@ … @@` header. */
export interface DiffHunkRow {
  readonly kind: 'hunk'
  /** The header line as git printed it. */
  readonly text: string
  /** Zero-based hunk index, used for the per-hunk write. */
  readonly index: number
}

/** A file-header line that is not one of the four redundant ones. */
export interface DiffMetaRow {
  readonly kind: 'meta'
  readonly text: string
}

/** One rendered row. */
export type DiffRow = DiffTextRow | DiffHunkRow | DiffMetaRow

/** Old/new start of a hunk header. */
export interface HunkStart {
  readonly oldStart: number
  readonly newStart: number
}

/**
 * Read the start lines from a hunk header.
 * @param line - a line such as `@@ -12,3 +12,4 @@ function name`.
 * @returns the two start lines, or null when the line is not a unified hunk header.
 */
export function parseHunkStart(line: string): HunkStart | null {
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(line)
  if (match === null) return null
  const oldStart = Number(match[1])
  const newStart = Number(match[2])
  if (!Number.isSafeInteger(oldStart) || !Number.isSafeInteger(newStart)) return null
  return { oldStart, newStart }
}

/** Header lines the panel already shows in its own chrome. */
function isRedundantHeaderLine(line: string): boolean {
  return line.startsWith('diff --git ')
    || line.startsWith('index ')
    || line.startsWith('--- ')
    || line.startsWith('+++ ')
    || line.startsWith('diff --cc ')
    || line.startsWith('diff --combined ')
}

/**
 * Turn a patch into rows with line numbers, bounded by a line budget.
 *
 * A hunk header consumes one unit of the budget, as does every text line, which keeps
 * the "show more" arithmetic in the panel identical to the previous implementation.
 * @param patch - unified diff text for one file.
 * @param maxLines - maximum rows to emit (header rows included).
 * @returns the rows and whether the budget cut the patch short.
 */
export function diffRows(patch: string, maxLines: number): { rows: DiffRow[], truncated: boolean } {
  const segments = splitPatch(patch)
  const rows: DiffRow[] = []
  let budget = Math.max(0, Math.floor(maxLines))
  let truncated = false

  const push = (row: DiffRow): boolean => {
    if (budget <= 0) {
      truncated = true
      return false
    }
    budget -= 1
    rows.push(row)
    return true
  }

  for (const line of segments.header.split('\n')) {
    if (line === '' || isRedundantHeaderLine(line)) continue
    if (!push({ kind: 'meta', text: line })) break
  }

  for (const [hunkIndex, hunk] of segments.hunks.entries()) {
    if (budget <= 0) {
      truncated = true
      break
    }
    const lines = hunk.split('\n')
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    const header = lines[0] ?? ''
    if (!push({ kind: 'hunk', text: header, index: hunkIndex })) break
    const start = parseHunkStart(header)
    let oldNumber = start?.oldStart ?? 0
    let newNumber = start?.newStart ?? 0

    for (const line of lines.slice(1)) {
      if (budget <= 0) {
        truncated = true
        break
      }
      if (line.startsWith('\\')) {
        push({ kind: 'marker', sign: '', content: line, oldNumber: null, newNumber: null })
      } else if (line.startsWith('+')) {
        push({ kind: 'add', sign: '+', content: line.slice(1), oldNumber: null, newNumber })
        newNumber += 1
      } else if (line.startsWith('-')) {
        push({ kind: 'del', sign: '-', content: line.slice(1), oldNumber, newNumber: null })
        oldNumber += 1
      } else if (line.startsWith(' ')) {
        push({ kind: 'context', sign: ' ', content: line.slice(1), oldNumber, newNumber })
        oldNumber += 1
        newNumber += 1
      } else {
        // A combined diff's `@@@` body or a non-standard line: show it, but it has no
        // trustworthy numbering.
        push({ kind: 'context', sign: '', content: line, oldNumber: null, newNumber: null })
      }
    }
  }

  return { rows, truncated }
}

/**
 * Count added and removed lines in the hunks of a patch.
 *
 * Counting starts only inside a hunk: a header `--- a/file` is not a removed line, while
 * a removed line whose content itself starts with `--` is. Marker lines are ignored.
 * @param patch - unified diff text.
 * @returns the two counts.
 */
export function diffStats(patch: string): { added: number, removed: number } {
  let added = 0
  let removed = 0
  let inHunk = false
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@ ')) {
      inHunk = true
      continue
    }
    if (!inHunk || line === '') continue
    if (line.startsWith('+')) added += 1
    else if (line.startsWith('-')) removed += 1
  }
  return { added, removed }
}

/** Visual family of one file's status badge. */
export type FileTone = 'added' | 'deleted' | 'modified' | 'renamed' | 'untracked' | 'conflict'

/**
 * Classify a file for the tinted status badge.
 * @param file - one status entry.
 * @returns the tone family; unknown letters fall back to `modified`.
 */
export function fileTone(file: GitFileChange): FileTone {
  if (file.index === 'U' || file.worktree === 'U') return 'conflict'
  if (file.untracked) return 'untracked'
  const letters = file.letter ?? `${file.index}${file.worktree}`
  if (letters.includes('A')) return 'added'
  if (letters.includes('D')) return 'deleted'
  if (letters.includes('R') || letters.includes('C')) return 'renamed'
  return 'modified'
}
