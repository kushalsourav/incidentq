'use client'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { type Evaluation, type Evidence, type Incident, type Run, type Step } from '@/lib/api'
import { cachedGet, clearCaseCache, pickLatestRun, type CaseSummary } from '@/lib/cases'
import { buildReplay, type Replay } from '@/lib/replay'
import type { ScoringConfig } from '@/lib/judge'

export const CHAPTERS = [
  { id: 'alert', n: 1, title: 'The alert' },
  { id: 'investigation', n: 2, title: 'The investigation' },
  { id: 'verdict', n: 3, title: 'The verdict' },
  { id: 'cross-examination', n: 4, title: 'The cross-examination' },
  { id: 'getting-better', n: 5, title: 'Getting better' },
] as const
export type ChapterId = typeof CHAPTERS[number]['id']

export type Load<T> = { status: 'loading' | 'ready' | 'error'; data: T | null; error?: string }

export type CaseData = {
  incident: Incident
  summary: CaseSummary
  runs: Run[]
  /** Run currently shown in chapters 2 to 4. Null when the case has no saved run. */
  run: Run | null
  setRunId: (id: string) => void
  steps: Load<Step[]>
  /** Plain-language replay model of the selected run (empty until the steps are loaded). */
  replay: Replay
  evaluation: Load<Evaluation | null>
  /** Full evaluations by run id for the runs of this case (filled in as they load). Used for outcomes in pickers and the race. */
  evalByRun: Record<string, Evaluation>
  /** Chapters 3 to 5 stay locked until the replay has ended, was skipped, or the reader scrolled to them and waited. */
  replayDone: boolean
  unlock: () => void
  /** "Skip to verdict" asked from outside the replay (the locked chapters). */
  skipRequest: number
  skipReplay: () => void
  /** Active scoring rules (weights, cap). Null if unavailable; the UI then skips the capped-score animation detail. */
  scoring: ScoringConfig | null
  /** Reload this case's runs, steps and evaluation (after a write such as running the judge). */
  refresh: () => void
  /** Evidence rows by id, loaded on demand for citations. */
  evidence: Record<string, Evidence>
  ensureEvidence: (ids: string[]) => void
  /** Evidence currently being pointed at from another chapter (footnote click). `n` changes on every request so repeats re-pulse. */
  focus: { id: string; n: number } | null
  focusEvidence: (id: string) => void
  /** Starts the replay when set (e.g. by "Watch the investigation"). */
  playRequest: number
  requestPlay: () => void
  scrollToChapter: (id: ChapterId) => void
}
const Ctx = createContext<CaseData | null>(null)
export const useCase = () => { const v = useContext(Ctx); if (!v) throw new Error('useCase must be used inside <CaseProvider>'); return v }

export function scrollToChapter(id: ChapterId) {
  document.getElementById(`chapter-${id}`)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
}

