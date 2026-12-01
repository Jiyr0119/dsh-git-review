/**
 * The review panel: changed files, the selected unified diff, and the writes a reviewer
 * needs — stage/unstage a file or a single hunk, discard, commit. Platform-shaped
 * concerns stay in `index.tsx`; this component takes injected loaders so it can be
 * rendered in a DOM test.
 *
 * The list is filterable and keyboard-navigable, and it re-reads the repository every
 * few seconds while the tab is visible, so a review does not go stale behind an edit
 * made in another window.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react'
import styles from './panel.module.css'
import type { BranchesOutcome, DiffOutcome, StatusOutcome, WriteOutcome } from './remote'
import { splitPatch, type GitFileChange, type GitStatus } from '../shared'

/** Resolve a CSS-module class name, falling back to the literal key. */
const C = (key: string): string => styles[key] ?? key

/** Maximum diff lines rendered at once; the rest is summarized. */
const MAX_DIFF_LINES = 2_000

/** How often the panel re-reads the repository while it is visible. */
const LIVE_REFRESH_MS = 4_000

/** Upper bound on rendered diff lines, however often the user asks for more. */
const MAX_RENDER_LINES = 20_000

/** Hard ceiling for a client-requested patch budget (the Host's stdout cap). */
const MAX_PATCH_BYTES = 4 * 1024 * 1024

/** Write actions handed to the panel. */
export interface PanelActions {
  /** Move one path into the index. */
  readonly stage: (root: string, path: string) => Promise<WriteOutcome>
  /** Move one path back out of the index. */
  readonly unstage: (root: string, path: string) => Promise<WriteOutcome>
  /** Move one hunk of the worktree diff into the index. */
  readonly stageHunk: (root: string, path: string, index: number) => Promise<WriteOutcome>
  /** Take one hunk of the staged diff back out of the index. */
  readonly unstageHunk: (root: string, path: string, index: number) => Promise<WriteOutcome>
  /** Throw away the worktree side of one path. */
  readonly discard: (root: string, path: string) => Promise<WriteOutcome>
  /** Commit the staged changes; `amend` rewrites the previous commit instead. */
  readonly commit: (root: string, message: string, amend: boolean) => Promise<WriteOutcome>
  /** Check out one local branch. */
  readonly switchBranch: (name: string) => Promise<WriteOutcome>
}

