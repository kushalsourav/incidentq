'use client'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import type { RepairExplanation, RepairPlan } from './RepairPreview'

export type RepairResponse = { run_id: string | null; run_version: string | null; at: string | null; plan: RepairPlan; explanation: RepairExplanation | null }
/** The rule-based repair plan for a saved case (nothing is executed). */
export function useRepairPlan(incidentId: string, runId: string | null | undefined) {
  const [state, setState] = useState<{ data: RepairResponse | null; error: boolean; loading: boolean }>({ data: null, error: false, loading: true })
  useEffect(() => {
    setState({ data: null, error: false, loading: true })
    let cancelled = false
    api<RepairResponse>(`/api/incidents/${encodeURIComponent(incidentId)}/repair-plan${runId ? `?run_id=${encodeURIComponent(runId)}` : ''}`)
      .then(d => { if (!cancelled) setState({ data: d, error: false, loading: false }) }).catch(() => { if (!cancelled) setState({ data: null, error: true, loading: false }) })
    return () => { cancelled = true }
  }, [incidentId, runId])
  return state
}
