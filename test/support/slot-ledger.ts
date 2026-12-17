/**
 * A faithful, dependency-free replica of the platform slot ledger, for regression tests.
 *
 * The real ledger lives inside the DSH app bundle (`@deepseek-ai/dsh-client-ui-slots` +
 * `ui-renderer`'s `SlotRegistry`). Its behaviour the browser half must survive is small but
 * exact, so it is reproduced here instead of stubbing `inject`/`register` as no-ops:
 *
 * - a `single` registration at an occupied priority throws naming the occupant;
 * - a `keyed` registration at the same `key` **and** priority throws; a different priority
 *   shadows (both stay in the ledger);
 * - a `list` registration at the same `id` and priority throws; a different priority shadows;
 * - entries are kept sorted by ascending priority (lowest renders), ties keep registration
 *   order; `entriesOfSlot()` projects one winner per cell;
 * - `inject()` runs the callback synchronously when the slot is already declared and
 *   **throws synchronously** if the callback throws; when the slot is declared later the
 *   callback runs from the declaration listener and its failure is the platform's
 *   un-catchable `queueMicrotask(() => { throw failure })` — recorded here in
 *   `takeFailures()` instead of thrown, so a regression fails an assertion instead of
 *   killing the test worker (a real boot crash).
 *
 * Anything not listed above (scope adapters, stores, renderer wiring) is intentionally out
 * of scope: the browser half never touches it.
 */

/** Slot cardinality, same vocabulary as `SlotCore`. */
export type SlotKind = 'single' | 'keyed' | 'list' | 'hoc' | 'chain'

/** One stored registration, shaped like the platform's `StoredEntry`. */
export interface LedgerEntry {
  readonly name: string
  readonly component: unknown
  readonly options: {
    readonly key?: string
    readonly id?: string
    readonly order?: number
    readonly label?: unknown
    readonly priority?: number
    readonly registrant?: string
  }
  readonly registrant?: string
  /** `false` once disposed (the ledger's live view hides it). */
  live: boolean
}

interface LedgerRecord {
  spec?: { readonly kind: SlotKind }
  entries: LedgerEntry[]
}

/** Options a registration carries (only the fields the browser half and the ledger read). */
export interface LedgerRegisterOptions {
  readonly name: string
  readonly key?: string
  readonly id?: string
  readonly order?: number
  readonly label?: unknown
  readonly priority?: number
  readonly registrant?: string
}

const NOOP = (): void => {}

/** A disposable registration handle, as the real `register()` returns. */
export type Disposer = () => void

/**
 * The platform ledger's registration + declaration semantics.
 *
 * Declarations are explicit (`declare()`), mirroring the owner entry that declares a child
 * slot: nothing can register before the declaration, and declarations can arrive after
 * `inject()` installed its wait.
 */
export class SlotLedger {
  private readonly records = new Map<string, LedgerRecord>()
  private readonly declarationListeners = new Map<string, Set<() => void>>()
  private readonly failures: Error[] = []
  private readonly failuresByName = new Map<string, Error>()