/** Props handed to the panel by the tab wrapper. */
export interface PanelProps {
  /** Localized strings for this plugin's namespace. */
  readonly t: (key: string) => string
  /** Absolute repository root (display only; the Host re-validates it). */
  readonly root: string
  /** Load the repository status; `base` reviews the changes since that revision. */
  readonly loadStatus: (base: string | null) => Promise<StatusOutcome>
  /** Load one file's diff. The root is the worktree root resolved by `status`. */
  readonly loadDiff: (root: string, path: string, staged: boolean, base: string | null, limit?: number) => Promise<DiffOutcome>
  /** Load the local branches. */
  readonly loadBranches: () => Promise<BranchesOutcome>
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

/** Which slice of the change list is on screen. */
export type PanelFilter = 'all' | 'staged' | 'worktree'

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
  if (file.letter !== undefined) return file.letter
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

/** The side a row opens on: the worktree, unless only the index changed. */
function defaultSide(file: GitFileChange): boolean {
  return !hasWorktreeChange(file)
}

/** The side a file still has after a write, preferring the one being shown. */
function sideAfterWrite(file: GitFileChange, shown: boolean): boolean {
  if (shown && hasIndexChange(file)) return true
  if (!shown && hasWorktreeChange(file)) return false
  return defaultSide(file)
}

/** Does one file belong to the selected slice? */
function matchesFilter(file: GitFileChange, filter: PanelFilter): boolean {
  if (filter === 'staged') return hasIndexChange(file)
  if (filter === 'worktree') return hasWorktreeChange(file)
  return true
}

/** Cheap fingerprint of a status, used to skip a re-render when nothing changed. */
function statusSignature(status: GitStatus): string {
  return [
    status.branch ?? '',
    String(status.ahead),
    String(status.behind),
    ...status.files.map((file) => `${file.index}${file.worktree}${file.untracked ? '?' : ''}:${file.path}`),
  ].join('|')
}

/** Props for the patch body. */
interface PatchViewProps {
  readonly patch: string
  /** Maximum number of lines to render. */
  readonly maxLines: number
  /** Hunk button label; `undefined` hides the buttons (untracked or no side to act on). */
  readonly actionLabel?: string
  readonly busy: boolean
  readonly onHunk: (index: number) => void
}

/** Render a unified diff, one hunk at a time, with an optional per-hunk action. */
function PatchView({ patch, maxLines, actionLabel, busy, onHunk }: PatchViewProps): JSX.Element {
  const segments = useMemo(() => splitPatch(patch), [patch])

  const lines: JSX.Element[] = []
  let budget = maxLines
  const pushLines = (text: string, keyPrefix: string): void => {
    const parts = text.split('\n')
    if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
    for (const [index, line] of parts.entries()) {
      if (budget <= 0) return
      budget -= 1
      lines.push(<div key={`${keyPrefix}:${String(index)}`} className={lineClass(line)}>{line === '' ? ' ' : line}</div>)
    }
  }

  pushLines(segments.header, 'header')
  segments.hunks.forEach((hunk, hunkIndex) => {
    if (budget <= 0) return
    const parts = hunk.split('\n')
    const head = parts[0] ?? ''
    budget -= 1
    lines.push(
      <div key={`hunk:${String(hunkIndex)}`} className={C('hunkHead')}>
        <span className={C('diffHunk')}>{head}</span>
        {actionLabel === undefined ? null : (
          <button type="button" className={C('hunkButton')} onClick={() => onHunk(hunkIndex)} disabled={busy}>
            {actionLabel}
          </button>
        )}
      </div>,
    )
    pushLines(parts.slice(1).join('\n'), `hunk:${String(hunkIndex)}`)
  })

  return <>{lines}</>
}

/**
 * Render the Git review panel.
 * @param props - localization, root, loaders and write actions.
 */
export function Panel({ t, root, loadStatus, loadDiff, loadBranches, actions }: PanelProps): JSX.Element {
  const [state, setState] = useState<StatusState>({ kind: 'loading' })
  const [selection, setSelection] = useState<Selection | null>(null)
  const [diff, setDiff] = useState<DiffOutcome | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [filter, setFilter] = useState<PanelFilter>('all')
  const [query, setQuery] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [base, setBase] = useState<string | null>(null)
  const [branchesState, setBranchesState] = useState<{ current: string | null, detached: boolean, branches: readonly string[] } | null>(null)
  const [switching, setSwitching] = useState(false)
  const [amend, setAmend] = useState(false)
  const [moreBytes, setMoreBytes] = useState<number | undefined>(undefined)
  const [lineBudget, setLineBudget] = useState(MAX_DIFF_LINES)

  // Mirrors for callbacks that must not re-create on every render: the selection, the
  // busy flag, the last status, plus a ticket that drops a slow diff response for a
  // row the user already left, and whether this panel is actually on screen.
  const selectionRef = useRef<Selection | null>(null)
  const baseRef = useRef<string | null>(null)
  const diffTicket = useRef(0)
  const busyRef = useRef(false)
  const stateRef = useRef<StatusState>(state)
  const visibleRef = useRef(true)
  const sectionRef = useRef<HTMLElement | null>(null)
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => { stateRef.current = state }, [state])
  useEffect(() => { busyRef.current = busy }, [busy])

  const remember = useCallback((next: Selection | null) => {
    selectionRef.current = next
    setSelection(next)
    if (next === null) setDiff(null)
  }, [])

  /** Load one diff; only the newest request may write state. */
  const loadDiffFor = useCallback((repoRoot: string, path: string, staged: boolean, patchBase: string | null, limit?: number) => {
    const ticket = ++diffTicket.current
    setDiff(null)
    setDiffLoading(true)
    void loadDiff(repoRoot, path, staged, patchBase, limit).then((result) => {
      if (ticket !== diffTicket.current) return
      setDiff(result)
      setDiffLoading(false)
    }, (error: unknown) => {
      if (ticket !== diffTicket.current) return
      setDiff({ ok: false, code: 'local-error', error: String((error as Error)?.message ?? error) })
      setDiffLoading(false)
    })
  }, [loadDiff])

