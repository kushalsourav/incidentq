'use client'
import { useEffect, useState } from 'react'
import type { Incident } from '@/lib/api'
import { classifyRun, loadCaseSummary, type CaseSummary } from '@/lib/cases'

/** Load a summary per incident with limited concurrency; results arrive progressively. Failed cases are reported in `failed`. */
export function useCaseSummaries(incidents: Incident[], concurrency = 6) {
  const [summaries, setSummaries] = useState<Record<string, CaseSummary>>({})
  const [failed, setFailed] = useState<Record<string, true>>({})
  useEffect(() => {
    let cancelled = false
    const queue = [...incidents]
    const worker = async () => {
      while (!cancelled) {
        const next = queue.shift()
        if (!next) return
        try {
          const s = await loadCaseSummary(next)
          if (!cancelled) setSummaries(prev => ({ ...prev, [next.id]: s }))
        } catch {
          if (!cancelled) {
            setFailed(prev => ({ ...prev, [next.id]: true }))
            setSummaries(prev => ({ ...prev, [next.id]: { symptom: next.title, services: [], componentCount: null, start: next.created_at, signal: { values: [], label: '' }, outcome: classifyRun(null), runs: [], evals: {}, symptomAt: null, symptomNode: null, symptomMetric: null, alertRow: null } }))
          }
        }
      }
    }
    for (let i = 0; i < concurrency; i++) void worker()
    return () => { cancelled = true }
  }, [incidents, concurrency])
  return { summaries, failed }
}

/** Single-case version used by the Case File page. */
export function useCaseSummary(incident: Incident | undefined, reloadKey = 0) {
  const [summary, setSummary] = useState<CaseSummary | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!incident) return
    let cancelled = false
    setError('')
    if (reloadKey === 0) setSummary(null)  // a reload keeps the page on screen and swaps the data in
    loadCaseSummary(incident).then(s => { if (!cancelled) setSummary(s) }).catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [incident, reloadKey])
  return { summary, error }
}
