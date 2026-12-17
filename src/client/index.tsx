/**
 * Git Review — browser half.
 *
 * Registers the native right-sidebar tab, its chip title and guide entry, one `/git`
 * command, eight locales, and the handwritten Remote contribution that exposes
 * `ctx.remote.gitReview`. The repository root comes from the session's cwd, read from
 * the client `sessions` registry.
 *
 * Crash-safety rules this file follows (a bad slot registration must never fail the whole
 * client entry — see `register-slot.ts`):
 * - every slot registration goes through `registerSlot()` (explicit priority, idempotent,
 *   un-catchable-microtask-safe, disposed by `ctx.effect`);
 * - every optional surface is registered in its own `try/catch` with a logged reason, so a
 *   single failure cannot silently cancel the remaining registrations;
 * - repeated `apply()` calls on one module instance are no-ops (mount bookkeeping below),
 *   which is what a double plugin load and a hot reload both look like.
 */
import { Component, type JSX, type ReactNode } from 'react'
import { PACKAGE_NAME, TAB_ID, TAB_KIND } from '../shared'
import { DICTS, LOCALE_IDS } from './locales'
import { Panel } from './panel'
import { BranchGlyph } from './icons'
import { registerSlot, type EffectScope, type SlotsLike } from './register-slot'
import { GIT_CONTRIBUTION, commitChanges, discardPath, loadBranches, loadDiff, loadLog, loadStatus, setGitFace, stageHunkPath, stagePath, switchBranchTo, unstageHunkPath, unstagePath, type RemoteLike } from './remote'

/** Locale namespace: unique per plugin, never a built-in id. */
const NS = 'dsh-git-review'

interface LocaleLike {
  register(ns: string, locale: string, dict: Record<string, string>): () => void
  bind(ns: string): (key: string) => string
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
  effect(fn: () => (() => void) | void): unknown
  inject(deps: string[], callback: (scope: unknown) => unknown): unknown
}

/** Services this plugin needs before `apply()` runs. */
export const inject = ['slots', 'locale']

let tr = (key: string): string => DICTS.en[key] ?? key
let sidebarRightSvc: SidebarRightLike | null = null
let sessionsList: SessionsListLike | null = null
let currentSession: CurrentSessionLike | null = null

/**
 * What this module instance has mounted. `apply()` can be called twice for one instance
 * (double bundle load, HMR): the second call must not re-register anything, and each
 * cleanup below resets its own flag so a real unload followed by a load remounts.
 */
const mounted = { locale: false, sessions: false, currentSession: false, tabType: false, command: false, remote: false, remoteFace: false }
let tabTypeDisposer: (() => void) | null = null
let commandDisposer: (() => void) | null = null
let localeDisposers: (() => void)[] = []

/** Render-error boundary: one broken tab must not unmount the DSH shell. */
class SafeBoundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  componentDidCatch(error: unknown): void {
    console.error(`[${NS}] render error caught:`, error)
  }
  render(): ReactNode { return this.state.failed ? null : this.props.children }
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

/** The slot body component (stable identity: registered into `sidebar.right.pane.tab`). */
function TabBodySlot(props: never): ReactNode {
  return <SafeBoundary><TabBody {...(props as unknown as { sessionId?: string })} /></SafeBoundary>
}

/** The slot title component (registered into `sidebar.right.pane.tab.title`). */
function TabTitleSlot(props: never): ReactNode {
  return <SafeBoundary><TabTitle {...(props as unknown as TabTitleProps)} /></SafeBoundary>
}

/**
 * Register into one optional cordis service set; a missing/absent surface is logged, never
 * thrown, and never stops the following registrations.
 */
