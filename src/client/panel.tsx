/**
 * The review panel: changed files, the selected unified diff, and the writes a reviewer
 * needs — stage/unstage a file or a single hunk, discard, commit. Platform-shaped
 * concerns stay in `index.tsx`; this component takes injected loaders so it can be
 * rendered in a DOM test.
 *
 * The list is filterable and keyboard-navigable, and it re-reads the repository every
 * few seconds while the tab is visible, so a review does not go stale behind an edit
 * made in another window.
 *
 * The surface follows the Host's own file-diff and changed-file components: 12 px UI
 * text, 0.5 px hairlines, 8 px radii, tinted status badges, dual line-number gutters and
 * full-bleed add/remove tints. Colours are alias tokens only.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent } from 'react'
import styles from './panel.module.css'
import type { BranchesOutcome, DiffOutcome, LogOutcome, StatusOutcome, WriteOutcome } from './remote'
import { hunkDigest, hunkPatch, type GitFileChange, type GitStatus, type LogEntry } from '../shared'
import { diffRows, diffStats, fileTone, type DiffRow } from './diff'
import { INITIAL_POLL, LIVE_FAST_MS, nextPoll, setPollOpen, wakePoll, type PollOutcome, type PollState } from './live'
import { BranchGlyph, CheckIcon, ChevronDownIcon, CloseIcon, DiffIcon, HistoryIcon, RefreshIcon, SearchIcon, WarningIcon, WrapIcon } from './icons'

/** Resolve a CSS-module class name, falling back to the literal key. */
const C = (key: string): string => styles[key] ?? key

/** Maximum diff lines rendered at once; the rest is summarized. */
const MAX_DIFF_LINES = 2_000

/** Upper bound on rendered diff lines, however often the user asks for more. */
const MAX_RENDER_LINES = 20_000

/** Hard ceiling for a client-requested patch budget (the Host's stdout cap). */
const MAX_PATCH_BYTES = 4 * 1024 * 1024

/** How long a successful notice stays on screen before it clears itself. */
const NOTICE_MS = 5_000

/** Where the Star prompt sends a reviewer; a plain link, so it never touches the Remote. */
const STAR_URL = 'https://github.com/Jiyr0119/dsh-git-review'

/** One file row plus its 1 px gap; the list height is a whole number of these. */
const LIST_ROW_PX = 29

/** Rows shown before the file list scrolls, so a big changeset still leaves the diff room. */
const LIST_MAX_ROWS = 7

/** One screen-reader announcement; the sequence number forces a replay of equal text. */
interface Announcement {
  readonly text: string
  readonly seq: number
}

/** Write actions handed to the panel. */
export interface PanelActions {
  /** Move one path into the index. */
  readonly stage: (root: string, path: string) => Promise<WriteOutcome>
  /** Move one path back out of the index. */
  readonly unstage: (root: string, path: string) => Promise<WriteOutcome>
  /** Move one hunk of the worktree diff into the index; `digest` proves it was displayed. */
  readonly stageHunk: (root: string, path: string, index: number, digest: string) => Promise<WriteOutcome>
  /** Take one hunk of the staged diff back out of the index; `digest` proves it was displayed. */
  readonly unstageHunk: (root: string, path: string, index: number, digest: string) => Promise<WriteOutcome>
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
  /** Load the newest commit headlines (amend context and the history list). */
  readonly loadLog: () => Promise<LogOutcome>
  /** Write actions. */
  readonly actions: PanelActions
}

type StatusState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string; readonly code?: string }
  | { readonly kind: 'ready'; readonly status: StatusOutcome & { ok: true } }

/** Which side of the index the selection shows. */
interface Selection {
  readonly path: string
  readonly staged: boolean
}

/** Which slice of the change list is on screen. */
export type PanelFilter = 'all' | 'staged' | 'worktree'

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

/** An unmerged path (both sides `U`): `git apply --cached` cannot touch its combined diff. */
function isConflicted(file: GitFileChange): boolean {
  return file.index === 'U' || file.worktree === 'U'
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
    status.head ?? '',
    String(status.ahead),
    String(status.behind),
    ...status.files.map((file) => `${file.index}${file.worktree}${file.untracked ? '?' : ''}:${file.path}`),
  ].join('|')
}

/** Do two diff outcomes describe the same patch? Used to skip a needless re-render. */
function sameDiff(previous: DiffOutcome | null, next: DiffOutcome): boolean {
  if (previous === null) return false
  if (previous.ok && next.ok) {
    return previous.patch === next.patch
      && previous.truncated === next.truncated
      && previous.untracked === next.untracked
      && previous.limit === next.limit
  }
  if (!previous.ok && !next.ok) return previous.code === next.code && previous.error === next.error
  return false
}

/** Props for the patch body. */
interface PatchViewProps {
  readonly patch: string
  readonly rows: readonly DiffRow[]
  /** Hunk button label; `undefined` hides the buttons (untracked or no side to act on). */
  readonly actionLabel?: string
  readonly busy: boolean
  readonly onHunk: (index: number, digest: string) => void
}

