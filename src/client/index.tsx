/**
 * Git Review — browser half.
 *
 * Registers the native right-sidebar tab, its chip title and guide entry, one `/git`
 * command, eight locales, and the handwritten Remote contribution that exposes
 * `ctx.remote.gitReview`. The repository root comes from the session's cwd, read from
 * the client `sessions` registry.
 */
import { Component, type JSX, type ReactNode } from 'react'
import { PACKAGE_NAME, TAB_ID, TAB_KIND } from '../shared'
import { DICTS, LOCALE_IDS } from './locales'
import { Panel } from './panel'
import { GIT_CONTRIBUTION, commitChanges, discardPath, loadBranches, loadDiff, loadLog, loadStatus, setGitFace, stageHunkPath, stagePath, switchBranchTo, unstageHunkPath, unstagePath, type RemoteLike } from './remote'

/** Locale namespace: unique per plugin, never a built-in id. */
const NS = 'dsh-git-review'

interface LocaleLike {
  register(ns: string, locale: string, dict: Record<string, string>): () => void
  bind(ns: string): (key: string) => string
}

interface SlotsLike {
  inject(name: string, fn: () => unknown): unknown
  register(
    options: { name: string; id?: string; key?: string; order?: number; label?: string | (() => string) },
    component: (props: never) => ReactNode,
  ): unknown
}

interface SidebarRightLike {
  openTab?(kind: string, options?: unknown): void
}

interface SidebarRightTabsLike {
  register(definition: unknown): () => void
}

interface CommandUiLike {
  register(contribution: {
    name: string
    label?: () => string
    description?: () => string
    available(session: { sessionId: string }): boolean
    ui: { kind: 'action'; run(session: { sessionId: string }): void }
  }): () => void
}

interface SessionsListLike {
  getSnapshot(): { byId?: Record<string, { cwd?: string }> }
  subscribe?(fn: () => void): () => void
}

interface CurrentSessionLike {
  getSnapshot?(): { key?: string }
}

interface CtxLike {
  get(name: string): unknown
  effect(fn: () => () => void): void
  inject(deps: string[], callback: (scope: unknown) => unknown): unknown
}

/** Services this plugin needs before `apply()` runs. */
export const inject = ['slots', 'locale']

let tr = (key: string): string => DICTS.en[key] ?? key
let sidebarRightSvc: SidebarRightLike | null = null
let sessionsList: SessionsListLike | null = null
let currentSession: CurrentSessionLike | null = null

/** Render-error boundary: one broken tab must not unmount the DSH shell. */
class SafeBoundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  componentDidCatch(error: unknown): void {
    console.error(`[${NS}] render error caught:`, error)
  }
  render(): ReactNode { return this.state.failed ? null : this.props.children }
}

/** Sidebar chip / guide icon, drawn inline. */
function BranchGlyph({ size = 16, className }: { size?: number; className?: string }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round">
      <circle cx="5" cy="4" r="1.6" />
      <circle cx="5" cy="12" r="1.6" />
      <circle cx="11.5" cy="8" r="1.6" />
      <path d="M5 5.6v4.8M11.5 9.6V8H6.6" />
    </svg>
  )
}

interface TabTitleProps {
  useTabInfo?: () => { tab: { title: string } }
}

/** Chip title for the tab strip. */
function TabTitle({ useTabInfo }: TabTitleProps): JSX.Element {
  const title = useTabInfo?.().tab.title ?? tr('tab.title')
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><BranchGlyph size={13} /><span>{title}</span></span>
}

/** Resolve the working directory for a session. */
function resolveRoot(sessionId?: string): string | null {
  const id = sessionId ?? currentSession?.getSnapshot?.()?.key
  if (id === undefined || sessionsList === null) return null
  const snapshot = sessionsList.getSnapshot()
  const cwd = snapshot.byId?.[id]?.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : null
}

/** The tab body: binds the panel to this session's working directory. */
function TabBody({ sessionId }: { sessionId?: string }): JSX.Element {
  const root = resolveRoot(sessionId)
  if (root === null) return <p style={{ padding: 16, opacity: 0.7 }}>{tr('panel.noSession')}</p>
  return (
    <Panel
      key={root}
      t={tr}
      root={root}
      loadStatus={(base) => loadStatus(root, sessionId, base ?? undefined)}
      loadDiff={(repoRoot, path, staged, base) => loadDiff({
        root: repoRoot,
        path,
        staged,
        ...(base === null ? {} : { base }),
        ...(sessionId === undefined ? {} : { sessionId }),
      })}
      loadBranches={() => loadBranches(root, sessionId)}
      loadLog={() => loadLog(root, 10, sessionId)}
      actions={{
        stage: (repoRoot, path) => stagePath(repoRoot, path, sessionId),
        unstage: (repoRoot, path) => unstagePath(repoRoot, path, sessionId),
        stageHunk: (repoRoot, path, index, digest) => stageHunkPath(repoRoot, path, index, digest, sessionId),
        unstageHunk: (repoRoot, path, index, digest) => unstageHunkPath(repoRoot, path, index, digest, sessionId),
        discard: (repoRoot, path) => discardPath(repoRoot, path, sessionId),
        commit: (repoRoot, message, amend) => commitChanges(repoRoot, message, sessionId, amend),
        switchBranch: (name) => switchBranchTo(root, name, sessionId),
      }}
    />
  )
}

