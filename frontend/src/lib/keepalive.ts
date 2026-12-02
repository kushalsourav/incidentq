/**
 * Wake-up and keep-alive pings from the browser. The backend also pings itself (that is what keeps a free host awake when nobody has the
 * site open); this adds two things for a person who is looking at the page:
 *  1. On page load it calls /ping. If the answer takes longer than 3 seconds the server is waking up: state becomes 'waking' (the page shows
 *     "Waking the server…") and the ping is repeated until the server answers, then 'ready'.
 *  2. While the tab is visible it pings every 5 minutes. The timer stops while the tab is hidden (Page Visibility API) and starts again, with
 *     an immediate ping, when the tab is shown. Failures here are silent.
 * One shared timer serves the whole app: every subscriber gets the same state, and the timers stop when the last one unsubscribes.
 */
export type WakeState = 'idle' | 'waking' | 'ready'
export const WAKE_AFTER_MS = 3_000
export const PING_INTERVAL_MS = 5 * 60_000
export const RETRY_MS = 4_000
export const GIVE_UP_MS = 3 * 60_000
export const READY_SHOWN_MS = 3_000
export type KeepaliveDeps = {
  ping?: () => Promise<boolean>
  doc?: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>
  now?: () => number
}
/** One GET /ping through this app's own origin. true only for a 200 answer; a gateway error while the host wakes up is false. */
export async function pingServer(): Promise<boolean> {
  try { const res = await fetch('/ping', { cache: 'no-store' }); return res.ok } catch { return false }
}
export function createKeepalive(deps: KeepaliveDeps = {}) {
  const ping = deps.ping ?? pingServer
  const doc = deps.doc ?? document
  const now = deps.now ?? Date.now
  const listeners = new Set<(s: WakeState) => void>()
  let state: WakeState = 'idle'
  let interval: ReturnType<typeof setInterval> | null = null
  let wakeTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let readyTimer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let lastPingAt = 0
  let loadId = 0
  const set = (s: WakeState) => { if (s !== state) { state = s; listeners.forEach(l => l(s)) } }
  const clear = (t: ReturnType<typeof setTimeout> | null) => { if (t) clearTimeout(t) }
  /** The first ping after the page opened. Repeats until the server answers or the time is up. */
  const wake = () => {
    const id = ++loadId
    const started = now()
    wakeTimer = setTimeout(() => { if (running && id === loadId) set('waking') }, WAKE_AFTER_MS)
    const attempt = async () => {
      lastPingAt = now()
      const ok = await ping()
      if (!running || id !== loadId) return
      if (ok) {
        clear(wakeTimer)
        if (state === 'waking') {
          set('ready')
          readyTimer = setTimeout(() => { if (state === 'ready') set('idle') }, READY_SHOWN_MS)
        }
        return
      }
      if (now() - started >= GIVE_UP_MS) { clear(wakeTimer); set('idle'); return }  // silent: the status chip shows a disconnected backend
      retryTimer = setTimeout(() => { void attempt() }, RETRY_MS)
    }
    void attempt()
  }
  const quiet = () => { lastPingAt = now(); void ping().catch(() => false) }
  const startInterval = () => { if (!interval) interval = setInterval(() => { if (!doc.hidden) quiet() }, PING_INTERVAL_MS) }
  const stopInterval = () => { if (interval) { clearInterval(interval); interval = null } }
  const onVisibility = () => {
    if (doc.hidden) { stopInterval(); return }
    startInterval()
    if (now() - lastPingAt >= PING_INTERVAL_MS) quiet()  // the tab was away long enough for the server to have gone to sleep
  }
  const start = () => {
    if (running) return
    running = true
    doc.addEventListener('visibilitychange', onVisibility)
    if (!doc.hidden) startInterval()
    wake()
  }
  const stop = () => {
    running = false
    loadId++
    stopInterval()
    clear(wakeTimer); clear(retryTimer); clear(readyTimer)
    wakeTimer = retryTimer = readyTimer = null
    doc.removeEventListener('visibilitychange', onVisibility)
    state = 'idle'
  }
  return {
    subscribe(listener: (s: WakeState) => void) {
      listeners.add(listener)
      if (listeners.size === 1) start()
      listener(state)
      return () => { listeners.delete(listener); if (listeners.size === 0) stop() }
    },
    get state() { return state },
    get timerRunning() { return interval !== null },
  }
}
let shared: ReturnType<typeof createKeepalive> | null = null
/** The app-wide instance. Subscribe once from the shell; the returned function unsubscribes (and stops the timers when it is the last). */
export function subscribeKeepalive(listener: (s: WakeState) => void): () => void {
  shared ??= createKeepalive()
  return shared.subscribe(listener)
}
