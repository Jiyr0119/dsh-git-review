/**
 * Crash-safety regression tests for the browser half's slot registrations.
 *
 * The real DSH boot crashed when a slot registration threw after the owner declared the
 * slot late: `SlotRegistry.inject` rethrows that failure from a `queueMicrotask`, where no
 * plugin `try/catch` can reach it. These tests drive `apply()` against a ledger double that
 * reproduces the platform's exact registration semantics (see `support/slot-ledger.ts`) and
 * cover the three ways the crash used to happen:
 *
 * - repeated `apply()` (double bundle load / HMR) re-registering the same keyed cell;
 * - one registration failing and silently cancelling the rest of `apply()`;
 * - the owner declaring `sidebar.right.pane.tab(.title)` after `apply()` already ran.
 *
 * Each case asserts both the user-visible outcome (one live entry per cell) and the absence
 * of a delayed callback failure — the exact thing the platform turns into a boot crash.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PACKAGE_NAME, TAB_ID } from '../src/shared'
import { LOCALE_IDS } from '../src/client/locales'
import {
  FakeSlots,
  SlotLedger,
  createCommandUi,
  createFakeContext,
  createFakeLocale,
  createRemote,
  createSidebarTabs,
  type FakeContext,
  type FakeLocale,
  type FakeServices,
} from './support/slot-ledger'

const BODY = 'sidebar.right.pane.tab'
const TITLE = 'sidebar.right.pane.tab.title'

let warnings: string[] = []
let errors: string[] = []

beforeEach(() => {
  warnings = []
  errors = []
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnings.push(args.map(String).join(' '))
  })
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** Load a fresh copy of the browser half so its module-local mount bookkeeping resets. */
async function loadApply(): Promise<(ctx: never) => void> {
  vi.resetModules()
  const client = await import('../src/client/index')
  return client.apply as unknown as (ctx: never) => void
}

interface Harness {
  ledger: SlotLedger
  slots: FakeSlots
  locale: FakeLocale
  services: FakeServices
  context: FakeContext
  tabs: ReturnType<typeof createSidebarTabs>
  commandUi: ReturnType<typeof createCommandUi>
  remote: ReturnType<typeof createRemote>
}

/** Build a ledger (declared by default) and the fake context `apply()` receives. */
function harness(options?: {
  ledger?: SlotLedger
  declare?: boolean
  localeFailOn?: readonly string[]
  tabFailTimes?: number
}): Harness {
  const ledger = options?.ledger ?? new SlotLedger()
  if (options?.declare !== false) {
    ledger.declare(BODY, 'keyed')
    ledger.declare(TITLE, 'keyed')
  }
  const slots = new FakeSlots(ledger)
  const locale = createFakeLocale(options?.localeFailOn ?? [])
  const tabs = createSidebarTabs(options?.tabFailTimes ?? 0)
  const commandUi = createCommandUi()
  const remote = createRemote()
  const services: FakeServices = {
    sidebarRight: { openTab: () => {} },
    sidebarRightTabs: tabs,
    commandUi,
    remote,
  }
  const context = createFakeContext({ slots, locale, services })
  return { ledger, slots, locale, services, context, tabs, commandUi, remote }
}

/** Load a fresh browser half, run `body`, and always unload the fake plugin afterwards. */
async function withApply(
  body: (h: Harness, apply: (ctx: never) => void) => void,
  options?: Parameters<typeof harness>[0],
): Promise<void> {
  const apply = await loadApply()
  const h = harness(options)
  try {
    body(h, apply)
  } finally {
    h.context.dispose()
  }
}