  /** Declare a slot (what an owner entry's `children` table does at register time). */
  declare(name: string, kind: SlotKind): void {
    const record = this.record(name)
    record.spec = { kind }
    const listeners = this.declarationListeners.get(name)
    if (listeners === undefined) return
    // The real registry notifies declaration listeners synchronously inside register();
    // a listener that throws is retired and its failure rethrown from a microtask.
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        listeners.delete(listener)
        this.failures.push(error instanceof Error ? error : new Error(String(error)))
      }
    }
  }

  /** `SlotCore.spec` equivalent. */
  spec(name: string): { readonly kind: SlotKind } | undefined {
    return this.records.get(name)?.spec
  }

  /** Raw ledger view, sorted by ascending priority (lowest first), ties in registration order. */
  entries(name: string): readonly LedgerEntry[] {
    return this.records.get(name)?.entries.filter(entry => entry.live) ?? []
  }

  /** Winning entry per cell — the projection a renderer reads (lowest priority renders). */
  entriesOfSlot(name: string): readonly LedgerEntry[] {
    const spec = this.spec(name)
    if (spec === undefined) return []
    if (spec.kind === 'chain') return this.entries(name)
    const winners: LedgerEntry[] = []
    const cells = new Set<string | undefined>()
    for (const entry of this.entries(name)) {
      const cell = this.cellOf(spec.kind, entry.options)
      if (cells.has(cell)) continue
      cells.add(cell)
      winners.push(entry)
    }
    return winners
  }

  /**
   * `SlotCore.register` equivalent: same undeclared/collision throws and the same message
   * vocabulary (`already has a registration`, `already has an entry for key/id`).
   */
  register(options: LedgerRegisterOptions, component: unknown = null): Disposer {
    const record = this.records.get(options.name)
    if (record?.spec === undefined) {
      throw new Error(`slot "${options.name}" is not declared (a parent entry's children table must declare it)`)
    }
    const kind = record.spec.kind
    const priority = options.priority ?? 0
    const occupantHint = (occupant: LedgerEntry): string =>
      `at priority ${priority}${occupant.registrant !== undefined ? ` (registered by ${occupant.registrant})` : ''} — register at a different priority to shadow it (lowest renders)`

    if (kind === 'single') {
      const occupant = record.entries.find(entry => entry.live && (entry.options.priority ?? 0) === priority)
      if (occupant !== undefined) throw new Error(`single slot "${options.name}" already has a registration ${occupantHint(occupant)}`)
    } else if (kind === 'keyed' || kind === 'hoc') {
      if (options.key === undefined) throw new Error(`${kind} slot "${options.name}" requires options.key`)
      const occupant = record.entries.find(entry =>
        entry.live && entry.options.key === options.key && (entry.options.priority ?? 0) === priority)
      if (occupant !== undefined) {
        throw new Error(`keyed slot "${options.name}" already has an entry for key "${options.key}" ${occupantHint(occupant)}`)
      }
    } else if (kind === 'list') {
      if (options.id === undefined) throw new Error(`list slot "${options.name}" requires options.id`)
      const occupant = record.entries.find(entry =>
        entry.live && entry.options.id === options.id && (entry.options.priority ?? 0) === priority)
      if (occupant !== undefined) {
        throw new Error(`list slot "${options.name}" already has an entry with id "${options.id}" ${occupantHint(occupant)}`)
      }
    }

    const injected = this.failuresByName.get(options.name)
    if (injected !== undefined) {
      this.failuresByName.delete(options.name)
      throw injected
    }

    const entry: LedgerEntry = {
      name: options.name,
      component,
      options,
      ...options.registrant === undefined ? {} : { registrant: options.registrant },
      live: true,
    }
    // Stable ascending priority; list/hoc refine ties by explicit order.
    const compare = kind === 'list' || kind === 'hoc'
      ? (a: LedgerEntry, b: LedgerEntry): number =>
          ((a.options.priority ?? 0) - (b.options.priority ?? 0)) || ((a.options.order ?? 0) - (b.options.order ?? 0))
      : (a: LedgerEntry, b: LedgerEntry): number => (a.options.priority ?? 0) - (b.options.priority ?? 0)
    const next = [...record.entries, entry]
    next.sort(compare)
    record.entries = next

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      entry.live = false
      record.entries = record.entries.filter(candidate => candidate !== entry)
    }
  }

  /** Register a collision/failure for the next registration into `name` (fault injection). */
  failRegister(name: string, error: Error): void {
    this.failuresByName.set(name, error)
  }

  /** Register a raw occupant (test setup only; bypasses duplicate checks like a real owner would not). */
  seed(name: string, options: Omit<LedgerRegisterOptions, 'name'>, component: unknown = null): Disposer {
    return this.register({ name, ...options }, component)
  }

  /** Wait for a declaration that has not happened yet; `inject` uses this. */
  onDeclare(name: string, listener: () => void): Disposer {
    const listeners = this.declarationListeners.get(name) ?? new Set()
    listeners.add(listener)
    this.declarationListeners.set(name, listeners)
    return () => { listeners.delete(listener) }
  }

  /** Failures a delayed `inject` callback raised (the platform would rethrow them from a microtask). */
  takeFailures(): readonly Error[] {
    return [...this.failures]
  }

  /** Clear recorded delayed failures between scenarios. */
  clearFailures(): void {
    this.failures.length = 0
  }

  /** Record a delayed-callback failure (what `SlotRegistry.inject` rethrows from a microtask). */
  reportFailure(error: unknown): void {
    this.failures.push(error instanceof Error ? error : new Error(String(error)))
  }

  private record(name: string): LedgerRecord {
    let record = this.records.get(name)
    if (record === undefined) {
      record = { entries: [] }
      this.records.set(name, record)
    }
    return record
  }

  private cellOf(kind: SlotKind, options: Pick<LedgerRegisterOptions, 'key' | 'id'>): string | undefined {
    if (kind === 'keyed') return options.key
    if (kind === 'list') return options.id
    if (kind === 'hoc') return `${options.key ?? ''}\u0000${options.id ?? ''}`
    return undefined
  }
}

