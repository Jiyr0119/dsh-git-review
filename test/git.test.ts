import { describe, expect, it } from 'vitest'
import { amendArgs, baseDiffArgs, branchListArgs, commitArgs, currentBranchArgs, diffArgs, GIT_ENV_CLEARED, gitChildEnv, GitRequestError, limitPatch, logArgs, LOG_LIMIT_DEFAULT, LOG_LIMIT_MAX, MESSAGE_MAX, nameStatusArgs, parseCommitMessage, parseDiffLimit, parseLog, parseLogLimit, parseNameStatus, parseRelPath, parseRevision, readOnlyConfigArgs, stageArgs, switchArgs, unstageArgs, untrackedDiffArgs } from '../src/host/git'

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

describe('child environment hardening', () => {
  it('tombstones fixed and inherited GIT_* keys while leaving other variables to the base', () => {
    const env = gitChildEnv({
      GIT_DIR: '/elsewhere/.git',
      GIT_CONFIG_KEY_0: 'core.fsmonitor',
      GIT_OBJECT_DIRECTORY: '/elsewhere/objects',
      PATH: '/usr/bin',
      HOME: '/home/reviewer',
    })
    // Every fixed key is present as an explicit tombstone, even when absent above.
    for (const key of GIT_ENV_CLEARED) {
      expect(key in env, `${key} is explicitly tombstoned`).toBe(true)
      expect(env[key]).toBeUndefined()
    }
    // Dynamic GIT_CONFIG_* and any other inherited GIT_* value is tombstoned too.
    expect('GIT_CONFIG_KEY_0' in env).toBe(true)
    expect(env.GIT_CONFIG_KEY_0).toBeUndefined()
    expect(env.GIT_OBJECT_DIRECTORY).toBeUndefined()
    // Non-git variables are not overridden here; the seam keeps its scrubbed base.
    expect('PATH' in env).toBe(false)
    expect('HOME' in env).toBe(false)
  })

  it('only disables core.fsmonitor for read-only verbs', () => {
    for (const args of [['status', '--porcelain=v2'], ['diff', '--', 'a.txt'], ['log', '-n', '1'], ['rev-parse', '--show-toplevel'], ['for-each-ref', 'refs/heads'], ['branch', '--show-current'], ['ls-files', '--error-unmatch', '--', 'a.txt']]) {
      expect(readOnlyConfigArgs(args), args[0]).toEqual(['-c', 'core.fsmonitor=false'])
    }
    for (const args of [['add', '--', 'a.txt'], ['restore', '--worktree', '--', 'a.txt'], ['clean', '-f', '--', 'u.txt'], ['apply', '--cached'], ['commit', '-m', 'x'], ['switch', 'dev']]) {
      expect(readOnlyConfigArgs(args), args[0]).toEqual([])
    }
  })
})

describe('parseRevision', () => {
  it('accepts revisions, ranges and branch names', () => {
    expect(parseRevision('HEAD~1')).toBe('HEAD~1')
    expect(parseRevision('origin/main')).toBe('origin/main')
    expect(parseRevision('feature/dark-mode')).toBe('feature/dark-mode')
    expect(parseRevision('a1b2c3d..HEAD')).toBe('a1b2c3d..HEAD')
    expect(parseRevision('main@{yesterday}')).toBe('main@{yesterday}')
  })

  it('rejects anything that could be read as an option', () => {
    expect(() => parseRevision('--output=/etc/passwd')).toThrow(/must not start with/u)
    expect(() => parseRevision('-p')).toThrow(GitRequestError)
    expect(() => parseRevision('HEAD --all')).toThrow(/whitespace/u)
    expect(() => parseRevision('')).toThrow(/non-empty/u)
    expect(() => parseRevision('x'.repeat(257))).toThrow(/too long/u)
    expect(() => parseRevision('HEAD\u0000x')).toThrow(/control/u)
    expect(() => parseRevision(42)).toThrow(/non-empty/u)
  })
})