/** Render a unified diff, one hunk at a time, with an optional per-hunk action. */
function PatchView({ patch, rows, actionLabel, busy, onHunk }: PatchViewProps): JSX.Element {
  const hunkCount = useMemo(() => rows.filter((row) => row.kind === 'hunk').length, [rows])

  return (
    <div className={C('patchBody')}>
      {rows.map((row, at) => {
        if (row.kind === 'hunk') {
          return (
            <div key={`hunk:${String(row.index)}`} className={C('hunkHead')}>
              <code className={C('hunkText')} title={row.text}>{row.text}</code>
              {actionLabel === undefined ? null : (
                <button
                  type="button"
                  className={C('hunkButton')}
                  data-hunk-index={row.index}
                  aria-label={`${actionLabel} ${String(row.index + 1)}/${String(hunkCount)}`}
                  onClick={() => onHunk(row.index, hunkDigest(hunkPatch(patch, row.index)))}
                  disabled={busy}
                >
                  {actionLabel}
                </button>
              )}
            </div>
          )
        }
        if (row.kind === 'meta') {
          return <div key={`meta:${String(at)}`} className={C('metaLine')}>{row.text}</div>
        }
        const className = row.kind === 'add'
          ? C('lineAdd')
          : row.kind === 'del'
            ? C('lineDel')
            : row.kind === 'marker'
              ? C('lineMarker')
              : C('lineContext')
        return (
          <div key={`line:${String(at)}`} className={className}>
            <span className={C('num')} aria-hidden="true">{row.oldNumber === null ? '' : String(row.oldNumber)}</span>
            <span className={C('num')} aria-hidden="true">{row.newNumber === null ? '' : String(row.newNumber)}</span>
            {/* Sign and content stay one text node: the row's readable text is the
                original patch line. */}
            <span className={C('lineText')}>{row.sign}{row.content}</span>
          </div>
        )
      })}
    </div>
  )
}

/**
 * Render the Git review panel.
 * @param props - localization, root, loaders and write actions.
 */
