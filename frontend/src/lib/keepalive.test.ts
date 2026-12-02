import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createKeepalive, GIVE_UP_MS, PING_INTERVAL_MS, pingServer, READY_SHOWN_MS, RETRY_MS, WAKE_AFTER_MS, type WakeState } from './keepalive'
/** A tab we can hide and show: the same two events and one flag the Page Visibility API gives. */
function fakeDoc(hidden = false) {
  const target = new EventTarget()
  const doc = { hidden, addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target) } as unknown as Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>
  const set = (value: boolean) => { (doc as { hidden: boolean }).hidden = value; target.dispatchEvent(new Event('visibilitychange')) }
  return { doc, hide: () => set(true), show: () => set(false) }
}
const answers = (...results: (boolean | 'hang')[]) => {
  const queue = [...results]
  return vi.fn(() => { const next = queue.length > 1 ? queue.shift()! : queue[0]!; return next === 'hang' ? new Promise<boolean>(() => {}) : Promise.resolve(next) })
}
const flush = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
function setup(ping = answers(true), hidden = false) {
  const tab = fakeDoc(hidden)
  const k = createKeepalive({ ping, doc: tab.doc, now: () => Date.now() })
  const states: WakeState[] = []
  const stop = k.subscribe(s => states.push(s))
  return { k, tab, ping, states, stop }
}
describe('wake-up on page load', () => {
  it('pings once on load and shows nothing when the server answers within 3 seconds', async () => {
    const { ping, states } = setup(answers(true))
    await flush()
    await vi.advanceTimersByTimeAsync(WAKE_AFTER_MS + 100)
    expect(ping).toHaveBeenCalledTimes(1)
    expect(states).toEqual(['idle'])
  })
  it('says the server is waking when the answer takes longer than 3 seconds, then that it is ready', async () => {
    let answer: (ok: boolean) => void = () => {}
    const ping = vi.fn(() => new Promise<boolean>(r => { answer = r }))
    const { states } = setup(ping)
    await vi.advanceTimersByTimeAsync(WAKE_AFTER_MS - 10)
    expect(states).toEqual(['idle'])
    await vi.advanceTimersByTimeAsync(20)
    expect(states).toEqual(['idle', 'waking'])
    answer(true)
    await flush()
    expect(states).toEqual(['idle', 'waking', 'ready'])
    await vi.advanceTimersByTimeAsync(READY_SHOWN_MS + 10)
    expect(states.at(-1)).toBe('idle')
  })
  it('keeps asking every few seconds while the host wakes up, and is ready at the first answer', async () => {
    const ping = answers(false, false, false, true)
    const { states } = setup(ping)
    await flush()
    await vi.advanceTimersByTimeAsync(WAKE_AFTER_MS)
    expect(states).toContain('waking')
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3 - WAKE_AFTER_MS + 500)  // pings at 0, 4, 8 and 12 seconds; the fourth is the first answer
    expect(ping.mock.calls.length).toBe(4)
    expect(states).toEqual(['idle', 'waking', 'ready'])
  })
  it('gives up quietly after three minutes', async () => {
    const ping = answers(false)
    const { states } = setup(ping)
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS + RETRY_MS * 2)
    const calls = ping.mock.calls.length
    expect(states.at(-1)).toBe('idle')
    await vi.advanceTimersByTimeAsync(RETRY_MS * 5)
    expect(ping.mock.calls.length).toBe(calls)
  })
})
describe('keep-alive while the tab is open', () => {
  it('pings every 5 minutes while the tab is visible', async () => {
    const { ping } = setup()
    await flush()
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS * 3)
    expect(ping).toHaveBeenCalledTimes(1 + 3)
  })
  it('pauses the timer when the tab is hidden and sends nothing', async () => {
    const { ping, tab, k } = setup()
    await flush()
    expect(k.timerRunning).toBe(true)
    tab.hide()
    expect(k.timerRunning).toBe(false)
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS * 4)
    expect(ping).toHaveBeenCalledTimes(1)
  })
  it('does not start the timer when the page opens in a hidden tab, and starts it when shown', async () => {
    const { k, tab } = setup(answers(true), true)
    expect(k.timerRunning).toBe(false)
    tab.show()
    expect(k.timerRunning).toBe(true)
  })
  it('pings straight away when a tab that was hidden for longer than the interval is shown again', async () => {
    const { ping, tab } = setup()
    await flush()
    tab.hide()
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS + 1000)
    tab.show()
    await flush()
    expect(ping).toHaveBeenCalledTimes(2)
  })
  it('does not ping again when the tab comes back quickly', async () => {
    const { ping, tab } = setup()
    await flush()
    tab.hide()
    await vi.advanceTimersByTimeAsync(10_000)
    tab.show()
    await flush()
    expect(ping).toHaveBeenCalledTimes(1)
  })
  it('stays silent when a periodic ping fails', async () => {
    const ping = vi.fn().mockResolvedValueOnce(true).mockRejectedValue(new Error('down'))
    const { states } = setup(ping)
    await flush()
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS * 2)
    expect(ping.mock.calls.length).toBe(3)
    expect(states).toEqual(['idle'])
  })
})
describe('one shared timer', () => {
  it('serves several subscribers with one ping and one timer, and stops when the last one leaves', async () => {
    const { k, ping, tab, stop } = setup()
    const seen: WakeState[] = []
    const second = k.subscribe(s => seen.push(s))
    await flush()
    expect(ping).toHaveBeenCalledTimes(1)
    stop()
    expect(k.timerRunning).toBe(true)
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS)
    expect(ping).toHaveBeenCalledTimes(2)
    second()
    expect(k.timerRunning).toBe(false)
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS * 3)
    expect(ping).toHaveBeenCalledTimes(2)
    tab.hide(); tab.show()  // the visibility listener was removed too
    expect(k.timerRunning).toBe(false)
  })
  it('cleans up pending wake-up timers on unmount', async () => {
    const ping = answers('hang')
    const { stop, states } = setup(ping)
    stop()
    await vi.advanceTimersByTimeAsync(WAKE_AFTER_MS * 3)
    expect(states).toEqual(['idle'])
    expect(vi.getTimerCount()).toBe(0)
  })
})
describe('pingServer', () => {
  it('is true only for a successful answer from this origin', async () => {
    vi.useRealTimers()
    const f = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', f)
    expect(await pingServer()).toBe(true)
    expect(f).toHaveBeenCalledWith('/ping', { cache: 'no-store' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })))
    expect(await pingServer()).toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network') }))
    expect(await pingServer()).toBe(false)
    vi.unstubAllGlobals()
  })
})
