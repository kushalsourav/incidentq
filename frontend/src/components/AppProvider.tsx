'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type Health, type Incident, type Run } from '@/lib/api'

export type Reliability = { evaluated: number; verified: number; mean: number | null; /** Saved investigation runs across all incidents. */ runs?: number }

export type AppState = {
  incidents: Incident[]
  health: Health | null
  connected: boolean
  loaded: boolean
  error: string
  setError: (message: string) => void
  reliability: Reliability | null
  reload: () => Promise<void>
  refreshStats: () => void
  unread: number | null
  refreshNotifications: () => void
}

const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const value = useContext(Ctx)
  if (!value) throw new Error('useApp must be used inside <AppProvider>')
  return value
}

/** Like useApp, but returns null outside <AppProvider> instead of throwing (used by the read-only helper, which must not break isolated component tests). */
export function useOptionalApp(): AppState | null {
  return useContext(Ctx)
}
/** Shared client state: incident list, API health and the evaluation-derived stat. Data comes only from the FastAPI backend. */
export function AppProvider({ children }: { children: ReactNode }) {
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [health, setHealth] = useState<Health | null>(null)
  const [connected, setConnected] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [reliability, setReliability] = useState<Reliability | null>(null)
  const [tick, setTick] = useState(0)
  const [unread, setUnread] = useState<number | null>(null)
  const [ntick, setNtick] = useState(0)

  const reload = useCallback(async () => {
    try {
      const [h, list] = await Promise.all([api<Health>('/health'), api<{ items: Incident[] }>('/api/incidents')])
      setHealth(h); setIncidents(list.items); setConnected(true); setError('')
    } catch (e) {
      setConnected(false); setHealth(null)
      setError(`Could not connect to the local API: ${e instanceof Error ? e.message : String(e)}`)
    } finally { setLoaded(true) }
  }, [])
  useEffect(() => { void reload() }, [reload])

  // Derived only from stored evaluations: the latest evaluation of each run that has a score.
  useEffect(() => {
    if (!incidents.length) { setReliability(null); return }
    let cancelled = false
    Promise.all(incidents.map(i => api<{ items: Run[] }>(`/api/incidents/${encodeURIComponent(i.id)}/investigations`).then(r => r.items)))
      .then(groups => {
        if (cancelled) return
        const latest = groups.flat().map(r => r.latest_evaluation).filter((e): e is NonNullable<Run['latest_evaluation']> => !!e && e.overall_score != null)
        setReliability({
          runs: groups.flat().length, evaluated: latest.length, verified: latest.filter(e => e.verification_status === 'verified').length,
          mean: latest.length ? latest.reduce((a, e) => a + (e.overall_score as number), 0) / latest.length : null,
        })
      }).catch(() => { if (!cancelled) setReliability(null) })
    return () => { cancelled = true }
  }, [incidents, tick])

  // Unread notifications: polled every 30 s; null until the API answers (never shown as zero without data).
  useEffect(() => {
    let cancelled = false
    const pull = () => api<{ unread: number }>('/api/notifications?limit=1').then(r => { if (!cancelled) setUnread(r.unread) }).catch(() => { if (!cancelled) setUnread(null) })
    pull()
    const t = setInterval(pull, 30_000)
    return () => { cancelled = true; clearInterval(t) }
  }, [ntick])
  const refreshNotifications = useCallback(() => setNtick(t => t + 1), [])
  const refreshStats = useCallback(() => setTick(t => t + 1), [])
  const value = useMemo<AppState>(() => ({ incidents, health, connected, loaded, error, setError, reliability, reload, refreshStats, unread, refreshNotifications }),
    [incidents, health, connected, loaded, error, reliability, reload, refreshStats, unread, refreshNotifications])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
