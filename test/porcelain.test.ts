import { describe, expect, it } from 'vitest'
import { parsePorcelainV2 } from '../src/host/git'

describe('parsePorcelainV2', () => {
  it('parses branch headers', () => {
    const output = '# branch.oid abc123\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\0'
    const status = parsePorcelainV2(output)
    expect(status.branch).toBe('main')
    expect(status.head).toBe('abc123')
    expect(status.ahead).toBe(2)
    expect(status.behind).toBe(1)
    expect(status.files).toEqual([])
  })

  it('reports an unborn HEAD as null', () => {
    const status = parsePorcelainV2('# branch.oid (initial)\0# branch.head main\0')
    expect(status.head).toBeNull()
  })

  it('parses modified, staged and untracked entries', () => {
    const output = [
      '1 .M N... 100644 100644 100644 abc abc src/a.ts',
      '1 M. N... 100644 100644 100644 abc abc src/b.ts',
      '? docs/new.md',
      '',
    ].join('\0')
    const status = parsePorcelainV2(output)
    expect(status.files).toEqual([
      { path: 'src/a.ts', index: '.', worktree: 'M', untracked: false },
      { path: 'src/b.ts', index: 'M', worktree: '.', untracked: false },
      { path: 'docs/new.md', index: '?', worktree: '?', untracked: true },
    ])
  })

  it('keeps paths with spaces intact', () => {
    const output = '1 .M N... 100644 100644 100644 abc abc src/my file.ts\0'
    expect(parsePorcelainV2(output).files[0]?.path).toBe('src/my file.ts')
  })

  it('reads the original path of a rename from the next NUL field', () => {
    const output = '2 R. N... 100644 100644 100644 abc abc R100 new/name.ts\0old/name.ts\0'
    const status = parsePorcelainV2(output)
    expect(status.files).toEqual([
      { path: 'new/name.ts', origPath: 'old/name.ts', index: 'R', worktree: '.', untracked: false },
    ])
  })

  it('parses an unmerged entry', () => {
    const output = 'u UU N... 100644 100644 100644 100644 a b c src/conflict.ts\0'
    const status = parsePorcelainV2(output)
    expect(status.files[0]).toEqual({ path: 'src/conflict.ts', index: 'U', worktree: 'U', untracked: false })
  })

  it('ignores ignored entries and tolerates a missing trailing NUL', () => {
    expect(parsePorcelainV2('! build/out.js\0? a.txt')).toEqual({
      branch: null,
      ahead: 0,
      behind: 0,
      files: [{ path: 'a.txt', index: '?', worktree: '?', untracked: true }],
    })
  })

  it('returns an empty status for empty output', () => {
    expect(parsePorcelainV2('')).toEqual({ branch: null, ahead: 0, behind: 0, files: [] })
  })
})
