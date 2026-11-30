/**
 * The review panel: changed files, the selected unified diff, and the three writes a
 * reviewer needs (stage, unstage, commit). Platform-shaped concerns stay in `index.tsx`;
 * this component takes injected loaders so it can be rendered in a DOM test.
 */
import { useCallback, useEffect, useState, type JSX } from 'react'
import styles from './panel.module.css'
import type { DiffOutcome, StatusOutcome, WriteOutcome } from './remote'
import type { GitFileChange } from '../shared'

/** Resolve a CSS-module class name, falling back to the literal key. */
const C = (key: string): string => styles[key] ?? key

/** Maximum diff lines rendered at once; the rest is summarized. */
const MAX_DIFF_LINES = 2_000

/** Write actions handed to the panel. */
export interface PanelActions {
  /** Move one path into the index. */
  readonly stage: (root: string, path: string) => Promise<WriteOutcome>
  /** Move one path back out of the index. */
  readonly unstage: (root: string, path: string) => Promise<WriteOutcome>
  /** Commit the staged changes. */
  readonly commit: (root: string, message: string) => Promise<WriteOutcome>
}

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
  /** Write actions. */
  readonly actions: PanelActions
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

/** A file has something in the worktree to stage. */
function hasWorktreeChange(file: GitFileChange): boolean {
  return file.untracked || file.worktree !== '.'
}

/** A file has something in the index to unstage. */
function hasIndexChange(file: GitFileChange): boolean {
  return !file.untracked && file.index !== '.'
}

/**
 * Render the Git review panel.
 * @param props - localization, root, loaders and write actions.
 */
export function Panel({ t, root, loadStatus, loadDiff, actions }: PanelProps): JSX.Element {
  const [state, setState] = useState<StatusState>({ kind: 'loading' })
  const [selection, setSelection] = useState<Selection | null>(null)
  const [diff, setDiff] = useState<DiffOutcome | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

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

  const files = state.kind === 'ready' ? state.status.status.files : []
  const repoRoot = state.kind === 'ready' ? state.status.root : root
  const branch = state.kind === 'ready' ? state.status.status.branch : null
  const ahead = state.kind === 'ready' ? state.status.status.ahead : 0
  const behind = state.kind === 'ready' ? state.status.status.behind : 0
  const stagedCount = files.filter((file) => hasIndexChange(file)).length
  const selectedFile = selection === null ? undefined : files.find((file) => file.path === selection.path)

  /** Fold a write result back into the list state. */
  const applyWrite = useCallback((result: WriteOutcome, done?: string) => {
    setBusy(false)
    if (!result.ok) {
      setNotice(`${t('panel.error')} ${result.error}`)
      return
    }
    setState({ kind: 'ready', status: { ok: true, root: result.root, status: result.status } })
    setNotice(done ?? null)
  }, [t])

  const select = useCallback((file: GitFileChange) => {
    if (state.kind !== 'ready') return
    const root = state.status.root
    // Worktree side first: that is what the user is about to review or revert.
    const staged = !hasWorktreeChange(file)
    setSelection({ path: file.path, staged })
    setNotice(null)
    setDiff(null)
    setDiffLoading(true)
    void loadDiff(root, file.path, staged).then((result) => {
      setDiff(result)
      setDiffLoading(false)
    }, (error: unknown) => {
      setDiff({ ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) })
      setDiffLoading(false)
    })
  }, [loadDiff, state])

  const stage = useCallback(() => {
    if (selectedFile === undefined || busy) return
    setBusy(true)
    setNotice(null)
    void actions.stage(repoRoot, selectedFile.path).then((result) => applyWrite(result), (error: unknown) => {
      setBusy(false)
      setNotice(`${t('panel.error')} ${String((error as Error)?.message ?? error)}`)
    })
  }, [actions, applyWrite, busy, repoRoot, selectedFile, t])

  const unstage = useCallback(() => {
    if (selectedFile === undefined || busy) return
    setBusy(true)
    setNotice(null)
    void actions.unstage(repoRoot, selectedFile.path).then((result) => applyWrite(result), (error: unknown) => {
      setBusy(false)
      setNotice(`${t('panel.error')} ${String((error as Error)?.message ?? error)}`)
    })
  }, [actions, applyWrite, busy, repoRoot, selectedFile, t])

  const commit = useCallback(() => {
    if (busy || message.trim() === '' || stagedCount === 0) return
    setBusy(true)
    setNotice(null)
    void actions.commit(repoRoot, message.trim()).then((result) => {
      if (result.ok) {
        setMessage('')
        setSelection(null)
        setDiff(null)
        applyWrite(result, `${t('panel.committed')} ${result.commit ?? ''}`.trim())
        return
      }
      applyWrite(result)
    }, (error: unknown) => {
      setBusy(false)
      setNotice(`${t('panel.error')} ${String((error as Error)?.message ?? error)}`)
    })
  }, [actions, applyWrite, busy, message, repoRoot, stagedCount, t])

  const canStage = selectedFile !== undefined && hasWorktreeChange(selectedFile)
  const canUnstage = selectedFile !== undefined && hasIndexChange(selectedFile)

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
        <ul className={C('list')} aria-label={t('panel.heading')}>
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
            <span className={C('spacer')} />
            {canStage ? (
              <button type="button" className={C('action')} onClick={stage} disabled={busy}>{t('panel.stage')}</button>
            ) : null}
            {canUnstage ? (
              <button type="button" className={C('action')} onClick={unstage} disabled={busy}>{t('panel.unstage')}</button>
            ) : null}
          </div>
          {diffLoading ? <p className={C('hint')}>{t('panel.loadingDiff')}</p> : null}
          {diff !== null && !diff.ok ? <p className={C('error')} role="alert">{t('panel.error')} {diff.error}</p> : null}
          {diff !== null && diff.ok && diff.untracked && diff.patch === '' ? <p className={C('hint')}>{t('panel.untrackedDiff')}</p> : null}
          {diff !== null && diff.ok && diff.patch === '' && !diff.untracked ? <p className={C('hint')}>{t('panel.noDiff')}</p> : null}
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

      <div className={C('commitBox')}>
        <label className={C('label')} htmlFor="dsh-git-message">{t('panel.commitLabel')}</label>
        <textarea
          id="dsh-git-message"
          className={C('messageInput')}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t('panel.commitPlaceholder')}
          rows={2}
          maxLength={4_000}
        />
        <div className={C('commitRow')}>
          <button
            type="button"
            className={C('commitButton')}
            onClick={commit}
            disabled={busy || message.trim() === '' || stagedCount === 0}
          >
            {busy ? t('panel.writing') : t('panel.commit')}
          </button>
          <span className={C('hint')}>
            {stagedCount === 0 ? t('panel.nothingStaged') : `${String(stagedCount)} ${t('panel.stagedCount')}`}
          </span>
        </div>
        {notice === null ? null : <p className={C('notice')} role="status">{notice}</p>}
      </div>
    </section>
  )
}