describe('parseNameStatus', () => {
  it('parses modified, added and deleted records', () => {
    const output = 'M\0src/a.txt\0A\0src/b.txt\0D\0old.txt\0'
    expect(parseNameStatus(output)).toEqual([
      { letter: 'M', path: 'src/a.txt' },
      { letter: 'A', path: 'src/b.txt' },
      { letter: 'D', path: 'old.txt' },
    ])
  })

  it('reads a rename as old → new', () => {
    expect(parseNameStatus('R100\0old name.txt\0new name.txt\0')).toEqual([
      { letter: 'R', path: 'new name.txt', origPath: 'old name.txt' },
    ])
  })

  it('tolerates an empty listing', () => {
    expect(parseNameStatus('')).toEqual([])
  })
})

describe('base and branch args', () => {
  it('puts the base before the path separator', () => {
    expect(baseDiffArgs('HEAD~1', 'src/a.ts', false)).toEqual([
      'diff', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD~1', '--', 'src/a.ts',
    ])
    expect(baseDiffArgs('HEAD', 'a.txt', true)).toContain('--cached')
  })

  it('lists changes against a base by name', () => {
    expect(nameStatusArgs('main')).toEqual(['diff', '--name-status', '-z', '--no-color', '--no-ext-diff', 'main'])
  })

  it('lists and switches local branches', () => {
    expect(branchListArgs).toContain('refs/heads')
    expect(currentBranchArgs).toEqual(['branch', '--show-current'])
    expect(switchArgs('feature/x')).toEqual(['switch', 'feature/x'])
  })
})

describe('amend and patch budget args', () => {
  it('amends with a message, or keeps the message with --no-edit', () => {
    expect(amendArgs('fix: the thing')).toEqual(['commit', '--amend', '-m', 'fix: the thing'])
    expect(amendArgs()).toEqual(['commit', '--amend', '--no-edit'])
  })

  it('clamps a requested patch budget', () => {
    expect(parseDiffLimit(undefined)).toBeUndefined()
    expect(parseDiffLimit(1_000)).toBe(1_024)
    expect(parseDiffLimit(99_999_999)).toBe(4 * 1024 * 1024)
    expect(parseDiffLimit(50_000)).toBe(50_000)
    expect(() => parseDiffLimit(Number.NaN)).toThrow(/finite/u)
    expect(() => parseDiffLimit('big')).toThrow(/finite/u)
  })
})

describe('commit history', () => {
  it('asks for a bounded number of one-line headlines', () => {
    expect(logArgs(5)).toEqual(['log', '-n', '5', '--no-color', '--no-show-signature', '--format=%h%x00%s'])
  })

  it('clamps the requested count and defaults to five', () => {
    expect(parseLogLimit(undefined)).toBe(LOG_LIMIT_DEFAULT)
    expect(parseLogLimit(0)).toBe(1)
    expect(parseLogLimit(-3)).toBe(1)
    expect(parseLogLimit(3)).toBe(3)
    expect(parseLogLimit(1_000)).toBe(LOG_LIMIT_MAX)
    expect(() => parseLogLimit(Number.NaN)).toThrow(/finite/u)
    expect(() => parseLogLimit('5')).toThrow(/finite/u)
  })

  it('splits hash and subject on the NUL, skipping blank lines', () => {
    expect(parseLog('abc1234\0feat: the thing\n\ndef5678\0fix: another\n')).toEqual([
      { hash: 'abc1234', subject: 'feat: the thing' },
      { hash: 'def5678', subject: 'fix: another' },
    ])
  })

  it('keeps a subject that contains the separator text intact', () => {
    expect(parseLog('abc1234\0a %h%x00%s subject')).toEqual([{ hash: 'abc1234', subject: 'a %h%x00%s subject' }])
  })

  it('tolerates an empty history', () => {
    expect(parseLog('')).toEqual([])
    expect(parseLog('\n')).toEqual([])
  })
})
