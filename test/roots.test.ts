import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { collectAllowedRoots, isInsideOrEqual, normalizeRoot, realRoot } from '../src/host/roots'

const scratch = mkdtempSync(join(tmpdir(), 'dsh-roots-'))

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('normalizeRoot', () => {
  it('strips a trailing separator but keeps the filesystem root', () => {
    expect(normalizeRoot('/a/b/')).toBe('/a/b')
    expect(normalizeRoot('/a/b')).toBe('/a/b')
    expect(normalizeRoot('/')).toBe('/')
  })
})

describe('isInsideOrEqual', () => {
  it('accepts the root itself, a child and a nested grandchild', () => {
    expect(isInsideOrEqual('/ws', '/ws')).toBe(true)
    expect(isInsideOrEqual('/ws/sub', '/ws')).toBe(true)
    expect(isInsideOrEqual('/ws/sub/deep', '/ws')).toBe(true)
  })

  it('rejects a sibling that only shares a prefix', () => {
    expect(isInsideOrEqual('/ws-other', '/ws')).toBe(false)
    expect(isInsideOrEqual('/ws-other/file', '/ws')).toBe(false)
  })

  it('rejects the parent of the allowed root', () => {
    expect(isInsideOrEqual('/ws', '/ws/sub')).toBe(false)
  })
})

describe('realRoot', () => {
  it('resolves a symlink to the directory it points at', () => {
    const target = join(scratch, 'target')
    const link = join(scratch, 'link')
    mkdirSync(target)
    symlinkSync(target, link)
    expect(realRoot(link)).toBe(normalizeRoot(realpathSync.native(target)))
  })

  it('falls back to the lexical form when the path does not exist', () => {
    expect(realRoot(join(scratch, 'missing'))).toBe(normalizeRoot(join(scratch, 'missing')))
  })
})

describe('collectAllowedRoots', () => {
  it('merges registered workspaces, the sandbox root and the calling session cwd', () => {
    const roots = collectAllowedRoots(
      {
        registry: { list: () => [{ path: '/ws/a' }, { path: '/ws/b' }] },
        sandbox: { workspaceRoot: '/ws/c' },
        sessions: { get: () => ({ header: { cwd: '/ws/d' } }) },
      },
      'session-1',
    )
    expect(roots).toEqual(expect.arrayContaining(['/ws/a', '/ws/b', '/ws/c', '/ws/d']))
    expect(roots).toHaveLength(4)
  })

  it('deduplicates and ignores malformed entries', () => {
    const roots = collectAllowedRoots({
      registry: { list: () => [{ path: '/ws/a' }, { path: '/ws/a/' }, { path: 42 }, {}] },
      sandbox: { workspaceRoot: '' },
    })
    expect(roots).toEqual(['/ws/a'])
  })

  it('keeps the other roots when the registry is still starting', () => {
    const roots = collectAllowedRoots({
      registry: { list: () => { throw new Error('not ready') } },
      sandbox: { workspaceRoot: '/ws/a' },
    })
    expect(roots).toEqual(['/ws/a'])
  })

  it('keeps the other roots when the session is already gone', () => {
    const roots = collectAllowedRoots(
      { sandbox: { workspaceRoot: '/ws/a' }, sessions: { get: () => { throw new Error('gone') } } },
      'session-1',
    )
    expect(roots).toEqual(['/ws/a'])
  })

  it('fails closed when nothing is known', () => {
    expect(collectAllowedRoots({})).toBeNull()
  })

  it('stores symlinked workspaces in their real form', () => {
    const target = join(scratch, 'real-ws')
    const link = join(scratch, 'linked-ws')
    mkdirSync(target)
    symlinkSync(target, link)
    expect(collectAllowedRoots({ sandbox: { workspaceRoot: link } })).toEqual([normalizeRoot(realpathSync.native(target))])
  })
})