/** The platform `ctx.slots` face used by the browser half, over a {@link SlotLedger}. */
export class FakeSlots {
  /** Number of `inject()` calls, used to prove repeated apply does not re-register. */
  injectCalls = 0

  constructor(private readonly ledger: SlotLedger) {}

  spec(name: string): { readonly kind: SlotKind } | undefined {
    return this.ledger.spec(name)
  }

  entries(name: string): readonly LedgerEntry[] {
    return this.ledger.entries(name)
  }

  /**
   * `SlotRegistry.inject` equivalent: already declared → run now (a throw reaches the
   * caller); declared later → run from the declaration listener (a throw is recorded as a
   * boot-fatal failure).
   */
  inject(name: string, callback: () => Disposer | void): Disposer {
    this.injectCalls += 1
    const run = (): Disposer => {
      const handle = callback()
      return typeof handle === 'function' ? handle : NOOP
    }
    if (this.ledger.spec(name) !== undefined) return run()
    let disposeWait: Disposer = NOOP
    disposeWait = this.ledger.onDeclare(name, () => {
      disposeWait = NOOP
      try {
        run()
      } catch (error) {
        this.ledger.reportFailure(error)
      }
    })
    return () => { disposeWait() }
  }

  register(options: LedgerRegisterOptions, component: unknown): Disposer {
    return this.ledger.register(options, component)
  }
}

/** A locale service double that records registrations and can fail one id. */
export interface FakeLocale {
  register(ns: string, id: string, dict: Record<string, string>): Disposer
  bind(ns: string): (key: string) => string
  readonly registered: string[]
  readonly failOn: ReadonlySet<string>
}

/** Build a locale double; `failOn` simulates one dictionary whose registration throws. */
export function createFakeLocale(failOn: readonly string[] = []): FakeLocale {
  const registered: string[] = []
  const failing = new Set(failOn)
  return {
    registered,
    failOn: failing,
    register(_ns, id) {
      if (failing.has(id)) throw new Error(`locale "${id}" is already registered`)
      registered.push(id)
      return () => {
        const at = registered.indexOf(id)
        if (at >= 0) registered.splice(at, 1)
      }
    },
    bind: () => (key: string) => key,
  }
}

