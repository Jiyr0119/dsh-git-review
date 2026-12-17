/**
 * Live-refresh cadence policy.
 *
 * The panel used to poll on a fixed 4 s interval forever. A review tab is often left open
 * on a quiet repository, where that is pure background cost: two `git` reads (status plus
 * the open patch) every four seconds, for hours, while nothing changes.
 *
 * The cadence below is a small state machine instead:
 *
 * - a change, a focused window or a returning tab snaps back to the fast cadence, so
 *   the panel is never slower than before exactly when it matters;
 * - while a file is open the diff is expected to stay fresh every few seconds, so the
 *   fast cadence is kept;
 * - a quiet list slows down to a check every {@link LIVE_IDLE_MS} **only while the
 *   window is unfocused**; the panel caps the idle delay back to the fast cadence while
 *   the reviewer is looking at it (see `panel.tsx`), so someone watching the list never
 *   waits for an idle poll;
 * - a failed read backs off through {@link LIVE_RETRY_MS} (4s → 20s → 60s, capped) and
 *   the next successful read — or any wake — resets the failure count.
 *
 * The functions are pure so the timing rules are unit tested without React or timers.
 */

/** Poll cadence while the reviewer is working or a change was just seen. */
export const LIVE_FAST_MS = 4_000

/** Slowest poll cadence: a quiet list while the window is unfocused. */
export const LIVE_IDLE_MS = 20_000

/** Consecutive quiet polls before an idle list slows down. */
export const QUIET_ROUNDS = 2

/**
 * Delay before retrying a failed read, indexed by the number of consecutive failures.
 * The last entry is the cap: a repository that keeps failing is polled at most once a
 * minute instead of every four seconds.
 */
export const LIVE_RETRY_MS: readonly number[] = [LIVE_FAST_MS, 20_000, 60_000]

/** Longest delay between two retries of a failing read. */
export const LIVE_RETRY_MAX_MS = LIVE_RETRY_MS[LIVE_RETRY_MS.length - 1] as number

/** What one background poll found. */
export type PollOutcome = 'changed' | 'quiet' | 'failed'

/** What the caller should do next. */
export interface PollState {
  /** Consecutive quiet polls; reset by a change, a failure or a wake. */
  readonly quietRounds: number
  /** Consecutive failed reads; reset by a change, a quiet read or a wake. */
  readonly failures: number
  /** Whether a file's diff is open: an open patch must stay on the fast cadence. */
  readonly open: boolean
}

/** Starting state: fast, nothing open. */
export const INITIAL_POLL: PollState = { quietRounds: 0, failures: 0, open: false }

/** One scheduling step: the next state and how long to wait before the next poll. */
export interface PollStep {
  readonly state: PollState
  readonly delay: number
}

/**
 * Advance the cadence after one poll.
 *
 * A failure backs off instead of retrying forever every four seconds: a repository that
 * stays unreadable (permissions, missing git, timeouts) must not be hammered for hours.
 * The first retry is immediate enough that a transient blip still heals quickly; the
 * stale banner offers a manual retry that wakes the loop.
 * @param state - cadence state before the poll.
 * @param outcome - what the poll found.
 * @returns the next state and the delay before the next poll.
 */
export function nextPoll(state: PollState, outcome: PollOutcome): PollStep {
  if (outcome === 'changed') {
    return { state: { ...state, quietRounds: 0, failures: 0 }, delay: LIVE_FAST_MS }
  }
  if (outcome === 'failed') {
    const failures = Math.min(state.failures + 1, LIVE_RETRY_MS.length)
    const delay = LIVE_RETRY_MS[failures - 1] ?? LIVE_RETRY_MAX_MS
    return { state: { ...state, quietRounds: 0, failures }, delay }
  }
  const quietRounds = Math.min(state.quietRounds + 1, QUIET_ROUNDS)
  const idle = !state.open && quietRounds >= QUIET_ROUNDS
  return { state: { ...state, quietRounds, failures: 0 }, delay: idle ? LIVE_IDLE_MS : LIVE_FAST_MS }
}

/**
 * Record whether a file's diff is open. Opening one is activity: it resets the quiet
 * count so the next poll happens on the fast cadence.
 * @param state - current cadence state.
 * @param open - true when a file is selected.
 * @returns the updated state (the same object when nothing changed).
 */
export function setPollOpen(state: PollState, open: boolean): PollState {
  if (state.open === open) return state
  return { quietRounds: 0, failures: 0, open }
}

/**
 * Reset the quiet and failure counts after an explicit wake (window focus, the tab
 * becoming visible, the reviewer opening a file, or a manual retry).
 * @param state - current cadence state.
 * @returns the same state with fresh counters.
 */
export function wakePoll(state: PollState): PollState {
  if (state.quietRounds === 0 && state.failures === 0) return state
  return { ...state, quietRounds: 0, failures: 0 }
}
