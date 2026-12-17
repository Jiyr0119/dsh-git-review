/**
 * Crash-safe registration into the platform slot ledger.
 *
 * The platform's `slots.register()` throws when a cell is already occupied **at the same
 * priority** (`SlotCore.register` in `@deepseek-ai/dsh-client-ui-slots`). Two cases matter:
 *
 * 1. The slot is already declared: `slots.inject()` runs the callback synchronously and a
 *    throw reaches the caller, where a `try/catch` can save the remaining registrations.
 * 2. The slot is declared **later** (owners declare session-scoped slots while the session
 *    mounts): `SlotRegistry.inject()` re-runs the callback from a declaration listener and
 *    rethrows any failure in `queueMicrotask(() => { throw failure })`. That microtask is
 *    un-catchable from plugin code: it fails the whole required client entry and the web
 *    boot crashes. A callback registered through this helper therefore never throws — it
 *    logs and returns a no-op disposer instead.
 *
 * Every registration made here also:
 * - passes an explicit `priority` (the caller must supply it: `0` for a fresh cell, a
 *   negative rank only when intentionally shadowing a shipped cell), so a duplicate never
 *   silently collides with the platform's default `0`;
 * - carries an explicit `registrant`, so a second live mount of the same plugin (two plugin
 *   fibers, or a second copy of this module) can recognise "already mine" and skip;
 * - records a module-local live cell (same-idempotency for repeated `apply()` on one
 *   module instance, where no ledger entry exists yet for a delayed declaration);
 * - is torn down through the caller's `ctx.effect`, so unloading the plugin (or the
 *   dependency scope) removes it.
 */

/** One registration in the platform's ledger, as far as this helper reads it. */
export interface SlotEntrySnapshot {
  /** Diagnostics label stamped by the platform from the register options. */
  readonly registrant?: string
  /** The stored options: cell key/id and shadowing rank. */
  readonly options: {
    readonly key?: string
    readonly id?: string
    readonly priority?: number
  }
}

/** Options this plugin registers with. `priority` is required on purpose — see module doc. */
export interface SlotRegistration {
  readonly name: string
  readonly priority: number
  readonly key?: string
  readonly id?: string
  readonly order?: number
  readonly label?: string | (() => string)
  /** Diagnostics identity; defaults to this package name. */
  readonly registrant?: string
}

/** The subset of `ctx.slots` this helper depends on (the real service satisfies all of it). */
export interface SlotsLike {
  spec?(name: string): { readonly kind?: string } | undefined
  entries?(name: string): readonly SlotEntrySnapshot[]
  inject(name: string, callback: () => (() => void) | void): unknown
  register(options: SlotRegistration, component: (props: never) => unknown): unknown
}

/** A Cordis context (or inject scope) that accepts effects. */
export interface EffectScope {
  effect(execute: () => (() => void) | void): unknown
}

/** The two log levels this helper uses; tests substitute a spy. */
export interface SlotLogger {
  warn(message: string, detail?: unknown): void
  error(message: string, detail?: unknown): void
}

/** Diagnostic prefix shared with the rest of the browser half. */
const PREFIX = '[dsh-git-review]'

const NOOP = (): void => {}

/** Live registrations owned by this module instance, keyed by slot + cell + priority. */
const mounted = new Map<string, () => void>()

/** `true` when the registration is for a single cell rather than a delegated one. */
function isSingleCell(kind: string): boolean {
  return kind !== 'keyed' && kind !== 'list' && kind !== 'hoc'
}

/** The cell a registration claims inside its slot (single/chain slots have one implicit cell). */
function cellOf(kind: string, options: SlotRegistration): string | undefined {
  if (kind === 'keyed') return options.key
  if (kind === 'list') return options.id
  if (kind === 'hoc') return `${options.key ?? ''}\u0000${options.id ?? ''}`
  return undefined
}

/** Whether a stored entry addresses the same cell as the pending registration. */
function sharesCell(
  kind: string,
  entry: SlotEntrySnapshot,
  cell: string | undefined,
): boolean {
  if (isSingleCell(kind)) return true
  if (kind === 'keyed') return entry.options.key === cell
  if (kind === 'list') return entry.options.id === cell
  // hoc: a cell is the (key, id) pair; an exact-key layer and a wildcard are different cells.
  return `${entry.options.key ?? ''}\u0000${entry.options.id ?? ''}` === cell
}

/** Human-readable cell for logs. */
function describeCell(options: SlotRegistration): string {
  if (options.key !== undefined) return `key "${options.key}"`
  if (options.id !== undefined) return `id "${options.id}"`
  return 'its single cell'
}

/** Short identifier for the module-local live map. */
function identity(options: SlotRegistration): string {
  return `${options.name}\u0000${options.key ?? options.id ?? ''}\u0000${options.priority}`
}

/** Read a slot's declared kind without letting a broken ledger abort `apply()`. */
function kindOf(slots: SlotsLike, options: SlotRegistration): string {
  try {
    const kind = slots.spec?.(options.name)?.kind
    if (kind !== undefined) return kind
  } catch {
    // An unimplemented/odd spec façade: fall through to the shape of the options.
  }
  if (options.key !== undefined) return 'keyed'
  if (options.id !== undefined) return 'list'
  return 'single'
}

/** Read the ledger occupants without letting a broken ledger abort `apply()`. */
function entriesOf(slots: SlotsLike, name: string): readonly SlotEntrySnapshot[] {
  try {
    return slots.entries?.(name) ?? []
  } catch {
    return []
  }
}

