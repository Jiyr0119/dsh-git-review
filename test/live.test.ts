/**
 * The live-refresh cadence is the only place in the panel that gets slower when nothing
 * happens. These tests pin the trade-off: quiet and idle → slow down, anything else →
 * snap back to the fast cadence, and an open diff never leaves the fast cadence.
 */
import { describe, expect, it } from 'vitest'
import {
  INITIAL_POLL,
  LIVE_FAST_MS,
  LIVE_IDLE_MS,
  LIVE_RETRY_MAX_MS,
  LIVE_RETRY_MS,
  QUIET_ROUNDS,
  nextPoll,
  setPollOpen,
  wakePoll,
  type PollOutcome,
  type PollState,
} from '../src/client/live'

/** Feed one outcome at a time into the policy, returning the delays it chose. */
function delays(start: PollState, outcomes: readonly PollOutcome[]): number[] {
  let state = start
  const chosen: number[] = []
  for (const outcome of outcomes) {
    const step = nextPoll(state, outcome)
    state = step.state
    chosen.push(step.delay)
  }
  return chosen
}

describe('live refresh cadence', () => {
  it('keeps the fast cadence at the start', () => {
    expect(INITIAL_POLL).toEqual({ quietRounds: 0, failures: 0, open: false })
    expect(LIVE_FAST_MS).toBeLessThan(LIVE_IDLE_MS)
    expect(delays(INITIAL_POLL, ['quiet'])).toEqual([LIVE_FAST_MS])
  })

  it('backs off to the idle cadence after the configured quiet rounds', () => {
    expect(delays(INITIAL_POLL, Array<PollOutcome>(QUIET_ROUNDS).fill('quiet')))
      .toEqual(Array<number>(QUIET_ROUNDS - 1).fill(LIVE_FAST_MS).concat([LIVE_IDLE_MS]))
    // The idle cadence is sticky while the list stays quiet.
    expect(delays(INITIAL_POLL, Array<PollOutcome>(QUIET_ROUNDS + 2).fill('quiet')).slice(-2))
      .toEqual([LIVE_IDLE_MS, LIVE_IDLE_MS])
  })

  it('snaps back to fast as soon as a change is seen', () => {
    const idle: PollOutcome[] = Array<PollOutcome>(QUIET_ROUNDS).fill('quiet')
    expect(delays(INITIAL_POLL, [...idle, 'changed']).at(-1)).toBe(LIVE_FAST_MS)
    // And the next quiet round starts the count again rather than staying idle.
    expect(delays(INITIAL_POLL, [...idle, 'changed', 'quiet']).at(-1)).toBe(LIVE_FAST_MS)
  })

  it('backs a failing poll off through the retry ladder and caps the delay', () => {
    expect(LIVE_RETRY_MS).toEqual([LIVE_FAST_MS, 20_000, 60_000])
    const failures: PollOutcome[] = Array<PollOutcome>(5).fill('failed')
    expect(delays(INITIAL_POLL, failures)).toEqual([
      LIVE_FAST_MS,
      20_000,
      LIVE_RETRY_MAX_MS,
      LIVE_RETRY_MAX_MS,
      LIVE_RETRY_MAX_MS,
    ])
    // A failure resets the quiet count: the backoff, not the idle step, owns the delay.
    expect(nextPoll({ quietRounds: QUIET_ROUNDS, failures: 0, open: true }, 'failed').state.quietRounds).toBe(0)
  })

  it('resets the failure count after a successful read or a wake', () => {
    let state = INITIAL_POLL
    for (let round = 0; round < 3; round += 1) state = nextPoll(state, 'failed').state
    expect(state.failures).toBe(LIVE_RETRY_MS.length)
    expect(nextPoll(state, 'quiet').state.failures).toBe(0)
    expect(nextPoll(state, 'changed').state.failures).toBe(0)
    expect(wakePoll(state).failures).toBe(0)
  })

  it('keeps the fast cadence while a diff is open, however quiet it is', () => {
    let state = setPollOpen(INITIAL_POLL, true)
    expect(state.open).toBe(true)
    for (let round = 0; round < QUIET_ROUNDS + 3; round += 1) {
      const step = nextPoll(state, 'quiet')
      state = step.state
      expect(step.delay).toBe(LIVE_FAST_MS)
    }
  })

  it('resets the quiet count when a file is opened or closed', () => {
    let state = INITIAL_POLL
    for (let round = 0; round < QUIET_ROUNDS; round += 1) state = nextPoll(state, 'quiet').state
    expect(state.quietRounds).toBe(QUIET_ROUNDS)

    // Opening a diff is activity: the next poll is fast again.
    const opened = setPollOpen(state, true)
    expect(opened).toEqual({ quietRounds: 0, failures: 0, open: true })
    expect(nextPoll(opened, 'quiet').delay).toBe(LIVE_FAST_MS)

    // Closing it returns to the idle policy; the count starts over.
    expect(setPollOpen(opened, false)).toEqual({ quietRounds: 0, failures: 0, open: false })
    // Asking for the state it is already in must not allocate a new object.
    expect(setPollOpen(opened, true)).toBe(opened)
  })

  it('pins the quiet counter and resets it on an explicit wake', () => {
    let state = INITIAL_POLL
    for (let round = 0; round < QUIET_ROUNDS + 4; round += 1) state = nextPoll(state, 'quiet').state
    expect(state.quietRounds).toBe(QUIET_ROUNDS)
    expect(wakePoll(state)).toEqual({ quietRounds: 0, failures: 0, open: false })
    // Waking an already-fast state is a no-op.
    expect(wakePoll(INITIAL_POLL)).toBe(INITIAL_POLL)
  })
})