describe('slot-ledger double fidelity', () => {
  it('single: a same-priority second registration throws, a lower rank shadows and renders', () => {
    const ledger = new SlotLedger()
    ledger.declare('demo.single', 'single')
    ledger.seed('demo.single', { priority: 0, registrant: 'platform' })
    expect(() => ledger.register({ name: 'demo.single', priority: 0, registrant: 'plugin' }))
      .toThrow(/single slot "demo\.single" already has a registration at priority 0 \(registered by platform\)/u)
    expect(() => ledger.register({ name: 'demo.single', priority: -1, registrant: 'plugin' })).not.toThrow()
    expect(ledger.entries('demo.single')).toHaveLength(2)
    const winners = ledger.entriesOfSlot('demo.single')
    expect(winners).toHaveLength(1)
    expect(winners[0]?.registrant).toBe('plugin')
  })

  it('keyed: the same key + priority throws, another key or rank coexists and the lowest renders', () => {
    const ledger = new SlotLedger()
    ledger.declare('demo.keyed', 'keyed')
    ledger.register({ name: 'demo.keyed', key: 'cell', priority: 0, registrant: 'plugin' })
    expect(() => ledger.register({ name: 'demo.keyed', key: 'cell', priority: 0, registrant: 'plugin' }))
      .toThrow(/keyed slot "demo\.keyed" already has an entry for key "cell"/u)
    expect(() => ledger.register({ name: 'demo.keyed', key: 'other', priority: 0 })).not.toThrow()
    expect(() => ledger.register({ name: 'demo.keyed', key: 'cell', priority: -1 })).not.toThrow()
    expect(ledger.entries('demo.keyed').map(entry => entry.options.priority)).toEqual([-1, 0, 0])
    const winners = ledger.entriesOfSlot('demo.keyed')
    expect(winners.map(entry => [entry.options.key, entry.options.priority])).toEqual([['cell', -1], ['other', 0]])
  })

  it('list: the same id + priority throws, a different order keeps both', () => {
    const ledger = new SlotLedger()
    ledger.declare('demo.list', 'list')
    ledger.register({ name: 'demo.list', id: 'row', order: 10, priority: 0, registrant: 'a' })
    expect(() => ledger.register({ name: 'demo.list', id: 'row', order: 20, priority: 0, registrant: 'b' }))
      .toThrow(/list slot "demo\.list" already has an entry with id "row"/u)
    expect(() => ledger.register({ name: 'demo.list', id: 'second', order: 20, priority: 0 })).not.toThrow()
    expect(ledger.entriesOfSlot('demo.list').map(entry => entry.options.id)).toEqual(['row', 'second'])
  })

  it('the double throws synchronously for a declared slot and records the delayed failure otherwise', () => {
    const ledger = new SlotLedger()
    const slots = new FakeSlots(ledger)
    ledger.declare('demo.ready', 'single')
    expect(() => slots.inject('demo.ready', () => { throw new Error('declared-now boom') })).toThrow('declared-now boom')

    let fired = 0
    slots.inject('demo.late', () => { fired += 1; throw new Error('delayed boom') })
    expect(fired).toBe(0)
    ledger.declare('demo.late', 'single')
    expect(fired).toBe(1)
    expect(ledger.takeFailures().map(error => error.message)).toEqual(['delayed boom'])
  })
})

describe('registration shape', () => {
  it('registers body and title at an explicit priority 0 under this package name', async () => {
    await withApply((h, apply) => {
      apply(h.context.ctx as never)
      expect(h.ledger.entries(BODY)).toHaveLength(1)
      expect(h.ledger.entries(TITLE)).toHaveLength(1)
      for (const name of [BODY, TITLE]) {
        const [entry] = h.ledger.entries(name)
        expect(entry?.options.key, name).toBe(TAB_ID)
        expect(entry?.options.priority, `${name} declares an explicit priority`).toBe(0)
        expect(entry?.registrant, name).toBe(PACKAGE_NAME)
      }
    })
  })

  it('dsh.client.inject lists the owner packages of the slots the browser half registers', () => {
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      dsh: { client: { inject: string[] } }
    }
    // `sidebar.right.pane.tab` and `.title` are declared by `client-ui-sidebar-right`
    // (packages/client/ui-sidebar-right/src/client/contract/slots.ts:59/73); waiting for
    // the owner to load keeps the declaration synchronous, so a collision is catchable
    // here instead of becoming an un-catchable microtask throw.
    expect(manifest.dsh.client.inject).toContain('@deepseek-ai/dsh-client-ui-sidebar-right')
    expect(manifest.dsh.client.inject).toContain('@deepseek-ai/dsh-client-ui-renderer')
    expect(manifest.dsh.client.inject).toContain('@deepseek-ai/dsh-client-ui-slots')
  })
})

describe('repeated apply', () => {
  it('second apply is a no-op: no duplicate entries, no re-registration, a warning instead', async () => {
    const apply = await loadApply()
    const h = harness()
    try {
      expect(() => { apply(h.context.ctx as never); apply(h.context.ctx as never) }).not.toThrow()
      expect(h.ledger.entries(BODY)).toHaveLength(1)
      expect(h.ledger.entries(TITLE)).toHaveLength(1)
      // Two slots only: the second apply must not install a second injection/wait.
      expect(h.slots.injectCalls).toBe(2)
      expect(h.tabs.calls).toBe(1)
      expect(h.commandUi.calls).toBe(1)
      expect(h.remote.mounts).toBe(1)
      expect(warnings.some(line => line.includes('already mounted by this plugin'))).toBe(true)
      expect(errors).toEqual([])
    } finally {
      h.context.dispose()
    }
  })

  it('dispose then apply again remounts both slots', async () => {
    const apply = await loadApply()
    const h = harness()
    apply(h.context.ctx as never)
    expect(h.ledger.entries(BODY)).toHaveLength(1)
    h.context.dispose()
    expect(h.ledger.entries(BODY)).toHaveLength(0)
    expect(h.ledger.entries(TITLE)).toHaveLength(0)
    expect(h.locale.registered).toHaveLength(0)

    const remount = createFakeContext({ slots: h.slots, locale: h.locale, services: h.services })
    try {
      apply(remount.ctx as never)
      expect(h.ledger.entries(BODY)).toHaveLength(1)
      expect(h.ledger.entries(TITLE)).toHaveLength(1)
      expect(h.ledger.entries(BODY)[0]?.options.priority).toBe(0)
    } finally {
      remount.dispose()
    }
  })
})

