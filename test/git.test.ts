import { describe, expect, it } from 'vitest'
import { commitArgs, diffArgs, GitRequestError, limitPatch, MESSAGE_MAX, parseCommitMessage, parseRelPath, stageArgs, unstageArgs, untrackedDiffArgs } from '../src/host/git'

describe('parseRelPath', () => {
  it('accepts plain repository-relative paths', () => {
    expect(parseRelPath('src/a.ts')).toBe('src/a.ts')
    expect(parseRelPath('docs/my notes.md')).toBe('docs/my notes.md')
  })

  it('rejects empty, absolute and traversal paths', () => {
    expect(() => parseRelPath('')).toThrow(GitRequestError)
    expect(() => parseRelPath('/etc/passwd')).toThrow(/repository-relative/u)
    expect(() => parseRelPath('C:\\Windows\\win.ini')).toThrow(/repository-relative/u)
    expect(() => parseRelPath('../secret')).toThrow(/\.\./u)
    expect(() => parseRelPath('a/../b')).toThrow(/\.\./u)
    expect(() => parseRelPath('a//b')).toThrow(/empty/u)
    expect(() => parseRelPath('./a')).toThrow(/\./u)
  })

  it('rejects NUL and oversized values', () => {
    expect(() => parseRelPath('a\u0000b')).toThrow(/NUL/u)
    expect(() => parseRelPath('a'.repeat(4097))).toThrow(/too long/u)
  })

  it('rejects non-strings', () => {
    expect(() => parseRelPath(42)).toThrow(GitRequestError)
    expect(() => parseRelPath(null)).toThrow(GitRequestError)
  })
})

describe('diffArgs', () => {
  it('passes the path as a literal argument, never through a shell', () => {
    expect(diffArgs('src/a b.ts', false)).toEqual([
      'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--', 'src/a b.ts',
    ])
  })

  it('adds --cached for the staged side', () => {
    expect(diffArgs('src/a.ts', true)).toContain('--cached')
  })
})

describe('limitPatch', () => {
  it('returns the patch untouched under the budget', () => {
    expect(limitPatch('+a\n-b\n', 1024)).toEqual({ patch: '+a\n-b\n', truncated: false })
  })

  it('cuts at the byte budget and flags truncation', () => {
    const patch = 'x'.repeat(2048)
    const result = limitPatch(patch, 100)
    expect(result.truncated).toBe(true)
    expect(Buffer.byteLength(result.patch, 'utf8')).toBeLessThanOrEqual(100)
  })

  it('never leaves a split multi-byte character behind', () => {
    // Each character is 2 bytes in UTF-8; a 3-byte budget splits the second one.
    const result = limitPatch('中文', 3)
    expect(result.truncated).toBe(true)
    expect(result.patch).toBe('中')
  })
})

describe('parseCommitMessage', () => {
  it('trims a valid message', () => {
    expect(parseCommitMessage('  fix: the thing  ')).toBe('fix: the thing')
  })

  it('allows newlines and tabs', () => {
    expect(parseCommitMessage('subject\n\nbody\tindented')).toBe('subject\n\nbody\tindented')
  })

  it('rejects blank, oversized and non-string messages', () => {
    expect(() => parseCommitMessage('   ')).toThrow(/blank/u)
    expect(() => parseCommitMessage('a'.repeat(MESSAGE_MAX + 1))).toThrow(/at most/u)
    expect(() => parseCommitMessage(42)).toThrow(/string/u)
  })

  it('rejects control characters other than newline and tab', () => {
    expect(() => parseCommitMessage('a\u0000b')).toThrow(/control characters/u)
    expect(() => parseCommitMessage('a\u001bb')).toThrow(/control characters/u)
  })
})

describe('write args', () => {
  it('passes paths as literal argv values', () => {
    expect(stageArgs('src/a b.ts')).toEqual(['add', '--', 'src/a b.ts'])
    expect(unstageArgs('src/a b.ts')).toEqual(['restore', '--staged', '--', 'src/a b.ts'])
  })

  it('diffs an untracked file against /dev/null', () => {
    expect(untrackedDiffArgs('new file.md')).toEqual([
      'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-index', '--', '/dev/null', 'new file.md',
    ])
  })

  it('passes the commit message as one argv value', () => {
    expect(commitArgs('fix: $(rm -rf /)')).toEqual(['commit', '-m', 'fix: $(rm -rf /)'])
  })
})