function tryInject(
  ctx: CtxLike,
  deps: string[],
  callback: (scope: unknown) => (() => void) | void,
  label: string,
): void {
  try {
    ctx.inject(deps, callback)
  } catch (error) {
    console.warn(`[${NS}] ${label} unavailable:`, String((error as Error)?.message ?? error))
  }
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
  if (locale !== undefined && !mounted.locale) {
    mounted.locale = true
    try {
      ctx.effect(() => {
        const disposers: (() => void)[] = []
        // One bad dictionary must not leave the remaining seven locales unregistered.
        for (const id of LOCALE_IDS) {
          try {
            const dispose = locale.register(NS, id, DICTS[id])
            if (typeof dispose === 'function') disposers.push(dispose)
          } catch (error) {
            console.warn(`[${NS}] locale "${id}" registration failed:`, String((error as Error)?.message ?? error))
          }
        }
        localeDisposers = disposers
        return () => {
          for (const dispose of localeDisposers) {
            try { dispose() } catch { /* owned by the locale service */ }
          }
          localeDisposers = []
          mounted.locale = false
        }
      })
      const bound = locale.bind(NS)
      tr = (key: string): string => {
        const value = bound(key)
        return value === key ? (DICTS.en[key] ?? DICTS.zh[key] ?? key) : value
      }
    } catch (error) {
      mounted.locale = false
      console.warn(`[${NS}] locale init failed, falling back to en:`, String(error))
    }
  }

  // Session registry: the tab body maps sessionId → cwd.
  if (!mounted.sessions) {
    tryInject(ctx, ['sessions'], (scope) => {
      if (mounted.sessions) return
      const sessions = (scope as unknown as { sessions?: { list: SessionsListLike } }).sessions
      if (sessions === undefined) return
      mounted.sessions = true
      sessionsList = sessions.list
      return () => {
        mounted.sessions = false
        if (sessionsList === sessions.list) sessionsList = null
      }
    }, 'session registry')
  }
  if (!mounted.currentSession) {
    tryInject(ctx, ['uiSession'], (scope) => {
      if (mounted.currentSession) return
      const uiSession = (scope as unknown as { uiSession?: { adapter?: { current?: CurrentSessionLike } } }).uiSession
      const current = uiSession?.adapter?.current
      if (current === undefined) return
      mounted.currentSession = true
      currentSession = current
      return () => {
        mounted.currentSession = false
        if (currentSession === current) currentSession = null
      }
    }, 'current-session adapter')
  }

  // Native right-sidebar tab. The tab type and the two slot entries are three independent
  // registration points: any one failing is logged and the others still register.
  tryInject(ctx, ['sidebarRight', 'sidebarRightTabs'], (scope) => {
    const services = scope as unknown as EffectScope & {
      sidebarRight?: SidebarRightLike
      sidebarRightTabs?: SidebarRightTabsLike
    }
    const nav = services.sidebarRight
    const tabs = services.sidebarRightTabs
    if (nav === undefined || tabs === undefined) return
    // A second live apply contributes nothing to this surface: the tab type, the slot
    // entries and the `openTab` handle are already owned by the first one.
    if (mounted.tabType) {
      console.warn(`[${NS}] right-sidebar tab is already mounted by this plugin; skipping the duplicate apply`)
      return
    }
    sidebarRightSvc = nav

    try {
      const dispose = tabs.register({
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
      tabTypeDisposer = typeof dispose === 'function' ? dispose : null
      mounted.tabType = true
    } catch (error) {
      // A duplicate tab type (second live plugin fiber) is not fatal: the slot entries
      // below still describe the pane body and chip.
      console.error(`[${NS}] tab type "${TAB_ID}" could not be registered (already registered?):`, error)
    }

    // keyed slots whose only occupant is this plugin, hence an explicit `priority: 0`
    // (the platform default). A negative rank is reserved for shadowing a shipped cell;
    // these two cells are ours alone, and an explicit rank keeps a second registration
    // from silently colliding with the platform's implicit `0` ranks.
    registerSlot(services, slots, {
      name: 'sidebar.right.pane.tab',
      key: TAB_ID,
      priority: 0,
      registrant: PACKAGE_NAME,
    }, TabBodySlot)
    registerSlot(services, slots, {
      name: 'sidebar.right.pane.tab.title',
      key: TAB_ID,
      priority: 0,
      registrant: PACKAGE_NAME,
    }, TabTitleSlot)

    return () => {
      if (tabTypeDisposer !== null) {
        try { tabTypeDisposer() } catch { /* owned by the tab service */ }
        tabTypeDisposer = null
      }
      mounted.tabType = false
      if (sidebarRightSvc === nav) sidebarRightSvc = null
    }
  }, 'right sidebar')

  // `/git` command.
  tryInject(ctx, ['commandUi'], (scope) => {
    const commandUi = (scope as unknown as { commandUi?: CommandUiLike }).commandUi
    if (commandUi === undefined || mounted.command) return
    try {
      const dispose = commandUi.register({
        name: 'git',
        label: () => tr('command.label'),
        description: () => tr('command.description'),
        available: () => true,
        ui: { kind: 'action', run: () => { sidebarRightSvc?.openTab?.(TAB_KIND) } },
      })
      commandDisposer = typeof dispose === 'function' ? dispose : null
      mounted.command = true
    } catch (error) {
      // A duplicate command name is a degraded surface, not a boot failure.
      console.error(`[${NS}] /git command could not be registered:`, error)
    }
    return () => {
      if (commandDisposer !== null) {
        try { commandDisposer() } catch { /* owned by the command service */ }
        commandDisposer = null
      }
      mounted.command = false
    }
  }, 'command surface')

  // Own Remote namespace.
  if (!mounted.remote) {
    tryInject(ctx, ['remote'], (scope) => {
      const scoped = scope as unknown as EffectScope & { remote?: RemoteLike }
      const remote = scoped.remote
      if (remote === undefined || typeof remote.$mount !== 'function' || mounted.remote) return
      mounted.remote = true
      let disposed = false
      let release: (() => Promise<void>) | null = null
      void remote.$mount(GIT_CONTRIBUTION).then((dispose) => {
        if (disposed) { void dispose(); return }
        release = dispose
      }).catch((error: unknown) => {
        mounted.remote = false
        console.warn(`[${NS}] remote mount failed`, String((error as Error)?.message ?? error))
      })
      scoped.effect(() => () => {
        disposed = true
        mounted.remote = false
        const dispose = release
        release = null
        if (dispose !== null) void dispose()
      })
    }, 'remote surface')
  }
  if (!mounted.remoteFace) {
    tryInject(ctx, ['remote', 'remote.gitReview'], (scope) => {
      const scoped = scope as unknown as EffectScope & { remote?: RemoteLike }
      const face = scoped.remote?.gitReview
      if (face === undefined || mounted.remoteFace) return
      mounted.remoteFace = true
      setGitFace(face)
      scoped.effect(() => () => {
        mounted.remoteFace = false
        setGitFace(null)
      })
    }, 'remote gitReview face')
  }
}
