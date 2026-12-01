'use client'
import { useEffect, useMemo, useState } from 'react'
import { api } from './api'
import type { OrchEvent } from './live'

export type HealthStatus = 'healthy' | 'slower' | 'degraded' | 'no_data'
export type HealthService = { service: string; status: HealthStatus; metric: string | null; value: number | null; baseline: number | null; ratio: number | null; first_changed_at: string | null; kind?: string; evidence_ids?: string[] }
export type Health = { counts: Record<HealthStatus, number>; first_to_change: string | null; changed_together: number; services: HealthService[]; at?: string | null }

export const SEVERITY: Record<HealthStatus, number> = { degraded: 0, slower: 1, healthy: 2, no_data: 3 }
export const sortServices = (xs: HealthService[]) => [...xs].sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status] || (a.first_changed_at ?? '9').localeCompare(b.first_changed_at ?? '9') || a.service.localeCompare(b.service))

export const fetchHealth = (incidentId: string, at?: string | null) => api<Health>(`/api/incidents/${encodeURIComponent(incidentId)}/health${at ? `?at=${encodeURIComponent(at)}` : ''}`)
export function useHealth(incidentId: string | null, at?: string | null, enabled = true): { health: Health | null; error: boolean } {
  const [state, setState] = useState<{ health: Health | null; error: boolean }>({ health: null, error: false })
  useEffect(() => {
    setState({ health: null, error: false })
    if (!incidentId || !enabled) return
    let cancelled = false
    fetchHealth(incidentId, at).then(h => { if (!cancelled) setState({ health: h, error: false }) }).catch(() => { if (!cancelled) setState({ health: null, error: true }) })
    return () => { cancelled = true }
  }, [incidentId, at, enabled])
  return state
}

/** The board as the live events built it: each `health_changed` event carries the services whose status changed. */
export function healthFromEvents(events: OrchEvent[]): Health | null {
  const evs = events.filter(e => e.kind === 'health_changed')
  if (!evs.length) return null
  const map = new Map<string, HealthService>()
  for (const e of evs) for (const s of e.data.services as HealthService[]) map.set(s.service, s)
  const services = sortServices([...map.values()])
  const counts = { degraded: 0, slower: 0, healthy: 0, no_data: 0 } as Record<HealthStatus, number>
  services.forEach(s => { counts[s.status] += 1 })
  const last = evs[evs.length - 1].data
  return { counts, first_to_change: last.first_to_change ?? null, changed_together: last.changed_together ?? 0, services, at: last.at }
}
export const useHealthFromEvents = (events: OrchEvent[]) => useMemo(() => healthFromEvents(events), [events])