type Occupancy = 'free' | 'self' | 'other'

/**
 * Classify the target cell at the registration's exact priority.
 * A different priority is not a clash — it shadows, and the lowest priority renders.
 */
function occupancy(
  slots: SlotsLike,
  options: SlotRegistration,
  registrant: string,
): Occupancy {
  const kind = kindOf(slots, options)
  // Chain entries never throw on a repeated priority: every entry is consumed by election.
  if (kind === 'chain') return 'free'
  const cell = cellOf(kind, options)
  const occupant = entriesOf(slots, options.name).find(entry =>
    sharesCell(kind, entry, cell) && (entry.options.priority ?? 0) === options.priority)
  if (occupant === undefined) return 'free'
  return occupant.registrant === registrant ? 'self' : 'other'
}

/** Log line for a skipped duplicate. */
function selfMessage(options: SlotRegistration): string {
  return `${PREFIX} ${options.name} (${describeCell(options)}) is already mounted by this plugin at priority ${options.priority}; skipping the duplicate apply`
}

/** Log line for a foreign occupant of the same cell + priority. */
function otherMessage(options: SlotRegistration): string {
  return `${PREFIX} ${options.name} (${describeCell(options)}) is occupied by another registrant at priority ${options.priority}; skipping this registration — pick another cell or an explicit replacement priority`
}

/**
 * Register one slot contribution crash-safely.
 *
 * The call never throws: registration failures (including the platform's same-priority
 * collision) are logged, and a `queueMicrotask` rethrow is impossible because the callback
 * handed to `slots.inject()` catches everything. Disposal is owned by `scope.effect()`.
 *
 * @param scope - the context whose lifetime owns the registration (the inject scope).
 * @param slots - the platform `slots` service (or a test double with the same semantics).
 * @param options - the slot, explicit priority, optional cell and registrant.
 * @param component - the React component to mount into the slot.
 * @param logger - console by default; tests pass a spy.
 * @returns idempotent disposer; also invoked automatically with the owning effect.
 */
export function registerSlot(
  scope: EffectScope,
  slots: SlotsLike,
  options: SlotRegistration,
  component: (props: never) => unknown,
  logger: SlotLogger = console,
): () => void {
  const registrant = options.registrant ?? '@jiyr0119/dsh-git-review'
  const registration: SlotRegistration = { ...options, registrant }
  const key = identity(registration)

  const live = mounted.get(key)
  if (live !== undefined) {
    logger.warn(selfMessage(registration))
    return live
  }

  // Pre-check the ledger: a second copy of this module (or of the whole plugin) already
  // registered this cell, and registering again would throw on the platform.
  const before = occupancy(slots, registration, registrant)
  if (before === 'self') {
    logger.warn(selfMessage(registration))
    return NOOP
  }
  if (before === 'other') {
    logger.error(otherMessage(registration))
    return NOOP
  }

  let stopped = false
  let release: (() => void) | undefined
  let stopInject: (() => void) | undefined

  /** Release the live slot entry (idempotent; safe if the platform already reclaimed it). */
  const releaseActive = (): void => {
    const dispose = release
    release = undefined
    if (dispose === undefined) return
    try {
      dispose()
    } catch (error) {
      logger.warn(`${PREFIX} ${registration.name} cleanup failed:`, error)
    }
  }

  /** Stop waiting for the declaration and release everything; idempotent. */
  const stop = (): void => {
    if (stopped) return
    stopped = true
    const unwind = stopInject
    stopInject = undefined
    if (unwind !== undefined) {
      try {
        unwind()
      } catch (error) {
        logger.warn(`${PREFIX} ${registration.name} injection cleanup failed:`, error)
      }
    }
    releaseActive()
    mounted.delete(key)
  }

  mounted.set(key, stop)

  try {
    scope.effect(() => {
      try {
        // `slots.inject` waits for the owner to declare the slot. Its callback runs either
        // synchronously (declared) or from a declaration listener, where a throw becomes an
        // un-catchable microtask failure — so it must not throw.
        const controller = slots.inject(registration.name, () => {
          const state = occupancy(slots, registration, registrant)
          if (state === 'self') {
            logger.warn(selfMessage(registration))
            return NOOP
          }
          if (state === 'other') {
            logger.error(otherMessage(registration))
            return NOOP
          }
          try {
            const handle = slots.register(registration, component)
            release = typeof handle === 'function' ? (handle as () => void) : undefined
          } catch (error) {
            // One broken registration must not take the rest of `apply()` down with it.
            logger.error(`${PREFIX} could not register ${registration.name} (${describeCell(registration)}):`, error)
            return NOOP
          }
          return () => { releaseActive() }
        })
        if (typeof controller === 'function') stopInject = controller as () => void
      } catch (error) {
        // Declared-now setup failure: remain alive, log, and keep the rest of apply() running.
        logger.error(`${PREFIX} could not watch ${registration.name}:`, error)
      }
      return () => { stop() }
    })
  } catch (error) {
    logger.error(`${PREFIX} could not mount ${registration.name}:`, error)
    mounted.delete(key)
    return NOOP
  }

  return stop
}

/**
 * Clear this module's idempotency bookkeeping.
 *
 * Only tests need it: the real lifetime is the plugin fiber, whose disposers call `stop()`.
 * @internal
 */
export function resetMountedSlots(): void {
  mounted.clear()
}
