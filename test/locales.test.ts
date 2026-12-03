import { describe, expect, it } from 'vitest'
import { DICTS, LOCALE_IDS } from '../src/client/locales'

const REFERENCE = 'zh'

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

  it('translates every key the panel asks for', () => {
    const used = [
      'tab.title', 'guide.title', 'guide.description',
      'panel.heading', 'panel.refresh', 'panel.loading', 'panel.loadingDiff',
      'panel.error', 'panel.empty', 'panel.untracked', 'panel.staged', 'panel.worktree',
      'panel.untrackedDiff', 'panel.noDiff', 'panel.truncated', 'panel.noSession',
      'command.label', 'command.description',
      'panel.stage', 'panel.unstage', 'panel.commit', 'panel.commitLabel',
      'panel.commitPlaceholder', 'panel.writing', 'panel.nothingStaged', 'panel.stagedCount', 'panel.committed',
      'panel.history', 'panel.amendTarget', 'panel.amendNoEdit', 'panel.noHistory', 'panel.diffLabel',
      'panel.staleStatus', 'panel.staleDiff', 'panel.emptyCompare', 'panel.hiddenUntracked',
      'panel.conflict', 'panel.conflictHint', 'panel.filterGroup',
      'error.outside-workspace', 'error.root-not-allowed', 'error.not-a-repo', 'error.git-unavailable',
      'error.timeout', 'error.failed', 'error.nothing-to-commit', 'error.write-failed', 'error.stale-hunk', 'error.bad-request',
      'error.no-remote',
    ]
    for (const id of LOCALE_IDS) {
      for (const key of used) expect(DICTS[id][key], `${id} is missing ${key}`).toBeTypeOf('string')
    }
  })
})