export function Panel({ t, root, loadStatus, loadDiff, loadBranches, loadLog, actions }: PanelProps): JSX.Element {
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
  const [amendPrefilled, setAmendPrefilled] = useState<string | null>(null)
  const [commits, setCommits] = useState<readonly LogEntry[] | null>(null)
  const [noticeKind, setNoticeKind] = useState<'ok' | 'error'>('ok')
  const [refreshing, setRefreshing] = useState(false)
  const [statusStale, setStatusStale] = useState(false)
  const [diffStale, setDiffStale] = useState(false)
  const [moreBytes, setMoreBytes] = useState<number | undefined>(undefined)
  const [lineBudget, setLineBudget] = useState(MAX_DIFF_LINES)
  const [wrap, setWrap] = useState(false)
  const [announcement, setAnnouncement] = useState<Announcement>({ text: '', seq: 0 })

  // Mirrors for callbacks that must not re-create on every render: the selection, the
  // busy flag, the last status, plus a ticket that drops a slow diff response for a
  // row the user already left, and whether this panel is actually on screen.
  const selectionRef = useRef<Selection | null>(null)
  const baseRef = useRef<string | null>(null)
  const diffTicket = useRef(0)
  const busyRef = useRef(false)
  const stateRef = useRef<StatusState>(state)
  const visibleRef = useRef(true)
  const focusedRef = useRef(true)
  const sectionRef = useRef<HTMLElement | null>(null)
  const patchRef = useRef<HTMLPreElement | null>(null)
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())
  const searchRef = useRef<HTMLInputElement | null>(null)
  // The "show more" budget and the hunk whose button keeps focus across a write.
  const moreBytesRef = useRef<number | undefined>(undefined)
  const restoreFocusRef = useRef<number | null>(null)
  // Polls are single-flight and numbered: a slow `git status` must not stack, and a
  // response that arrives after a newer request must not overwrite it.
  const pollInFlight = useRef(false)
  const statusTicket = useRef(0)
  // The live cadence (fast vs. backed-off) and the one timer that owns it. Kicks and
  // wakes are funnelled through this ref so the polling effect can be created once.
  const liveRef = useRef<PollState>(INITIAL_POLL)
  const pollRef = useRef<{ kick: () => void, wake: () => void }>({ kick: () => {}, wake: () => {} })

  // Layout effects keep these mirrors current before any event handler can run after
  // the commit (a passive effect can still be pending when a fast refresh is clicked).
  useLayoutEffect(() => { stateRef.current = state }, [state])
  useLayoutEffect(() => { busyRef.current = busy }, [busy])

  /**
   * Speak one update through the persistent live region.
   *
   * The text alone is not enough: two background changes can have the same file count
   * ("Change list updated: 2") while the files themselves differ (A→B). Bumping a
   * sequence number replaces the live node, so a screen reader replays the equal string
   * instead of dropping it as an unchanged text node.
   */
  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => ({ text, seq: previous.seq + 1 }))
  }, [])

  const remember = useCallback((next: Selection | null) => {
    const opened = selectionRef.current === null && next !== null
    selectionRef.current = next
    setSelection(next)
    if (next === null) setDiff(null)
    // An open diff keeps the fast cadence, so the patch stays fresh while it is read.
    liveRef.current = setPollOpen(liveRef.current, next !== null)
    if (opened) pollRef.current.wake()
  }, [])

  /**
   * Turn a wire failure into a sentence. The Host's own message is the fallback, so an
   * unmapped code still tells the reviewer something; git's stderr is appended only
   * when it carries the remedy (`write-failed`, `failed`).
   */
  const failureText = useCallback((code: string, message: string): string => {
    const localized = t(`error.${code.replace(/^git-review\//u, '')}`)
    if (localized === `error.${code.replace(/^git-review\//u, '')}`) return `${t('panel.error')} ${message}`
    if (code !== 'git-review/write-failed' && code !== 'git-review/failed') return localized
    const detail = (message.split('\n')[0] ?? '').trim()
    return detail === '' ? localized : `${localized} ${detail}`
  }, [t])

  /**
   * Load one diff; only the newest request may write state.
   *
   * `keep` leaves the previous patch on screen while the new one is read: the `<pre>`
   * stays mounted, so its scroll offset survives a stage/unstage instead of the reviewer
   * being thrown back to the top of the file.
   */
  const loadDiffFor = useCallback((repoRoot: string, path: string, staged: boolean, patchBase: string | null, limit?: number, keep = false) => {
    const ticket = ++diffTicket.current
    if (!keep) {
      setDiff(null)
      // The patch body is about to be replaced by the loading hint; the hint alone is
      // not announced, so say it through the live region as well.
      announce(t('panel.loadingDiff'))
    }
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
  }, [announce, loadDiff, t])

  /**
   * Re-read the open patch without a loading flash. A background tick for an unchanged
   * status still revalidates the file, because an edit inside an already-modified file
   * keeps its status letters; if the text did not change the previous object is kept, so
   * scroll position and focus survive.
   */
  const revalidateDiff = useCallback((repoRoot: string, path: string, staged: boolean, patchBase: string | null) => {
    const ticket = ++diffTicket.current
    void loadDiff(repoRoot, path, staged, patchBase, moreBytesRef.current).then((result) => {
      if (ticket !== diffTicket.current) return
      setDiffStale(false)
      setDiff((previous) => (sameDiff(previous, result) ? previous : result))
    }, () => {
      if (ticket !== diffTicket.current) return
      setDiffStale(true)
    })
  }, [loadDiff])

  // After a write, put focus back on the hunk button the reviewer just used (the patch
  // below it re-renders in place); fall back to the patch box when that hunk is gone.
  useEffect(() => {
    if (restoreFocusRef.current === null) return
    const target = restoreFocusRef.current
    restoreFocusRef.current = null
    const pre = patchRef.current
    const buttons = pre === null ? [] : Array.from(pre.querySelectorAll<HTMLButtonElement>('[data-hunk-index]'))
    const button = target >= 0 && buttons.length > 0 ? buttons[Math.min(target, buttons.length - 1)] : undefined
    if (button !== undefined) button.focus()
    else pre?.focus()
  }, [diff])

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

  /** Re-read the latest commits; a failure just leaves the list hidden or stale. */
  const reloadLog = useCallback(() => {
    void loadLog().then((result) => {
      if (result.ok) setCommits(result.entries)
    }, () => {
      // No history surface: amend still works, it just loses its context line.
    })
  }, [loadLog])

  useEffect(() => { reloadLog() }, [reloadLog])

  const refresh = useCallback(() => {
    const previous = stateRef.current
    const ticket = ++statusTicket.current
    // A manual refresh over a ready list must not blank it out: the list stays while the
    // button shows progress, and a failure leaves the last known files with a banner.
    if (previous.kind === 'ready') setRefreshing(true)
    else setState({ kind: 'loading' })
    const currentBase = baseRef.current
    void loadStatus(currentBase).then((result) => {
      setRefreshing(false)
      if (ticket !== statusTicket.current) return
      if (!result.ok) {
        setStatusStale(true)
        if (previous.kind !== 'ready') setState({ kind: 'error', message: result.error, code: result.code })
        return
      }
      setStatusStale(false)
      setState({ kind: 'ready', status: result })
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
      loadDiffFor(result.root, stillThere.path, staged, currentBase, moreBytesRef.current, true)
    }, (error: unknown) => {
      setRefreshing(false)
      if (ticket !== statusTicket.current) return
      setStatusStale(true)
      if (previous.kind !== 'ready') {
        setState({ kind: 'error', message: String((error as Error)?.message ?? error), code: 'local-error' })
      }
    })
  }, [loadDiffFor, loadStatus, remember])

  // Mount only: the tab body is keyed by repository root, so a root change remounts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh() }, [])

  /**
   * Re-read the status without the loading flash; only a real change re-renders.
   *
   * Resolves with what the poll found so the live cadence can react. `skipped` means the
   * list is not ready yet or another read is already in flight.
   */
  const quietRefresh = useCallback(async (): Promise<PollOutcome | 'skipped'> => {
    if (busyRef.current || pollInFlight.current) return 'skipped'
    const previous = stateRef.current
    if (previous.kind !== 'ready') return 'skipped'
    pollInFlight.current = true
    const ticket = ++statusTicket.current
    const currentBase = baseRef.current
    let result: StatusOutcome
    try {
      result = await loadStatus(currentBase)
    } catch {
      // A failed poll keeps the last known state; the next tick retries.
      pollInFlight.current = false
      if (ticket !== statusTicket.current) return 'skipped'
      setStatusStale(true)
      return 'failed'
    }
    pollInFlight.current = false
    if (ticket !== statusTicket.current) return 'skipped'
    if (!result.ok) {
      setStatusStale(true)
      return 'failed'
    }
    setStatusStale(false)
    const changed = statusSignature(result.status) !== statusSignature(previous.status.status)
    if (changed) {
      setState({ kind: 'ready', status: result })
      // A background update is otherwise silent in a screen reader. Equal counts are
      // possible while the file set changed (A leaves, B arrives), so the sequence
      // number in `announce` is what makes the repeated text audible.
      announce(`${t('panel.updated')} ${String(result.status.files.length)}`)
      // A different branch means HEAD moved outside the panel: the selector is stale.
      if (result.status.branch !== previous.status.status.branch) reloadBranches()
      // A new commit on the same branch changes what amend would rewrite.
      if (result.status.head !== previous.status.status.head) {
        reloadBranches()
        reloadLog()
      }
    }
    const current = selectionRef.current
    if (current !== null) {
      const stillThere = result.status.files.find((file) => file.path === current.path)
      if (stillThere === undefined) {
        remember(null)
      } else {
        const staged = currentBase === null ? sideAfterWrite(stillThere, current.staged) : false
        if (staged !== current.staged) remember({ path: stillThere.path, staged })
        if (changed) loadDiffFor(result.root, stillThere.path, staged, currentBase, moreBytesRef.current, true)
        else revalidateDiff(result.root, stillThere.path, staged, currentBase)
      }
    }
    return changed ? 'changed' : 'quiet'
  }, [announce, loadDiffFor, loadStatus, revalidateDiff, reloadBranches, reloadLog, remember, t])

  // The polling loop below is created once; this ref keeps it pointed at the latest
  // quietRefresh instead of restarting the timer whenever a prop callback changes.
  const quietRefreshRef = useRef(quietRefresh)
  useEffect(() => { quietRefreshRef.current = quietRefresh }, [quietRefresh])

  // One chained timer owns the live cadence. A quiet list with nothing open slows down;
  // a change, a failure, window focus or the tab becoming visible snaps back to fast.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const clear = (): void => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }
    const run = async (kicked: boolean): Promise<void> => {
      if (stopped) return
      // Nothing to do while the tab is hidden or scrolled out of the sidebar.
      if (document.visibilityState !== 'visible' || !visibleRef.current) return
      if (kicked) liveRef.current = wakePoll(liveRef.current)
      const outcome = await quietRefreshRef.current()
      if (stopped) return
      // Became hidden or scrolled away while the read was in flight: do not arm a timer
      // that would only no-op. The visibility/observer handlers kick when it matters.
      if (document.visibilityState !== 'visible' || !visibleRef.current) return
      const next = outcome === 'skipped'
        ? { state: liveRef.current, delay: LIVE_FAST_MS }
        : nextPoll(liveRef.current, outcome)
      liveRef.current = next.state
      // The idle 20 s cadence belongs to a tab nobody is looking at. While the window is
      // focused and the panel visible, keep the fast cadence so an agent editing files in
      // the same window never leaves the reviewer staring at a stale list. A failure is
      // different: its retry ladder (4s → 20s → 60s) is a real backoff and is never capped.
      const idle = next.state.failures === 0
      arm(focusedRef.current && idle ? Math.min(next.delay, LIVE_FAST_MS) : next.delay)
    }
    const arm = (delay: number): void => {
      clear()
      if (stopped) return
      timer = setTimeout(() => {
        timer = null
        void run(false)
      }, delay)
    }
    const kick = (): void => { clear(); void run(true) }
    pollRef.current = {
      kick,
      wake: (): void => {
        liveRef.current = wakePoll(liveRef.current)
        // Only speed up an existing schedule; do not start one while paused.
        if (timer !== null) arm(LIVE_FAST_MS)
      },
    }
    arm(LIVE_FAST_MS)

    // A focused window is a cheap "is this still true?" moment, and so is coming back to
    // a tab that was hidden (it was not polled in the meantime): check immediately.
    focusedRef.current = typeof document.hasFocus === 'function' ? document.hasFocus() : true
    const onFocus = (): void => {
      focusedRef.current = true
      kick()
    }
    const onBlur = (): void => { focusedRef.current = false }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') kick()
      else clear()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clear()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      pollRef.current = { kick: () => {}, wake: () => {} }
    }
  }, [])

  /** Manual retry from the stale banner: reset the backoff and read immediately. */
  const retryStale = useCallback(() => {
    liveRef.current = wakePoll(liveRef.current)
    pollRef.current.kick()
  }, [])

  useEffect(() => {
    const element = sectionRef.current
    if (element === null || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      const wasVisible = visibleRef.current
      visibleRef.current = entries.some((entry) => entry.isIntersecting)
      // Scrolled back into the sidebar: check right away rather than waiting a round.
      if (!wasVisible && visibleRef.current) pollRef.current.kick()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Branch switches are async and the hint is the only visual feedback; announce it.
  useEffect(() => {
    if (switching) announce(t('panel.switching'))
  }, [announce, switching, t])

  // A success notice is transient; an error stays until the next action explains it.
  useEffect(() => {
    if (notice === null || noticeKind !== 'ok') return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice, noticeKind])

  /**
   * Put the amend switch back to its default. A subject the panel filled in is removed
   * again, so the next ordinary commit does not silently reuse it.
   */
  const resetAmend = useCallback(() => {
    setAmend(false)
    setMessage((current) => (amendPrefilled !== null && current === amendPrefilled ? '' : current))
    setAmendPrefilled(null)
  }, [amendPrefilled])

  /**
   * Flip the amend switch. Turning it on with an empty box prefills the previous
   * subject, which is what `git commit --amend` would show; a draft the reviewer typed
   * is never overwritten.
   */
  const toggleAmend = useCallback((checked: boolean) => {
    setAmend(checked)
    if (!checked) {
      setMessage((current) => (amendPrefilled !== null && current === amendPrefilled ? '' : current))
      setAmendPrefilled(null)
      return
    }
    const latest = commits?.[0]
    if (latest !== undefined && message.trim() === '') {
      setMessage(latest.subject)
      setAmendPrefilled(latest.subject)
    }
  }, [amendPrefilled, commits, message])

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
        setNoticeKind('error')
        setNotice(failureText(result.code, result.error))
        return
      }
      setBranchesState((previous) => (previous === null ? previous : { ...previous, current: name, detached: false }))
      reloadBranches()
      resetAmend()
      baseRef.current = null
      setBase(null)
      remember(null)
      reloadLog()
      refresh()
    }, (error: unknown) => {
      setSwitching(false)
      setNoticeKind('error')
      setNotice(failureText('local-error', String((error as Error)?.message ?? error)))
    })
  }, [actions, failureText, refresh, reloadBranches, reloadLog, remember, resetAmend, switching])

  const files = state.kind === 'ready' ? state.status.status.files : []
  const repoRoot = state.kind === 'ready' ? state.status.root : root
  const branch = state.kind === 'ready' ? state.status.status.branch : null
  const ahead = state.kind === 'ready' ? state.status.status.ahead : 0
  const behind = state.kind === 'ready' ? state.status.status.behind : 0
  const stagedCount = files.filter((file) => hasIndexChange(file)).length
  const unstagedCount = files.filter((file) => hasWorktreeChange(file)).length
  // Name the blocked commit's missing prerequisite through aria-describedby: the
  // disabled button alone gives a screen-reader user no reason it cannot be pressed.
  const commitHint = busy || amend ? null : stagedCount === 0 ? 'staged' : message.trim() === '' ? 'message' : null
  const normalizedQuery = query.trim().toLowerCase()
  const visibleFiles = files.filter((file) => matchesFilter(file, filter)
    && (normalizedQuery === '' || file.path.toLowerCase().includes(normalizedQuery)))
  // A whole number of rows: the list never cuts a file in half at its scroll edge.
  const listHeight = Math.max(
    LIST_ROW_PX + 1,
    Math.min(visibleFiles.length * LIST_ROW_PX + 2, LIST_MAX_ROWS * LIST_ROW_PX + 2),
  )
  const selectedFile = selection === null ? undefined : files.find((file) => file.path === selection.path)
  const hiddenUntracked = state.kind === 'ready' ? (state.status.hiddenUntracked ?? 0) : 0
  const latestCommit = commits === null ? null : (commits[0] ?? null)
  const metaText = branch === null
    ? root
    : `${branch}${ahead > 0 ? ` ↑${String(ahead)}` : ''}${behind > 0 ? ` ↓${String(behind)}` : ''}`

  /** Fold a write result back into the list state and re-read the open file. */
  const applyWrite = useCallback((result: WriteOutcome, done?: string) => {
    setBusy(false)
    if (!result.ok) {
      setNoticeKind('error')
      setNotice(failureText(result.code, result.error))
      // A stale hunk is recoverable: re-read the patch so the next click is against
      // what is actually on disk. The message tells the reviewer it changed.
      if (result.code === 'git-review/stale-hunk') {
        const current = selectionRef.current
        const previous = stateRef.current
        if (current !== null && previous.kind === 'ready') {
          loadDiffFor(previous.status.root, current.path, current.staged, baseRef.current, moreBytesRef.current)
        }
      }
      return
    }
    setState({ kind: 'ready', status: { ok: true, root: result.root, status: result.status } })
    setNoticeKind('ok')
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
    loadDiffFor(result.root, stillThere.path, staged, baseRef.current, moreBytesRef.current, true)
  }, [failureText, loadDiffFor, remember])

  const selectSide = useCallback((file: GitFileChange, staged: boolean) => {
    if (state.kind !== 'ready') return
    const next = { path: file.path, staged }
    remember(next)
    setNotice(null)
    setConfirmDiscard(false)
    setMoreBytes(undefined)
    moreBytesRef.current = undefined
    setLineBudget(MAX_DIFF_LINES)
    loadDiffFor(state.status.root, file.path, staged, baseRef.current)
  }, [loadDiffFor, remember, state])

  /** Run one write action with the shared busy/notice handling. */
  const runWrite = useCallback((action: () => Promise<WriteOutcome>) => {
    setBusy(true)
    setNotice(null)
    void action().then((result) => applyWrite(result), (error: unknown) => {
      setBusy(false)
      setNoticeKind('error')
      setNotice(failureText('local-error', String((error as Error)?.message ?? error)))
    })
  }, [applyWrite, failureText])

  const stage = useCallback(() => {
    if (selectedFile === undefined || busy) return
    restoreFocusRef.current = -1
    runWrite(() => actions.stage(repoRoot, selectedFile.path))
  }, [actions, busy, repoRoot, runWrite, selectedFile])

  const unstage = useCallback(() => {
    if (selectedFile === undefined || busy) return
    restoreFocusRef.current = -1
    runWrite(() => actions.unstage(repoRoot, selectedFile.path))
  }, [actions, busy, repoRoot, runWrite, selectedFile])

  const stageHunk = useCallback((index: number, digest: string) => {
    // The buttons are disabled while a patch reloads; the guard also covers a click that
    // was queued against the previous render.
    if (selectedFile === undefined || busy || diffLoading || selection === null) return
    restoreFocusRef.current = index
    const action = selection.staged ? actions.unstageHunk : actions.stageHunk
    runWrite(() => action(repoRoot, selectedFile.path, index, digest))
  }, [actions, busy, diffLoading, repoRoot, runWrite, selectedFile, selection])

  const discard = useCallback((event?: MouseEvent<HTMLButtonElement>) => {
    if (selectedFile === undefined || busy) return
    // A double click fires arm + confirm back to back: the second event must not count
    // as the confirmation, or one slip of the mouse loses worktree changes.
    if (event !== undefined && event.detail > 1) return
    if (!confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    restoreFocusRef.current = -1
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
        resetAmend()
        remember(null)
        reloadLog()
        applyWrite(result, `${t('panel.committed')} ${result.commit ?? ''}`.trim())
        return
      }
      applyWrite(result)
    }, (error: unknown) => {
      setBusy(false)
      setNoticeKind('error')
      setNotice(failureText('local-error', String((error as Error)?.message ?? error)))
    })
  }, [actions, amend, applyWrite, busy, failureText, message, reloadLog, remember, repoRoot, resetAmend, stagedCount, t])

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

  /** `/` focuses the filter from anywhere in the panel that is not already typing. */
  const onPanelKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target
    if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]') !== null) return
    event.preventDefault()
    searchRef.current?.focus()
  }, [])

  /** ⌘/Ctrl+Enter sends the commit without reaching for the button. */
  const onMessageKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey)) return
    event.preventDefault()
    commit()
  }, [commit])

  const clearQuery = useCallback(() => {
    setQuery('')
    searchRef.current?.focus()
  }, [])

  const readOnly = base !== null
  const canStage = !readOnly && selectedFile !== undefined && hasWorktreeChange(selectedFile)
  const canUnstage = !readOnly && selectedFile !== undefined && hasIndexChange(selectedFile)
  const canDiscard = !readOnly && selectedFile !== undefined && hasWorktreeChange(selectedFile)
  const bothSides = !readOnly && selectedFile !== undefined && hasWorktreeChange(selectedFile) && hasIndexChange(selectedFile)

  const hunkLabel = selection !== null && selection.staged ? t('panel.unstageHunk') : t('panel.stageHunk')
  const effectiveLineBudget = Math.min(lineBudget, MAX_RENDER_LINES)
  const rendered = useMemo<{ rows: DiffRow[], truncated: boolean }>(
    () => (diff !== null && diff.ok ? diffRows(diff.patch, effectiveLineBudget) : { rows: [], truncated: false }),
    [diff, effectiveLineBudget],
  )
  const stats = useMemo(
    () => (diff !== null && diff.ok ? diffStats(diff.patch) : { added: 0, removed: 0 }),
    [diff],
  )
  const linesCut = rendered.truncated
  const canShowMore = diff !== null && diff.ok && (diff.truncated ? diff.limit < MAX_PATCH_BYTES : linesCut && lineBudget < MAX_RENDER_LINES)

  /** Reveal more of the patch: raise the byte budget and/or the rendered line budget. */
  const showMore = useCallback(() => {
    if (selection === null || diff === null || !diff.ok) return
    if (lineBudget < MAX_RENDER_LINES) setLineBudget(Math.min(lineBudget + MAX_DIFF_LINES, MAX_RENDER_LINES))
    if (diff.truncated && diff.limit < MAX_PATCH_BYTES) {
      const nextBytes = Math.min(diff.limit * 2, MAX_PATCH_BYTES)
      setMoreBytes(nextBytes)
      moreBytesRef.current = nextBytes
      loadDiffFor(repoRoot, selection.path, selection.staged, baseRef.current, nextBytes)
    }
  }, [diff, lineBudget, loadDiffFor, repoRoot, selection])
  // Comparison targets: fixed revisions, the recent commits (a local read, no network)
  // and the local branches. Deduplicated by value, newest commit first.
  const baseChoices = useMemo(() => {
    const choices: { value: string, label: string }[] = [
      { value: 'HEAD', label: 'HEAD' },
      { value: 'HEAD~1', label: 'HEAD~1' },
      { value: 'HEAD~3', label: 'HEAD~3' },
    ]
    const seen = new Set(choices.map((choice) => choice.value))
    for (const entry of commits ?? []) {
      if (seen.has(entry.hash)) continue
      seen.add(entry.hash)
      choices.push({ value: entry.hash, label: `${entry.hash} ${entry.subject}` })
    }
    for (const name of (branchesState?.branches ?? []).filter((branchName) => branchName !== branchesState?.current)) {
      if (seen.has(name)) continue
      seen.add(name)
      choices.push({ value: name, label: name })
    }
    return choices
  }, [branchesState, commits])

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
    <section
      className={C('panel')}
      aria-labelledby="dsh-git-heading"
      ref={sectionRef}
      onKeyDown={onPanelKeyDown}
    >
      <header className={C('header')}>
        <div className={C('titleRow')}>
          <div className={C('titleGroup')}>
            <span className={C('titleTile')}><BranchGlyph size={15} /></span>
            <div className={C('titleText')}>
              <h2 id="dsh-git-heading" className={C('heading')}>{t('panel.heading')}</h2>
              <p className={C('meta')} title={root}>{metaText}</p>
            </div>
          </div>
          <button
            type="button"
            className={C('iconButton')}
            onClick={refresh}
            disabled={state.kind === 'loading' || refreshing}
            aria-busy={refreshing}
            aria-label={t('panel.refresh')}
            title={t('panel.refresh')}
          >
            <RefreshIcon size={15} className={refreshing ? C('spin') : undefined} />
          </button>
        </div>

        <div className={C('selectors')}>
          <label className={C('field')}>
            <span className={C('fieldLabel')}>{t('panel.branchLabel')}</span>
            <span className={C('selectWrap')}>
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
              <ChevronDownIcon size={12} className={C('selectChevron')} />
            </span>
          </label>
          <label className={C('field')}>
            <span className={C('fieldLabel')}>{t('panel.compareLabel')}</span>
            <span className={C('selectWrap')}>
              <select
                className={C('select')}
                value={base ?? ''}
                onChange={(event) => changeBase(event.target.value === '' ? null : event.target.value)}
              >
                <option value="">{t('panel.workingTree')}</option>
                {baseChoices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </select>
              <ChevronDownIcon size={12} className={C('selectChevron')} />
            </span>
          </label>
        </div>
        {switching ? <p className={C('hint')}>{t('panel.switching')}</p> : null}
      </header>

      {readOnly ? (
        <div className={C('banner')} role="status">
          <DiffIcon size={13} className={C('bannerIcon')} />
          <span className={C('bannerText')}>
            {t('panel.baseHint')} <code className={C('bannerRef')}>{base ?? ''}</code>
          </span>
          <button type="button" className={C('bannerButton')} onClick={() => changeBase(null)}>
            {t('panel.backToWorktree')}
          </button>
        </div>
      ) : null}

      {statusStale && state.kind === 'ready' ? (
        <p className={C('staleBanner')} role="status">
          <WarningIcon size={13} />
          <span>{t('panel.staleStatus')}</span>
          {/* Manual retry next to the warning: the backoff is capped at a minute, and a
              reviewer who is looking at the panel should not have to wait for it. */}
          <button type="button" className={C('bannerButton')} onClick={retryStale}>
            {t('panel.retry')}
          </button>
        </p>
      ) : null}
      {notice === null ? null : (
        <p
          className={noticeKind === 'error' ? C('noticeError') : C('notice')}
          role={noticeKind === 'error' ? 'alert' : 'status'}
        >
          {noticeKind === 'error' ? <WarningIcon size={13} /> : <CheckIcon size={13} />}
          <span>{notice}</span>
        </p>
      )}

      {latestCommit === null ? null : (
        <details className={C('history')}>
          <summary className={C('historySummary')}>
            <HistoryIcon size={13} className={C('historyIcon')} />
            <span className={C('historyLabel')}>{t('panel.history')}</span>
            <code className={C('historyHead')} title={`${latestCommit.hash} ${latestCommit.subject}`}>{latestCommit.hash}</code>
            <span className={C('historySubject')} title={latestCommit.subject}>{latestCommit.subject}</span>
            <ChevronDownIcon size={12} className={C('historyChevron')} />
          </summary>
          <ul className={C('historyList')}>
            {commits?.map((entry) => (
              <li key={entry.hash}>
                <button
                  type="button"
                  className={base === entry.hash ? C('historyItemActive') : C('historyItem')}
                  onClick={() => changeBase(entry.hash)}
                  aria-current={base === entry.hash ? 'true' : undefined}
                  title={entry.subject}
                >
                  <code className={C('historyHash')}>{entry.hash}</code>
                  <span className={C('historySubject')}>{entry.subject}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {state.kind === 'loading' ? (
        <>
          <div className={C('skeleton')} aria-hidden="true">
            <span className={C('skeletonRow')} />
            <span className={C('skeletonRow')} />
            <span className={C('skeletonRow')} />
            <span className={C('skeletonRow')} />
          </div>
          <p className={C('hint')} role="status">{t('panel.loading')}</p>
        </>
      ) : null}
      {state.kind === 'error'
        ? (
          <div className={C('errorBox')} role="alert">
            <WarningIcon size={14} className={C('errorIcon')} />
            <span className={C('bannerText')}>{failureText(state.code ?? 'local-error', state.message)}</span>
            <button type="button" className={C('bannerButton')} onClick={refresh}>{t('panel.retry')}</button>
          </div>
        )
        : null}
      {state.kind === 'ready' && files.length === 0
        ? (
          <div className={C('empty')} role="status">
            <span className={C('emptyIcon')}><CheckIcon size={16} /></span>
            <p className={C('emptyText')}>{readOnly ? `${t('panel.emptyCompare')} ${base ?? ''}`.trim() : t('panel.empty')}</p>
          </div>
        )
        : null}
      {state.kind === 'ready' && hiddenUntracked > 0
        ? <p className={C('hint')}>{`${t('panel.hiddenUntracked')} ${String(hiddenUntracked)}`}</p>
        : null}

      {files.length > 0 ? (
        <>
          <div className={C('filters')}>
            {readOnly ? null : (
              <span className={C('chips')} role="group" aria-label={t('panel.filterGroup')}>
                {chip('all', t('panel.filterAll'), files.length)}
                {chip('staged', t('panel.filterStaged'), stagedCount)}
                {chip('worktree', t('panel.filterWorktree'), unstagedCount)}
              </span>
            )}
            <span className={C('searchWrap')}>
              <SearchIcon size={13} className={C('searchIcon')} />
              <input
                ref={searchRef}
                type="search"
                className={C('search')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query !== '') {
                    event.stopPropagation()
                    clearQuery()
                  }
                }}
                placeholder={t('panel.searchPlaceholder')}
                aria-label={t('panel.searchPlaceholder')}
              />
              {query === '' ? null : (
                <button
                  type="button"
                  className={C('searchClear')}
                  onClick={clearQuery}
                  aria-label={t('panel.clearSearch')}
                  title={t('panel.clearSearch')}
                >
                  <CloseIcon size={12} />
                </button>
              )}
            </span>
          </div>

          {visibleFiles.length === 0 ? <p className={C('hint')}>{t('panel.noMatch')}</p> : null}
          {selection === null && visibleFiles.length > 0
            ? <p className={C('hint')}>{t('panel.selectHint')}</p>
            : null}

          <ul
            className={C('list')}
            style={visibleFiles.length === 0 ? undefined : { height: `${String(listHeight)}px` }}
            aria-label={t('panel.heading')}
            onKeyDown={onListKeyDown}
          >
            {visibleFiles.map((file) => {
              const active = selection !== null && selection.path === file.path
              const fullPath = file.origPath === undefined ? file.path : `${file.origPath} → ${file.path}`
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
                    title={fullPath}
                  >
                    <span className={C('badge')} data-tone={fileTone(file)} data-status={badge(file)}>{badge(file)}</span>
                    <span className={C('path')}>{fullPath}</span>
                    {isConflicted(file)
                      ? <span className={C('tag')}>{t('panel.conflict')}</span>
                      : file.untracked ? <span className={C('tag')}>{t('panel.untracked')}</span> : null}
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
            <span className={C('diffPath')} title={selection.path}>{selection.path}</span>
            {diff !== null && diff.ok && diff.patch !== '' ? (
              <span className={C('stats')}>
                <span className={C('statAdd')}>+{String(stats.added)}</span>
                <span className={C('statDel')}>−{String(stats.removed)}</span>
              </span>
            ) : null}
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
            ) : readOnly || selection.staged ? (
              <span className={C('tag')}>{readOnly ? base ?? t('panel.worktree') : selection.staged ? t('panel.staged') : t('panel.worktree')}</span>
            ) : null}
            <button
              type="button"
              className={wrap ? C('toolActive') : C('tool')}
              aria-pressed={wrap}
              aria-label={t('panel.wrap')}
              title={t('panel.wrap')}
              onClick={() => setWrap((value) => !value)}
            >
              <WrapIcon size={14} />
            </button>
            {canDiscard || canStage || canUnstage ? (
              <span className={C('diffActions')}>
                {canDiscard ? (
                  <button
                    type="button"
                    className={confirmDiscard ? C('danger') : C('action')}
                    onClick={discard}
                    onBlur={() => setConfirmDiscard(false)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape' || !confirmDiscard) return
                      event.stopPropagation()
                      setConfirmDiscard(false)
                    }}
                    aria-describedby={confirmDiscard ? 'dsh-git-discard-hint' : undefined}
                    disabled={busy}
                  >
                    {confirmDiscard ? t('panel.discardConfirm') : t('panel.discard')}
                  </button>
                ) : null}
                {canStage ? (
                  <button type="button" className={C('actionPrimary')} onClick={stage} disabled={busy}>{t('panel.stage')}</button>
                ) : null}
                {canUnstage ? (
                  <button type="button" className={C('actionPrimary')} onClick={unstage} disabled={busy}>{t('panel.unstage')}</button>
                ) : null}
              </span>
            ) : null}
            {confirmDiscard ? (
              <p id="dsh-git-discard-hint" className={C('srOnly')} role="status">
                {t('panel.discardConfirmHint')}
              </p>
            ) : null}
          </div>
          {diffStale ? <p id="dsh-git-diff-stale" className={C('hint')} role="status">{t('panel.staleDiff')}</p> : null}
          {diffLoading ? <p className={C('hint')}>{t('panel.loadingDiff')}</p> : null}
          {diff !== null && !diff.ok ? (
            <div className={C('errorBox')} role="alert">
              <WarningIcon size={14} className={C('errorIcon')} />
              <span>{failureText(diff.code, diff.error)}</span>
            </div>
          ) : null}
          {diff !== null && diff.ok && diff.untracked && diff.patch === '' ? <p className={C('hint')}>{t('panel.untrackedDiff')}</p> : null}
          {diff !== null && diff.ok && diff.patch === '' && !diff.untracked ? <p className={C('hint')}>{t('panel.noDiff')}</p> : null}
          {selectedFile !== undefined && isConflicted(selectedFile)
            ? <p className={C('hint')}>{t('panel.conflictHint')}</p>
            : null}
          {diff !== null && diff.ok && diff.patch !== '' ? (
            <pre
              className={wrap ? `${C('patch')} ${C('wrapped')}` : C('patch')}
              tabIndex={0}
              role="region"
              aria-label={t('panel.diffLabel')}
              aria-describedby={[
                diffStale ? 'dsh-git-diff-stale' : '',
                diff.truncated ? 'dsh-git-diff-truncated' : '',
              ].filter((id) => id !== '').join(' ') || undefined}
              ref={patchRef}
            >
              <PatchView
                patch={diff.patch}
                rows={rendered.rows}
                busy={busy || diffLoading}
                actionLabel={readOnly || diff.untracked || selectedFile === undefined || isConflicted(selectedFile) ? undefined : hunkLabel}
                onHunk={stageHunk}
              />
            </pre>
          ) : null}
          {diff !== null && diff.ok && (diff.truncated || linesCut) ? (
            <div className={C('moreRow')}>
              {diff.truncated ? <span id="dsh-git-diff-truncated" className={C('hint')}>{t('panel.truncated')}</span> : <span className={C('spacer')} />}
              {canShowMore ? (
                <button type="button" className={C('action')} onClick={showMore} disabled={busy}>{t('panel.showMore')}</button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Composer and Star prompt share one pinned footer: spare height collects above
          the composer, and the prompt keeps a stable spot at the bottom of the panel in
          both the working-tree and read-only comparison views. */}
      <div className={C('footer')}>
        {readOnly ? null : (
          <div className={C('commitBox')}>
            <label className={C('srOnly')} htmlFor="dsh-git-message">{t('panel.commitLabel')}</label>
            <textarea
              id="dsh-git-message"
              className={C('messageInput')}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={onMessageKeyDown}
              placeholder={t('panel.commitPlaceholder')}
              rows={2}
              maxLength={4_000}
              aria-keyshortcuts="Meta+Enter Control+Enter"
            />
            <div className={C('commitRow')}>
              <label className={C('check')}>
                <input
                  type="checkbox"
                  checked={amend}
                  onChange={(event) => toggleAmend(event.target.checked)}
                  disabled={busy}
                />
                {t('panel.amend')}
              </label>
              <span className={C('spacer')} />
              <span className={C('stagedPill')} data-empty={stagedCount === 0}>
                {stagedCount === 0 ? t('panel.nothingStaged') : `${String(stagedCount)} ${t('panel.stagedCount')}`}
              </span>
              <button
                type="button"
                className={C('commitButton')}
                onClick={commit}
                disabled={busy || (!amend && (message.trim() === '' || stagedCount === 0))}
                aria-describedby={commitHint === null ? undefined : 'dsh-git-commit-hint'}
              >
                {busy ? t('panel.writing') : t('panel.commit')}
              </button>
            </div>
            {commitHint === null ? null : (
              <p id="dsh-git-commit-hint" className={C('srOnly')}>
                {commitHint === 'message' ? t('panel.commitNeedsMessage') : t('panel.commitNeedsStaged')}
              </p>
            )}
            {amend && latestCommit !== null ? (
              <p className={C('hint')}>{`${t('panel.amendTarget')} ${latestCommit.hash} ${latestCommit.subject}`}</p>
            ) : null}
            {amend && commits !== null && latestCommit === null ? <p className={C('hint')}>{t('panel.noHistory')}</p> : null}
            {amend && message.trim() === '' ? <p className={C('hint')}>{t('panel.amendNoEdit')}</p> : null}
          </div>
        )}
        <div className={C('starSection')}>
          <div className={C('starRow')}>
            <div className={C('starInfo')}>
              <div className={C('starLabel')}>{t('star.ask')}</div>
            </div>
            <a
              className={C('starLink')}
              href={STAR_URL}
              target="_blank"
              rel="noreferrer"
            >
              {t('star.cta')}
            </a>
          </div>
        </div>
      </div>
      {/* Background updates are visual only without this: a screen reader hears the new
          count in the same words a sighted reviewer sees the list change. The keyed span
          is replaced on every announcement (`seq`), so text that did not change — e.g.
          the same file count after A→B — is replayed instead of being ignored. */}
      <div className={C('srOnly')} role="status" aria-live="polite" aria-atomic="true">
        <span key={announcement.seq}>{announcement.text}</span>
      </div>
    </section>
  )
}