  const refresh = useCallback(() => {
    setState({ kind: 'loading' })
    const currentBase = baseRef.current
    void loadStatus(currentBase).then((result) => {
      setState(result.ok ? { kind: 'ready', status: result } : { kind: 'error', message: result.error })
      const current = selectionRef.current
      if (current === null) return
      if (!result.ok) return
      const stillThere = result.status.files.find((file) => file.path === current.path)
      if (stillThere === undefined) {
        remember(null)
        return
      }
      const staged = currentBase === null ? sideAfterWrite(stillThere, current.staged) : false
      if (staged !== current.staged) remember({ path: stillThere.path, staged })
      loadDiffFor(result.root, stillThere.path, staged, currentBase)
    }, (error: unknown) => {
      setState({ kind: 'error', message: String((error as Error)?.message ?? error) })
    })
  }, [loadDiffFor, loadStatus, remember])

  // Mount only: the tab body is keyed by repository root, so a root change remounts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh() }, [])

  /** Re-read the status without the loading flash; only a real change re-renders. */
  const quietRefresh = useCallback(() => {
    if (busyRef.current) return
    const previous = stateRef.current
    if (previous.kind !== 'ready') return
    const currentBase = baseRef.current
    void loadStatus(currentBase).then((result) => {
      if (!result.ok) return
      if (statusSignature(result.status) === statusSignature(previous.status.status)) return
      setState({ kind: 'ready', status: result })
      const current = selectionRef.current
      if (current === null) return
      const stillThere = result.status.files.find((file) => file.path === current.path)
      if (stillThere === undefined) {
        remember(null)
        return
      }
      const staged = currentBase === null ? sideAfterWrite(stillThere, current.staged) : false
      if (staged !== current.staged) remember({ path: stillThere.path, staged })
      loadDiffFor(result.root, stillThere.path, staged, currentBase)
    }, () => {
      // A failed poll keeps the last known state; the next tick retries.
    })
  }, [loadDiffFor, loadStatus, remember])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !visibleRef.current) return
      quietRefresh()
    }, LIVE_REFRESH_MS)
    return () => clearInterval(timer)
  }, [quietRefresh])

  useEffect(() => {
    const element = sectionRef.current
    if (element === null || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      visibleRef.current = entries.some((entry) => entry.isIntersecting)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Arming "discard" must not stay armed forever.
  useEffect(() => {
    if (!confirmDiscard) return
    const timer = setTimeout(() => setConfirmDiscard(false), 4_000)
    return () => clearTimeout(timer)
  }, [confirmDiscard])

  /** Load the local branches; a failure just hides the selector. */
  const reloadBranches = useCallback(() => {
    void loadBranches().then((result) => {
      if (!result.ok) return
      setBranchesState({ current: result.current, detached: result.detached, branches: result.branches })
    }, () => {
      // No branch surface: the panel still works against the working tree.
    })
  }, [loadBranches])

  useEffect(() => { reloadBranches() }, [reloadBranches])

  /** Review against another revision; the working-tree listing comes back with `null`. */
  const changeBase = useCallback((next: string | null) => {
    if (baseRef.current === next) return
    baseRef.current = next
    setBase(next)
    setFilter('all')
    remember(null)
    setConfirmDiscard(false)
    refresh()
  }, [refresh, remember])

  /** Check out a branch, then review the working tree again. */
  const switchTo = useCallback((name: string) => {
    if (name === '' || switching) return
    setSwitching(true)
    setNotice(null)
    void actions.switchBranch(name).then((result) => {
      setSwitching(false)
      if (!result.ok) {
        setNotice(`${t('panel.error')} ${result.error}`)
        return
      }
      setBranchesState((previous) => (previous === null ? previous : { ...previous, current: name, detached: false }))
      reloadBranches()
      baseRef.current = null
      setBase(null)
      remember(null)
      refresh()
    }, (error: unknown) => {
      setSwitching(false)
      setNotice(`${t('panel.error')} ${String((error as Error)?.message ?? error)}`)
    })
  }, [actions, refresh, reloadBranches, remember, switching, t])

  const files = state.kind === 'ready' ? state.status.status.files : []
  const repoRoot = state.kind === 'ready' ? state.status.root : root
  const branch = state.kind === 'ready' ? state.status.status.branch : null
  const ahead = state.kind === 'ready' ? state.status.status.ahead : 0
  const behind = state.kind === 'ready' ? state.status.status.behind : 0
  const stagedCount = files.filter((file) => hasIndexChange(file)).length
  const unstagedCount = files.filter((file) => hasWorktreeChange(file)).length
  const normalizedQuery = query.trim().toLowerCase()
  const visibleFiles = files.filter((file) => matchesFilter(file, filter)
    && (normalizedQuery === '' || file.path.toLowerCase().includes(normalizedQuery)))
  const selectedFile = selection === null ? undefined : files.find((file) => file.path === selection.path)

  /** Fold a write result back into the list state and re-read the open file. */
  const applyWrite = useCallback((result: WriteOutcome, done?: string) => {
    setBusy(false)
    if (!result.ok) {
      setNotice(`${t('panel.error')} ${result.error}`)
      return
    }
    setState({ kind: 'ready', status: { ok: true, root: result.root, status: result.status } })
    setNotice(done ?? null)
    const current = selectionRef.current
    if (current === null) return
    const stillThere = result.status.files.find((file) => file.path === current.path)
    if (stillThere === undefined) {
      remember(null)
      return
    }
    const staged = baseRef.current === null ? sideAfterWrite(stillThere, current.staged) : false
    if (staged !== current.staged) remember({ path: stillThere.path, staged })
    loadDiffFor(result.root, stillThere.path, staged, baseRef.current)
  }, [loadDiffFor, remember, t])

  const selectSide = useCallback((file: GitFileChange, staged: boolean) => {
    if (state.kind !== 'ready') return
    const next = { path: file.path, staged }
    remember(next)
    setNotice(null)
    setConfirmDiscard(false)
    setMoreBytes(undefined)
    setLineBudget(MAX_DIFF_LINES)
    loadDiffFor(state.status.root, file.path, staged, baseRef.current)
  }, [loadDiffFor, remember, state])

  /** Run one write action with the shared busy/notice handling. */
  const runWrite = useCallback((action: () => Promise<WriteOutcome>) => {
    setBusy(true)
    setNotice(null)
    void action().then((result) => applyWrite(result), (error: unknown) => {
      setBusy(false)
      setNotice(`${t('panel.error')} ${String((error as Error)?.message ?? error)}`)
    })
  }, [applyWrite, t])

  const stage = useCallback(() => {
    if (selectedFile === undefined || busy) return
    runWrite(() => actions.stage(repoRoot, selectedFile.path))
  }, [actions, busy, repoRoot, runWrite, selectedFile])

  const unstage = useCallback(() => {
    if (selectedFile === undefined || busy) return
    runWrite(() => actions.unstage(repoRoot, selectedFile.path))
  }, [actions, busy, repoRoot, runWrite, selectedFile])

  const stageHunk = useCallback((index: number) => {
    if (selectedFile === undefined || busy || selection === null) return
    const action = selection.staged ? actions.unstageHunk : actions.stageHunk
    runWrite(() => action(repoRoot, selectedFile.path, index))
  }, [actions, busy, repoRoot, runWrite, selectedFile, selection])

  const discard = useCallback(() => {
    if (selectedFile === undefined || busy) return
    if (!confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    runWrite(() => actions.discard(repoRoot, selectedFile.path))
  }, [actions, busy, confirmDiscard, repoRoot, runWrite, selectedFile])

  const commit = useCallback(() => {
    if (busy) return
    if (!amend && (message.trim() === '' || stagedCount === 0)) return
    setBusy(true)
    setNotice(null)
    void actions.commit(repoRoot, message.trim(), amend).then((result) => {
      if (result.ok) {
        setMessage('')
        remember(null)
        applyWrite(result, `${t('panel.committed')} ${result.commit ?? ''}`.trim())
        return
      }
      applyWrite(result)
    }, (error: unknown) => {
      setBusy(false)
      setNotice(`${t('panel.error')} ${String((error as Error)?.message ?? error)}`)
    })
  }, [actions, amend, applyWrite, busy, message, remember, repoRoot, stagedCount, t])

  /** Arrow-key navigation across the visible rows. */
  const onListKeyDown = useCallback((event: KeyboardEvent<HTMLUListElement>) => {
    const { key } = event
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return
    if (visibleFiles.length === 0) return
    const current = selection === null ? -1 : visibleFiles.findIndex((file) => file.path === selection.path)
    let next = current
    if (key === 'ArrowDown') next = Math.min(current + 1, visibleFiles.length - 1)
    else if (key === 'ArrowUp') next = Math.max(current - 1, 0)
    else if (key === 'Home') next = 0
    else next = visibleFiles.length - 1
    const file = visibleFiles[next]
    if (file === undefined) return
    event.preventDefault()
    selectSide(file, defaultSide(file))
    rowRefs.current.get(file.path)?.focus()
  }, [selectSide, selection, visibleFiles])

  const readOnly = base !== null
  const canStage = !readOnly && selectedFile !== undefined && hasWorktreeChange(selectedFile)
  const canUnstage = !readOnly && selectedFile !== undefined && hasIndexChange(selectedFile)
  const canDiscard = !readOnly && selectedFile !== undefined && hasWorktreeChange(selectedFile)
  const bothSides = !readOnly && selectedFile !== undefined && hasWorktreeChange(selectedFile) && hasIndexChange(selectedFile)
  const hunkLabel = selection !== null && selection.staged ? t('panel.unstageHunk') : t('panel.stageHunk')
  const effectiveLineBudget = Math.min(lineBudget, MAX_RENDER_LINES)
  const patchLineCount = useMemo(
    () => (diff !== null && diff.ok && diff.patch !== '' ? diff.patch.split('\n').length - 1 : 0),
    [diff],
  )
  const linesCut = patchLineCount > effectiveLineBudget
  const canShowMore = diff !== null && diff.ok && (diff.truncated ? diff.limit < MAX_PATCH_BYTES : linesCut && lineBudget < MAX_RENDER_LINES)

  /** Reveal more of the patch: raise the byte budget and/or the rendered line budget. */
  const showMore = useCallback(() => {
    if (selection === null || diff === null || !diff.ok) return
    if (lineBudget < MAX_RENDER_LINES) setLineBudget(Math.min(lineBudget + MAX_DIFF_LINES, MAX_RENDER_LINES))
    if (diff.truncated && diff.limit < MAX_PATCH_BYTES) {
      const nextBytes = Math.min(diff.limit * 2, MAX_PATCH_BYTES)
      setMoreBytes(nextBytes)
      loadDiffFor(repoRoot, selection.path, selection.staged, baseRef.current, nextBytes)
    }
  }, [diff, lineBudget, loadDiffFor, repoRoot, selection])
  const baseOptions = ['HEAD', 'HEAD~1', 'HEAD~3', ...(branchesState?.branches ?? []).filter((name) => name !== branchesState?.current)]

  const chip = (value: PanelFilter, label: string, count: number): JSX.Element => (
    <button
      key={value}
      type="button"
      className={filter === value ? C('chipActive') : C('chip')}
      aria-pressed={filter === value}
      onClick={() => setFilter(value)}
    >
      {label}<span className={C('count')}>{count}</span>
    </button>
  )

  return (
    <section className={C('panel')} aria-labelledby="dsh-git-heading" ref={sectionRef}>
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
        <div className={C('selectors')}>
          <label className={C('field')}>
            <span className={C('fieldLabel')}>{t('panel.branchLabel')}</span>
            <select
              className={C('select')}
              value={branchesState?.current ?? ''}
              onChange={(event) => switchTo(event.target.value)}
              disabled={switching || busy || branchesState === null}
            >
              {branchesState !== null && branchesState.current === null
                ? <option value="">{t('panel.detached')}</option>
                : null}
              {(branchesState?.branches ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className={C('field')}>
            <span className={C('fieldLabel')}>{t('panel.compareLabel')}</span>
            <select
              className={C('select')}
              value={base ?? ''}
              onChange={(event) => changeBase(event.target.value === '' ? null : event.target.value)}
            >
              <option value="">{t('panel.workingTree')}</option>
              {baseOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        </div>
        {switching ? <p className={C('hint')}>{t('panel.switching')}</p> : null}
        {readOnly ? <p className={C('hint')}>{`${t('panel.baseHint')} ${base ?? ''}`.trim()}</p> : null}
      </header>

      {state.kind === 'loading' ? <p className={C('hint')}>{t('panel.loading')}</p> : null}
      {state.kind === 'error' ? <p className={C('error')} role="alert">{t('panel.error')} {state.message}</p> : null}
      {state.kind === 'ready' && files.length === 0 ? <p className={C('hint')}>{t('panel.empty')}</p> : null}

      {files.length > 0 ? (
        <>
          <div className={C('filters')}>
            {readOnly ? null : (
              <span className={C('chips')} role="group" aria-label={t('panel.filterAll')}>
                {chip('all', t('panel.filterAll'), files.length)}
                {chip('staged', t('panel.filterStaged'), stagedCount)}
                {chip('worktree', t('panel.filterWorktree'), unstagedCount)}
              </span>
            )}
            <input
              type="search"
              className={C('search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('panel.searchPlaceholder')}
              aria-label={t('panel.searchPlaceholder')}
            />
          </div>

          {visibleFiles.length === 0 ? <p className={C('hint')}>{t('panel.noMatch')}</p> : null}

          <ul className={C('list')} aria-label={t('panel.heading')} onKeyDown={onListKeyDown}>
            {visibleFiles.map((file) => {
              const active = selection !== null && selection.path === file.path
              return (
                <li key={`${file.path}:${String(file.untracked)}`}>
                  <button
                    type="button"
                    ref={(element) => {
                      if (element === null) rowRefs.current.delete(file.path)
                      else rowRefs.current.set(file.path, element)
                    }}
                    className={active ? C('rowActive') : C('row')}
                    onClick={() => selectSide(file, readOnly ? false : active && selection !== null ? selection.staged : defaultSide(file))}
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
        </>
      ) : null}

      {selection !== null ? (
        <div className={C('diff')}>
          <div className={C('diffHead')}>
            <span className={C('diffPath')}>{selection.path}</span>
            {bothSides && selectedFile !== undefined ? (
              <span className={C('sideSwitch')} role="group" aria-label={`${t('panel.worktree')} / ${t('panel.staged')}`}>
                <button
                  type="button"
                  className={selection.staged ? C('side') : C('sideActive')}
                  aria-pressed={!selection.staged}
                  onClick={() => selectSide(selectedFile, false)}
                  disabled={busy}
                >
                  {t('panel.worktree')}
                </button>
                <button
                  type="button"
                  className={selection.staged ? C('sideActive') : C('side')}
                  aria-pressed={selection.staged}
                  onClick={() => selectSide(selectedFile, true)}
                  disabled={busy}
                >
                  {t('panel.staged')}
                </button>
              </span>
            ) : (
              <span className={C('tag')}>{readOnly ? base ?? t('panel.worktree') : selection.staged ? t('panel.staged') : t('panel.worktree')}</span>
            )}
            <span className={C('spacer')} />
            {canDiscard ? (
              <button
                type="button"
                className={confirmDiscard ? C('danger') : C('action')}
                onClick={discard}
                disabled={busy}
              >
                {confirmDiscard ? t('panel.discardConfirm') : t('panel.discard')}
              </button>
            ) : null}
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
              <PatchView
                patch={diff.patch}
                maxLines={effectiveLineBudget}
                busy={busy}
                actionLabel={readOnly || diff.untracked || selectedFile === undefined ? undefined : hunkLabel}
                onHunk={stageHunk}
              />
            </pre>
          ) : null}
          {diff !== null && diff.ok && (diff.truncated || linesCut) ? (
            <div className={C('moreRow')}>
              {diff.truncated ? <span className={C('hint')}>{t('panel.truncated')}</span> : <span className={C('spacer')} />}
              {canShowMore ? (
                <button type="button" className={C('action')} onClick={showMore} disabled={busy}>{t('panel.showMore')}</button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {readOnly ? null : (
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
            disabled={busy || (!amend && (message.trim() === '' || stagedCount === 0))}
          >
            {busy ? t('panel.writing') : t('panel.commit')}
          </button>
          <label className={C('check')}>
            <input
              type="checkbox"
              checked={amend}
              onChange={(event) => setAmend(event.target.checked)}
              disabled={busy}
            />
            {t('panel.amend')}
          </label>
          <span className={C('hint')}>
            {stagedCount === 0 ? t('panel.nothingStaged') : `${String(stagedCount)} ${t('panel.stagedCount')}`}
          </span>
        </div>
        {notice === null ? null : <p className={C('notice')} role="status">{notice}</p>}
      </div>
      )}
    </section>
  )
}
