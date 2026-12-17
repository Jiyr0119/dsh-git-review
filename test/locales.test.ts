import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DICTS, LOCALE_IDS } from '../src/client/locales'

const REFERENCE = 'zh'

/** Error codes the Remote can return; `failureText()` builds their key at runtime. */
const ERROR_CODES = [
  'outside-workspace', 'root-not-allowed', 'not-a-repo', 'git-unavailable',
  'timeout', 'failed', 'nothing-to-commit', 'write-failed', 'stale-hunk',
  'bad-request', 'no-remote', 'path-not-allowed',
] as const

/** Every literal translation key the client source asks for. */
function requestedKeys(): Set<string> {
  const keys = new Set<string>()
  for (const file of ['src/client/panel.tsx', 'src/client/index.tsx']) {
    const source = readFileSync(resolve(process.cwd(), file), 'utf8')
    for (const match of source.matchAll(/\b(?:t|tr)\('([^']+)'\)/gu)) keys.add(match[1] as string)
  }
  for (const code of ERROR_CODES) keys.add(`error.${code}`)
  return keys
}

describe('locale dictionaries', () => {
  it('covers the eight locale ids DSH ships', () => {
    expect([...LOCALE_IDS]).toEqual(['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])
  })

  it('keeps the same key set in every locale', () => {
    const expected = Object.keys(DICTS[REFERENCE]).sort()
    for (const id of LOCALE_IDS) {
      expect(Object.keys(DICTS[id]).sort(), `locale ${id} must match ${REFERENCE}`).toEqual(expected)
    }
  })

  it('has no empty values and no untranslated key echoing', () => {
    for (const id of LOCALE_IDS) {
      for (const [key, value] of Object.entries(DICTS[id])) {
        expect(value.trim(), `${id}:${key}`).not.toBe('')
        expect(value, `${id}:${key}`).not.toBe(key)
      }
    }
  })

  it('translates every key the client asks for', () => {
    // Derived from the source on purpose: a new `t('…')` call that was not added to the
    // dictionaries fails here instead of showing the raw key in the panel.
    const used = [...requestedKeys()].sort()
    expect(used.length).toBeGreaterThan(60)
    for (const id of LOCALE_IDS) {
      for (const key of used) {
        expect(DICTS[id][key], `${id} is missing ${key}`).toBeTypeOf('string')
      }
    }
  })
})