/** Services the browser half injects (`sidebarRight`, `commandUi`, `remote`, …). */
export interface FakeServices {
  sidebarRight?: { openTab(kind: string, options?: unknown): void }
  sidebarRightTabs?: { register(definition: unknown): Disposer }
  commandUi?: { register(contribution: unknown): Disposer }
  remote?: {
    $mount(contribution: unknown): Promise<Disposer>
    gitReview?: Record<string, unknown>
  }
  sessions?: { list: { getSnapshot(): { byId?: Record<string, { cwd?: string }> } } }
  uiSession?: { adapter?: { current?: { getSnapshot(): { key?: string } } } }
}

/** Counting sidebar-tab service; `failTimes` makes the next N registrations throw. */
export function createSidebarTabs(failTimes = 0): {
  register(definition: unknown): Disposer
  readonly calls: number
  readonly definitions: unknown[]
  readonly disposals: number
} {
  const definitions: unknown[] = []
  let calls = 0
  let disposals = 0
  let failures = failTimes
  return {
    get calls() { return calls },
    get disposals() { return disposals },
    definitions,
    register(definition) {
      calls += 1
      if (failures > 0) {
        failures -= 1
        throw new Error('tab type "git-review" is already registered')
      }
      definitions.push(definition)
      return () => { disposals += 1 }
    },
  }
}

/** Counting command service. */
export function createCommandUi(): {
  register(contribution: unknown): Disposer
  readonly calls: number
} {
  let calls = 0
  return {
    get calls() { return calls },
    register() {
      calls += 1
      return () => {}
    },
  }
}

/** Counting Remote service; `$mount` resolves with a disposer like the real loader. */
export function createRemote(): {
  $mount(contribution: unknown): Promise<Disposer>
  gitReview: Record<string, unknown>
  readonly mounts: number
  readonly unmounts: number
} {
  let mounts = 0
  let unmounts = 0
  return {
    get mounts() { return mounts },
    get unmounts() { return unmounts },
    gitReview: {},
    async $mount() {
      mounts += 1
      return async () => { unmounts += 1 }
    },
  }
}

/** A fake cordis context: records effects/injections so `dispose()` can unload the plugin. */
export interface FakeContext {
  readonly ctx: {
    get(name: string): unknown
    effect(execute: () => (() => void) | void): Disposer
    inject(deps: string[], callback: (scope: unknown) => unknown): Disposer
  }
  dispose(): void
  readonly effectCalls: number
  readonly injectCalls: number
}

/** Build the fake context the browser half's `apply()` receives. */
export function createFakeContext(options: {
  slots: FakeSlots
  locale?: FakeLocale
  services?: FakeServices
}): FakeContext {
  const effects: Disposer[] = []
  const injectionCleanups: Disposer[] = []
  let effectCalls = 0
  let injectCalls = 0
  const services = options.services ?? {}

  const ctx: FakeContext['ctx'] = {
    get(name) {
      if (name === 'slots') return options.slots
      if (name === 'locale') return options.locale
      return undefined
    },
    effect(execute) {
      effectCalls += 1
      const handle = execute()
      if (typeof handle !== 'function') return NOOP
      let done = false
      const stop = (): void => {
        if (done) return
        done = true
        handle()
      }
      effects.push(stop)
      return stop
    },
    inject(deps, callback) {
      injectCalls += 1
      const scope: Record<string, unknown> = { ...services }
      scope.effect = ctx.effect
      scope.get = ctx.get
      scope.inject = ctx.inject
      const cleanup = callback(scope)
      if (typeof cleanup === 'function') injectionCleanups.push(cleanup as Disposer)
      return () => {
        if (typeof cleanup === 'function') (cleanup as Disposer)()
      }
    },
  }

  return {
    ctx,
    get effectCalls() { return effectCalls },
    get injectCalls() { return injectCalls },
    dispose() {
      for (const cleanup of [...injectionCleanups].reverse()) {
        try { cleanup() } catch { /* mirrors fiber teardown, which logs and continues */ }
      }
      injectionCleanups.length = 0
      for (const stop of [...effects].reverse()) {
        try { stop() } catch { /* idem */ }
      }
      effects.length = 0
    },
  }
}