export function CaseProvider({ incident, summary, children }: { incident: Incident; summary: CaseSummary; children: ReactNode }) {
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => { clearCaseCache(); setTick(t => t + 1) }, [])
  const runs = useMemo(() => [...summary.runs].sort((a, b) => b.created_at.localeCompare(a.created_at)), [summary.runs])
  const [runId, setRunId] = useState<string | null>(() => pickLatestRun(runs)?.id ?? null)
  const run = useMemo(() => runs.find(r => r.id === runId) ?? null, [runs, runId])
  const [steps, setSteps] = useState<Load<Step[]>>({ status: 'loading', data: null })
  const [evaluation, setEvaluation] = useState<Load<Evaluation | null>>({ status: 'loading', data: null })
  const [evidence, setEvidence] = useState<Record<string, Evidence>>({})
  const [focus, setFocus] = useState<CaseData['focus']>(null)
  const [playRequest, setPlayRequest] = useState(0)
  const [evalByRun, setEvalByRun] = useState<Record<string, Evaluation>>(summary.evals)
  const [replayDone, setReplayDone] = useState(false)
  const unlock = useCallback(() => setReplayDone(true), [])
  const [skipRequest, setSkipRequest] = useState(0)
  const skipReplay = useCallback(() => setSkipRequest(n => n + 1), [])
  useEffect(() => { setReplayDone(false) }, [runId])
  // A run that appears while the page is open (a new investigation) is shown as soon as the case reloads.
  useEffect(() => { if (!runId || !runs.some(r => r.id === runId)) setRunId(pickLatestRun(runs)?.id ?? null) }, [runs]) // eslint-disable-line react-hooks/exhaustive-deps
  const [scoring, setScoring] = useState<ScoringConfig | null>(null)
  useEffect(() => { cachedGet<ScoringConfig>('/api/scoring-config').then(setScoring).catch(() => setScoring(null)) }, [])

  useEffect(() => {
    if (!run) { setSteps({ status: 'ready', data: [] }); setEvaluation({ status: 'ready', data: null }); return }
    let cancelled = false
    setSteps({ status: 'loading', data: null }); setEvaluation({ status: 'loading', data: null })
    const id = encodeURIComponent(run.id)
    cachedGet<{ items: Step[] }>(`/api/investigations/${id}/steps`)
      .then(r => { if (!cancelled) setSteps({ status: 'ready', data: [...r.items].sort((a, b) => a.ordinal - b.ordinal) }) })
      .catch(e => { if (!cancelled) setSteps({ status: 'error', data: null, error: String(e instanceof Error ? e.message : e) }) })
    // The newest evaluation of this run, read through the owner route so held-out metrics are not hidden from the person reviewing the case.
    cachedGet<{ items: Evaluation[] }>(`/api/investigations/${id}/evaluations`)
      .then(async r => {
        const newest = [...r.items].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
        const full = newest ? await cachedGet<Evaluation>(`/api/evaluations/${encodeURIComponent(newest.id)}`).catch(() => newest) : null
        if (!cancelled) setEvaluation({ status: 'ready', data: full })
      })
      .catch(e => { if (!cancelled) setEvaluation({ status: 'error', data: null, error: String(e instanceof Error ? e.message : e) }) })
    return () => { cancelled = true }
  }, [run, tick])

  useEffect(() => {
    let cancelled = false
    runs.forEach(r => {
      const id = r.latest_evaluation?.id
      if (!id || evalByRun[r.id]) return
      cachedGet<Evaluation>(`/api/evaluations/${encodeURIComponent(id)}`).then(ev => { if (!cancelled) setEvalByRun(prev => ({ ...prev, [r.id]: ev })) }).catch(() => { /* the run keeps a summary-based outcome */ })
    })
    return () => { cancelled = true }
  }, [runs]) // eslint-disable-line react-hooks/exhaustive-deps

  const ensureEvidence = useCallback((ids: string[]) => {
    const missing = ids.filter(i => !(i in evidence))
    if (!missing.length) return
    missing.forEach(id => cachedGet<Evidence>(`/api/evidence/${encodeURIComponent(id)}`).then(row => setEvidence(prev => prev[id] ? prev : { ...prev, [id]: row })).catch(() => { /* a missing row stays unresolved */ }))
  }, [evidence])
  const focusEvidence = useCallback((id: string) => { scrollToChapter('investigation'); setFocus(f => ({ id, n: (f?.n ?? 0) + 1 })) }, [])
  const requestPlay = useCallback(() => setPlayRequest(n => n + 1), [])

  const replay = useMemo(() => buildReplay(run, steps.data ?? []), [run, steps.data])
  const value = useMemo<CaseData>(() => ({ incident, summary, runs, run, setRunId, steps, replay, evaluation, evalByRun, replayDone, unlock, skipRequest, skipReplay, scoring, refresh, evidence, ensureEvidence, focus, focusEvidence, playRequest, requestPlay, scrollToChapter }),
    [incident, summary, runs, run, steps, replay, evaluation, evalByRun, replayDone, unlock, skipRequest, skipReplay, scoring, refresh, evidence, ensureEvidence, focus, focusEvidence, playRequest, requestPlay])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
