import { describe, expect, it } from 'vitest'
import { applyArgs, cleanArgs, hunkPatch, restoreArgs } from '../src/host/git'
import { splitPatch } from '../src/shared'

const PATCH = [
  'diff --git a/a.txt b/a.txt',
  'index 1111111..2222222 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,2 +1,2 @@',
  '-one',
  '+ONE',
  ' two',
  '@@ -10,2 +10,2 @@',
  '-ten',
  '+TEN',
  ' eleven',
  '',
].join('\n')

describe('splitPatch', () => {
  it('separates the file header from each hunk', () => {
    const { header, hunks } = splitPatch(PATCH)
    expect(header).toBe('diff --git a/a.txt b/a.txt\nindex 1111111..2222222 100644\n--- a/a.txt\n+++ b/a.txt')
    expect(hunks).toHaveLength(2)
    expect(hunks[0]?.startsWith('@@ -1,2 +1,2 @@')).toBe(true)
    expect(hunks[1]?.startsWith('@@ -10,2 +10,2 @@')).toBe(true)
  })

  it('returns no hunks for an empty or binary patch', () => {
    expect(splitPatch('')).toEqual({ header: '', hunks: [] })
    expect(splitPatch('diff --git a/x b/x\nBinary files a/x and b/x differ\n')).toEqual({
      header: 'diff --git a/x b/x\nBinary files a/x and b/x differ\n',
      hunks: [],
    })
  })

  it('does not mistake a context line starting with @@ for a hunk header', () => {
    const { hunks } = splitPatch(PATCH.replace(' two', ' @@ not a header'))
    expect(hunks).toHaveLength(2)
    expect(hunks[0]).toContain('@@ not a header')
  })
})

describe('splitPatch', () => {
  it('does not treat a combined diff section as a hunk', () => {
    const combined = [
      'diff --cc src/a.ts',
      'index 1111111,2222222..3333333',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@@ -1,2 -1,2 +1,2 @@@',
      '  one',
      '- two',
      ' -TWO',
      '++three',
      '',
    ].join('\n')
    expect(splitPatch(combined).hunks).toEqual([])
  })
})

describe('hunkPatch', () => {
  it('rebuilds a standalone patch from one hunk', () => {
    const text = hunkPatch(PATCH, 1)
    expect(text).toContain('diff --git a/a.txt b/a.txt')
    expect(text).toContain('@@ -10,2 +10,2 @@')
    expect(text).not.toContain('@@ -1,2 +1,2 @@')
    expect(text.endsWith('\n')).toBe(true)
  })

  it('rejects an index that is out of range or not a hunk', () => {
    expect(() => hunkPatch(PATCH, 2)).toThrow(/out of range/u)
    expect(() => hunkPatch(PATCH, -1)).toThrow(/out of range/u)
    expect(() => hunkPatch('', 0)).toThrow(/out of range/u)
  })
})

describe('write argv', () => {
  it('applies to the index, optionally in reverse', () => {
    expect(applyArgs(false)).toEqual(['apply', '--cached', '--whitespace=nowarn'])
    expect(applyArgs(true)).toContain('--reverse')
  })

  it('restores or deletes one literal path', () => {
    expect(restoreArgs('a b.txt')).toEqual(['restore', '--worktree', '--', 'a b.txt'])
    expect(cleanArgs('a b.txt')).toEqual(['clean', '-f', '--', 'a b.txt'])
  })
})