describe('single-point failure isolation', () => {
  it('a foreign occupant of the body cell does not stop the title from registering', async () => {
    await withApply((h, apply) => {
      h.ledger.seed(BODY, { key: TAB_ID, priority: 0, registrant: 'another-plugin' })
      apply(h.context.ctx as never)
      expect(h.ledger.entries(BODY)).toHaveLength(1) // still only the foreign entry
      expect(h.ledger.entries(BODY)[0]?.registrant).toBe('another-plugin')
      expect(h.ledger.entries(TITLE)).toHaveLength(1) // our independent registration survived
      expect(errors.some(line => line.includes('occupied by another registrant'))).toBe(true)
    })
  })

  it('a tab type registration failure does not stop the slot registrations', async () => {
    await withApply((h, apply) => {
      apply(h.context.ctx as never)
      expect(h.tabs.calls).toBe(1)
      expect(h.ledger.entries(BODY)).toHaveLength(1)
      expect(h.ledger.entries(TITLE)).toHaveLength(1)
      expect(errors.some(line => line.includes('tab type'))).toBe(true)
    }, { tabFailTimes: 1 })
  })

  it('a throwing slot registration is logged and neither escapes apply nor blocks the other slot', async () => {
    await withApply((h, apply) => {
      h.ledger.failRegister(BODY, new Error('ledger exploded'))
      expect(() => apply(h.context.ctx as never)).not.toThrow()
      expect(h.ledger.entries(BODY)).toHaveLength(0)
      expect(h.ledger.entries(TITLE)).toHaveLength(1)
      expect(errors.some(line => line.includes('could not register'))).toBe(true)
    })
  })

  it('one broken locale dictionary does not abort the remaining seven', async () => {
    await withApply((h, apply) => {
      apply(h.context.ctx as never)
      expect(h.locale.registered).toEqual(LOCALE_IDS.filter(id => id !== 'ja'))
      expect(warnings.some(line => line.includes('locale "ja" registration failed'))).toBe(true)
    }, { localeFailOn: ['ja'] })
  })
})

describe('delayed slot declaration', () => {
  it('two applies before the owner declares the slots leave one registration and no delayed failure', async () => {
    const ledger = new SlotLedger()
    const apply = await loadApply()
    const h = harness({ ledger, declare: false })
    try {
      expect(() => { apply(h.context.ctx as never); apply(h.context.ctx as never) }).not.toThrow()
      expect(h.slots.injectCalls).toBe(2)
      expect(h.ledger.entries(BODY)).toHaveLength(0)

      ledger.declare(BODY, 'keyed')
      ledger.declare(TITLE, 'keyed')
      // The platform turns a delayed callback failure into a queueMicrotask crash; the
      // double records it so this assertion is the regression instead of a dead worker.
      expect(ledger.takeFailures()).toEqual([])
      expect(ledger.entries(BODY)).toHaveLength(1)
      expect(ledger.entries(TITLE)).toHaveLength(1)
      expect(ledger.entries(BODY)[0]?.options.priority).toBe(0)
    } finally {
      h.context.dispose()
    }
  })

  it('applying before the declaration still registers once the owner declares', async () => {
    const ledger = new SlotLedger()
    const apply = await loadApply()
    const h = harness({ ledger, declare: false })
    try {
      apply(h.context.ctx as never)
      expect(ledger.entries(BODY)).toHaveLength(0)
      ledger.declare(BODY, 'keyed')
      ledger.declare(TITLE, 'keyed')
      expect(ledger.takeFailures()).toEqual([])
      expect(ledger.entries(BODY)).toHaveLength(1)
      expect(ledger.entries(TITLE)).toHaveLength(1)
    } finally {
      h.context.dispose()
    }
  })
})

describe('shadowing order permutation', () => {
  it('a lower priority occupant wins no matter whether it registers before or after us', async () => {
    for (const occupantFirst of [true, false]) {
      const ledger = new SlotLedger()
      ledger.declare(BODY, 'keyed')
      ledger.declare(TITLE, 'keyed')
      const apply = await loadApply()
      const h = harness({ ledger })
      try {
        if (occupantFirst) ledger.seed(BODY, { key: TAB_ID, priority: -1, registrant: 'platform-replacement' })
        apply(h.context.ctx as never)
        if (!occupantFirst) ledger.seed(BODY, { key: TAB_ID, priority: -1, registrant: 'platform-replacement' })

        expect(ledger.entries(BODY).map(entry => entry.options.priority), `occupantFirst=${String(occupantFirst)}`)
          .toEqual([-1, 0])
        const ours = ledger.entries(BODY).find(entry => entry.registrant === PACKAGE_NAME)
        expect(ours?.options.priority).toBe(0)
        const winners = ledger.entriesOfSlot(BODY)
        expect(winners).toHaveLength(1)
        expect(winners[0]?.options.priority).toBe(-1) // lowest priority renders
      } finally {
        h.context.dispose()
      }
    }
  })
})
