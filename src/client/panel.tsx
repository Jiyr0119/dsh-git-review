/**
 * The review panel: changed files on the left of the flow, the selected unified diff
 * below. Platform-shaped concerns (session, Remote) stay in `index.tsx`; this component
 * takes injected loaders so it can be rendered in a DOM test without any service.
 */
import { useCallback, useEffect, useState, type JSX } from 'react'
import styles from './panel.module.css'
import type { DiffOutcome, StatusOutcome } from './remote'
import type { GitFileChange } from '../shared'

/** Resolve a CSS-module class name, falling back to the literal key. */
const C = (key: string): string => styles[key] ?? key

/** Maximum diff lines rendered at once; the rest is summarized. */
const MAX_DIFF_LINES = 2_000

/** Props handed to the panel by the tab wrapper. */
export interface PanelProps {
  /** Localized strings for this plugin's namespace. */
  readonly t: (key: string) => string
  /** Absolute repository root (display only; the Host re-validates it). */
  readonly root: string
  /** Load the repository status. */
  readonly loadStatus: () => Promise<StatusOutcome>
  /** Load one file's diff. The root is the worktree root resolved by `status`. */
  readonly loadDiff: (root: string, path: string, staged: boolean) => Promise<DiffOutcome>
}

type StatusState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'ready'; readonly status: StatusOutcome & { ok: true } }

/** Which side of the index the selection shows. */
interface Selection {
  readonly path: string
  readonly staged: boolean
}

/** Line class for unified-diff coloring. */
function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return C('diffMeta')
  if (line.startsWith('@@')) return C('diffHunk')
  if (line.startsWith('+')) return C('diffAdd')
  if (line.startsWith('-')) return C('diffDel')
  if (line.startsWith('diff --git') || line.startsWith('index ')) return C('diffMeta')
  return C('diffLine')
}

/** Two-letter status badge for one file. */
function badge(file: GitFileChange): string {
  if (file.untracked) return '??'
  return `${file.index}${file.worktree}`
}

/**
 * Render the Git review panel.
 * @param props - localization, root and the two loaders.
 */
export function Panel({ t, root, loadStatus, loadDiff }: PanelProps): JSX.Element {
  const [state, setState] = useState<StatusState>({ kind: 'loading' })
  const [selection, setSelection] = useState<Selection | null>(null)
  const [diff, setDiff] = useState<DiffOutcome | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)

  const refresh = useCallback(() => {
    setState({ kind: 'loading' })
    void loadStatus().then((result) => {
      setState(result.ok ? { kind: 'ready', status: result } : { kind: 'error', message: result.error })
    }, (error: unknown) => {
      setState({ kind: 'error', message: String((error as Error)?.message ?? error) })
    })
  }, [loadStatus])

  // Mount only: the tab body is keyed by repository root, so a root change remounts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh() }, [])

  const select = useCallback((file: GitFileChange) => {
    if (state.kind !== 'ready') return
    const repoRoot = state.status.root
    // Worktree side first: that is what the user is about to review or revert.
    const staged = file.worktree === '.'
    setSelection({ path: file.path, staged })
    setDiff(null)
    setDiffLoading(true)
    void loadDiff(repoRoot, file.path, staged).then((result) => {
      setDiff(result)
      setDiffLoading(false)
    }, (error: unknown) => {
      setDiff({ ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) })
      setDiffLoading(false)
    })
  }, [loadDiff, state])

  const files = state.kind === 'ready' ? state.status.status.files : []
  const branch = state.kind === 'ready' ? state.status.status.branch : null
  const ahead = state.kind === 'ready' ? state.status.status.ahead : 0
  const behind = state.kind === 'ready' ? state.status.status.behind : 0

  return (
    <section className={C('panel')} aria-labelledby="dsh-git-heading">
      <header className={C('header')}>
        <div className={C('titleRow')}>
          <h2 id="dsh-git-heading" className={C('heading')}>{t('panel.heading')}</h2>
          <button type="button" className={C('refresh')} onClick={refresh} disabled={state.kind === 'loading'}>
            {t('panel.refresh')}
          </button>
        </div>
        <p className={C('meta')} title={root}>
          {branch === null ? root : `${branch}${ahead > 0 ? ` ↑${String(ahead)}` : ''}${behind > 0 ? ` ↓${String(behind)}` : ''}`}
        </p>
      </header>

      {state.kind === 'loading' ? <p className={C('hint')}>{t('panel.loading')}</p> : null}
      {state.kind === 'error' ? <p className={C('error')} role="alert">{t('panel.error')} {state.message}</p> : null}
      {state.kind === 'ready' && files.length === 0 ? <p className={C('hint')}>{t('panel.empty')}</p> : null}

      {files.length > 0 ? (
        <ul className={C('list')} aria-label={t('panel.files')}>
          {files.map((file) => {
            const active = selection !== null && selection.path === file.path
            return (
              <li key={`${file.path}:${String(file.untracked)}`}>
                <button
                  type="button"
                  className={active ? C('rowActive') : C('row')}
                  onClick={() => select(file)}
                  aria-current={active ? 'true' : undefined}
                >
                  <span className={C('badge')} data-status={badge(file)}>{badge(file)}</span>
                  <span className={C('path')}>{file.origPath === undefined ? file.path : `${file.origPath} → ${file.path}`}</span>
                  {file.untracked ? <span className={C('tag')}>{t('panel.untracked')}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}

      {selection !== null ? (
        <div className={C('diff')}>
          <div className={C('diffHead')}>
            <span className={C('diffPath')}>{selection.path}</span>
            <span className={C('tag')}>{selection.staged ? t('panel.staged') : t('panel.worktree')}</span>
          </div>
          {diffLoading ? <p className={C('hint')}>{t('panel.loadingDiff')}</p> : null}
          {diff !== null && !diff.ok ? <p className={C('error')} role="alert">{t('panel.error')} {diff.error}</p> : null}
          {diff !== null && diff.ok && diff.untracked ? <p className={C('hint')}>{t('panel.untrackedDiff')}</p> : null}
          {diff !== null && diff.ok && !diff.untracked && diff.patch === '' ? <p className={C('hint')}>{t('panel.noDiff')}</p> : null}
          {diff !== null && diff.ok && diff.patch !== '' ? (
            <pre className={C('patch')}>
              {diff.patch.split('\n').slice(0, MAX_DIFF_LINES).map((line, index) => (
                <div key={index} className={lineClass(line)}>{line === '' ? ' ' : line}</div>
              ))}
            </pre>
          ) : null}
          {diff !== null && diff.ok && diff.truncated ? <p className={C('hint')}>{t('panel.truncated')}</p> : null}
        </div>
      ) : null}
    </section>
  )
}
