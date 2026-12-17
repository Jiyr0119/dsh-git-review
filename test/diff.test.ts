import { describe, expect, it } from 'vitest'
import { diffRows, diffStats, fileTone, parseHunkStart } from '../src/client/diff'
import type { DiffRow, DiffTextRow } from '../src/client/diff'
import type { GitFileChange } from '../src/shared'

const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,2 +1,3 @@ function a()',
  '-const a = 1',
  ' const b = 2',
  '+const c = 3',
  '+const d = 4',
  '@@ -10,2 +11,2 @@',
  ' ten',
  '-eleven',
  '+ELEVEN',
  '',
].join('\n')

const text = (rows: readonly DiffRow[]): DiffTextRow[] => rows.filter((row): row is DiffTextRow => row.kind === 'add' || row.kind === 'del' || row.kind === 'context' || row.kind === 'marker')

describe('parseHunkStart', () => {
  it('reads start lines with and without a count', () => {
    expect(parseHunkStart('@@ -1,2 +3,4 @@')).toEqual({ oldStart: 1, newStart: 3 })
    expect(parseHunkStart('@@ -7 +9 @@')).toEqual({ oldStart: 7, newStart: 9 })
    expect(parseHunkStart('@@ -0,0 +1 @@')).toEqual({ oldStart: 0, newStart: 1 })
  })

  it('rejects combined-diff headers and prose', () => {
    expect(parseHunkStart('@@@ -1,2 -1,2 +1,2 @@@')).toBeNull()
    expect(parseHunkStart('@@ not a header @@')).toBeNull()
  })
})

describe('diffRows', () => {
  it('numbers both sides and keeps the line text intact', () => {
    const { rows, truncated } = diffRows(PATCH, 2_000)
    expect(truncated).toBe(false)
    // The four redundant file-header lines are already in the panel chrome.
    expect(rows[0]).toEqual({ kind: 'hunk', text: '@@ -1,2 +1,3 @@ function a()', index: 0 })
    const lines = text(rows)
    expect(lines[0]).toMatchObject({ kind: 'del', sign: '-', content: 'const a = 1', oldNumber: 1, newNumber: null })
    // The new side starts at 1: the removed line does not advance it.
    expect(lines[1]).toMatchObject({ kind: 'context', sign: ' ', content: 'const b = 2', oldNumber: 2, newNumber: 1 })
    expect(lines[2]).toMatchObject({ kind: 'add', sign: '+', content: 'const c = 3', oldNumber: null, newNumber: 2 })
    expect(lines[3]).toMatchObject({ kind: 'add', sign: '+', content: 'const d = 4', oldNumber: null, newNumber: 3 })
    // The second hunk resumes where its own header says, not where the first ended.
    expect(lines[4]).toMatchObject({ oldNumber: 10, newNumber: 11 })
    expect(lines[5]).toMatchObject({ oldNumber: 11, newNumber: null })
    expect(lines[6]).toMatchObject({ oldNumber: null, newNumber: 12 })
    expect(lines[0]?.sign + lines[0]?.content).toBe('-const a = 1')
  })

  it('keeps a meaningful file note and drops a binary header', () => {
    const binary = 'diff --git a/logo.png b/logo.png\nnew file mode 100644\nBinary files /dev/null and b/logo.png differ\n'
    const { rows } = diffRows(binary, 100)
    expect(rows).toEqual([
      { kind: 'meta', text: 'new file mode 100644' },
      { kind: 'meta', text: 'Binary files /dev/null and b/logo.png differ' },
    ])
  })

  it('cuts the output at the line budget and says so', () => {
    const { rows, truncated } = diffRows(PATCH, 4)
    expect(truncated).toBe(true)
    expect(rows).toHaveLength(4)
    expect(rows[3]?.kind).toBe('add')
  })

  it('marks a no-newline note without inventing a line number', () => {
    const { rows } = diffRows('@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file', 100)
    const markers = text(rows).filter((row) => row.kind === 'marker')
    expect(markers).toHaveLength(2)
    expect(markers[0]).toMatchObject({ oldNumber: null, newNumber: null })
  })
})

describe('diffStats', () => {
  it('counts only hunk lines', () => {
    expect(diffStats(PATCH)).toEqual({ added: 3, removed: 2 })
  })

  it('does not mistake a header for a removal', () => {
    expect(diffStats('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n---old\n+++new\n')).toEqual({ added: 1, removed: 1 })
  })
})

describe('fileTone', () => {
  const file = (index: string, worktree: string, untracked = false, letter?: string): GitFileChange =>
    ({ index, worktree, untracked, path: 'a', ...(letter === undefined ? {} : { letter }) })

  it('maps porcelain letters to a badge family', () => {
    expect(fileTone(file('.', 'M'))).toBe('modified')
    expect(fileTone(file('A', '.'))).toBe('added')
    expect(fileTone(file('.', 'D'))).toBe('deleted')
    expect(fileTone(file('R', '.'))).toBe('renamed')
    expect(fileTone(file('U', 'U'))).toBe('conflict')
    expect(fileTone(file('?', '?', true))).toBe('untracked')
    expect(fileTone(file('.', '.', false, 'A'))).toBe('added')
  })
})
