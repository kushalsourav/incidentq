'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ClipboardCheck } from '@/components/ui/icons'
import { api, isActive, type Evaluation, type Run } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { StatusBadge } from './RunReport'
import { ScoreCard } from './ScoreCard'
import { useReadOnly, writeGuard } from './readOnly'

type Props = { incidentId: string; runId?: string; onChanged?: () => void }

export function EvaluationLab({ incidentId, runId, onChanged }: Props) {
  const readOnly = useReadOnly()
  const [runs, setRuns] = useState<Run[]>([])
  const [loaded, setLoaded] = useState(false)
  const [history, setHistory] = useState<Evaluation[]>([])
  const [selectedEval, setSelectedEval] = useState<string>('')
  const [report, setReport] = useState<Evaluation | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const selectedRun = runs.find(r => r.id === (runId ?? runs[0]?.id))

  const loadRuns = useCallback(async () => {
    try { setRuns((await api<{ items: Run[] }>(`/api/incidents/${encodeURIComponent(incidentId)}/investigations`)).items) }
    catch (e) { setError(message(e)) } finally { setLoaded(true) }
  }, [incidentId])
  useEffect(() => { setLoaded(false); void loadRuns() }, [loadRuns])

  const loadHistory = useCallback(async (id: string, select?: string) => {
    const items = (await api<{ items: Evaluation[] }>(`/api/investigations/${encodeURIComponent(id)}/evaluations`)).items
    setHistory(items); setSelectedEval(select ?? items[0]?.id ?? '')
  }, [])
  useEffect(() => {
    setHistory([]); setReport(null); setSelectedEval('')
    if (selectedRun) loadHistory(selectedRun.id).catch(e => setError(message(e)))
  }, [selectedRun?.id, loadHistory]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!selectedEval) { setReport(null); return }
    api<Evaluation>(`/api/evaluations/${encodeURIComponent(selectedEval)}`).then(setReport).catch(e => setError(message(e)))
  }, [selectedEval])

  const evaluate = async () => {
    if (!selectedRun) return
    setBusy(true); setError('')
    try {
      const created = await api<Evaluation>(`/api/investigations/${encodeURIComponent(selectedRun.id)}/evaluations`, { method: 'POST' })
      await loadHistory(selectedRun.id, created.id); await loadRuns(); onChanged?.()
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  const [proposalId, setProposalId] = useState('')
  const propose = async (evaluationId: string) => {
    setBusy(true); setError('')
    try { const p = await api<{ id: string }>(`/api/evaluations/${encodeURIComponent(evaluationId)}/proposals`, { method: 'POST' }); setProposalId(p.id) } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  const active = selectedRun ? isActive(selectedRun.status) : false
  return <section className="studio">
    <div className="panel">
      <div className="panel-title"><div><h2>Evaluation Lab</h2><small>Deterministic metrics computed from the saved run. No model is called.</small></div>
        <button type="button" className="primary" {...writeGuard(readOnly, !selectedRun || active || busy)} onClick={() => void evaluate()}><ClipboardCheck size={14} />{busy ? 'Evaluating…' : history.length ? 'Re-evaluate' : 'Evaluate run'}</button></div>
      {active && <p className="hint" role="status">This run has not finished. Evaluate after it reaches a final status.</p>}
      {error && <div className="error" role="alert">{error}</div>}
      <div className="runlist">
        {!loaded && <p className="empty">Loading runs…</p>}
        {loaded && runs.length === 0 && <p className="empty">No investigation runs to evaluate. Run an investigation first.</p>}
        {runs.map(r => <Link key={r.id} href={hrefFor({ screen: 'evaluation', incidentId, runId: r.id })} className={'runitem' + (r.id === selectedRun?.id ? ' active' : '')}>
          <StatusBadge status={r.status} /><span>{new Date(r.created_at).toLocaleString()}</span><small className="muted">{r.model_id} · {r.agent_config_version}</small>
          <small className="muted">{r.latest_evaluation ? `${r.latest_evaluation.verification_status}, ${r.latest_evaluation.overall_score != null ? r.latest_evaluation.overall_score.toFixed(1) : 'not scored'}` : 'not evaluated'}</small></Link>)}
      </div>
    </div>
    {selectedRun && <div className="panel">
      <div className="panel-title"><div><h2>Scorecard</h2><small>Run {selectedRun.id} · <Link href={hrefFor({ screen: 'investigate', incidentId, runId: selectedRun.id })}>open trace</Link></small></div></div>
      {history.length > 1 && <div className="history" aria-label="Evaluation history">{history.map((h, i) => <button type="button" key={h.id} className={'hist' + (h.id === selectedEval ? ' active' : '')} onClick={() => setSelectedEval(h.id)}>
        {i === 0 ? 'Latest' : `Earlier ${i}`} · {h.overall_score != null ? h.overall_score.toFixed(1) : 'not scored'}</button>)}</div>}
      {report && report.failures.length > 0 && <div className="flex flex-wrap items-center gap-2 px-4 pt-3 text-body-s">
        <button type="button" className="ghost" {...writeGuard(readOnly, busy)} onClick={() => void propose(report.id)}>Create improvement proposal</button>
        {proposalId && <Link href="/improvements">Proposal {proposalId} created. Open the Improvement Loop →</Link>}</div>}
      {report ? <ScoreCard evaluation={report} /> : <p className="empty">{history.length ? 'Loading evaluation…' : 'This run has not been evaluated yet.'}</p>}
    </div>}
  </section>
}