/**
 * Mount the plugin into a client context.
 * @param ctx - plugin context from the loader.
 */
export function apply(ctx: CtxLike): void {
  try {
    applyImpl(ctx)
  } catch (error) {
    console.error(`[${NS}] apply failed (plugin degraded, DSH unaffected):`, error)
  }
}

function applyImpl(ctx: CtxLike): void {
  const slots = ctx.get('slots') as SlotsLike | undefined
  if (slots === undefined) return

  const locale = ctx.get('locale') as LocaleLike | undefined
  if (locale !== undefined) {
    try {
      ctx.effect(() => {
        const disposers = LOCALE_IDS.map((id) => locale.register(NS, id, DICTS[id]))
        return () => { for (const dispose of disposers) { try { dispose() } catch { /* owned by the locale service */ } } }
      })
      const bound = locale.bind(NS)
      tr = (key: string): string => {
        const value = bound(key)
        return value === key ? (DICTS.en[key] ?? DICTS.zh[key] ?? key) : value
      }
    } catch (error) {
      console.warn(`[${NS}] locale init failed, falling back to en:`, String(error))
    }
  }

  // Session registry: the tab body maps sessionId → cwd.
  try {
    ctx.inject(['sessions'], (scope) => {
      const sessions = (scope as unknown as { sessions?: { list: SessionsListLike } }).sessions
      if (sessions === undefined) return
      sessionsList = sessions.list
      return () => { if (sessionsList === sessions.list) sessionsList = null }
    })
    ctx.inject(['uiSession'], (scope) => {
      const uiSession = (scope as unknown as { uiSession?: { adapter?: { current?: CurrentSessionLike } } }).uiSession
      const current = uiSession?.adapter?.current
      if (current === undefined) return
      currentSession = current
      return () => { if (currentSession === current) currentSession = null }
    })
  } catch {
    // No session registry: the panel reports "no session working directory".
  }

  // Native right-sidebar tab.
  try {
    ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
      const services = scope as unknown as { sidebarRight?: SidebarRightLike; sidebarRightTabs?: SidebarRightTabsLike }
      const nav = services.sidebarRight
      const tabs = services.sidebarRightTabs
      if (nav === undefined || tabs === undefined) return
      sidebarRightSvc = nav
      const disposeType = tabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        priority: 'extension',
        keepMounted: true,
        title: () => tr('tab.title'),
        guide: [{
          id: 'git-review',
          order: 30,
          title: () => tr('guide.title'),
          description: () => tr('guide.description'),
          icon: BranchGlyph,
        }],
      })
      const disposeBody = slots.inject('sidebar.right.pane.tab', () => slots.register(
        { name: 'sidebar.right.pane.tab', key: TAB_ID },
        (props: never) => <SafeBoundary><TabBody {...(props as unknown as { sessionId?: string })} /></SafeBoundary>,
      )) as (() => void) | undefined
      const disposeTitle = slots.inject('sidebar.right.pane.tab.title', () => slots.register(
        { name: 'sidebar.right.pane.tab.title', key: TAB_ID },
        (props: never) => <SafeBoundary><TabTitle {...(props as unknown as TabTitleProps)} /></SafeBoundary>,
      )) as (() => void) | undefined
      return () => {
        try { disposeBody?.() } catch { /* already reclaimed */ }
        try { disposeTitle?.() } catch { /* already reclaimed */ }
        disposeType()
        if (sidebarRightSvc === nav) sidebarRightSvc = null
      }
    })
  } catch {
    // Older composition without the right sidebar.
  }

  // `/git` command.
  try {
    ctx.inject(['commandUi'], (scope) => {
      const commandUi = (scope as unknown as { commandUi?: CommandUiLike }).commandUi
      if (commandUi === undefined) return
      return commandUi.register({
        name: 'git',
        label: () => tr('command.label'),
        description: () => tr('command.description'),
        available: () => true,
        ui: { kind: 'action', run: () => { sidebarRightSvc?.openTab?.(TAB_KIND) } },
      })
    })
  } catch {
    // No command surface: the guide page still opens the tab.
  }

  // Own Remote namespace.
  try {
    ctx.inject(['remote'], (scope) => {
      const scoped = scope as unknown as { remote?: RemoteLike; effect(fn: () => () => void): void }
      const remote = scoped.remote
      if (remote === undefined || typeof remote.$mount !== 'function') return
      let disposed = false
      let release: (() => Promise<void>) | null = null
      void remote.$mount(GIT_CONTRIBUTION).then((dispose) => {
        if (disposed) { void dispose(); return }
        release = dispose
      }).catch((error: unknown) => {
        console.warn(`[${NS}] remote mount failed`, String((error as Error)?.message ?? error))
      })
      scoped.effect(() => () => {
        disposed = true
        const dispose = release
        release = null
        if (dispose !== null) void dispose()
      })
    })
    ctx.inject(['remote', 'remote.gitReview'], (scope) => {
      const scoped = scope as unknown as { remote?: RemoteLike; effect(fn: () => () => void): void }
      const face = scoped.remote?.gitReview
      if (face === undefined) return
      setGitFace(face)
      scoped.effect(() => () => setGitFace(null))
    })
  } catch {
    // No Remote surface: loaders report `no-remote` instead of throwing.
  }
}
