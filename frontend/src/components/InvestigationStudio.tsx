'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Play, Square } from '@/components/ui/icons'
import { api, isActive, type Health, type Run, type Step } from '@/lib/api'
import { hrefFor, useNavigate } from '@/lib/nav'
import { RunReport, StatusBadge } from './RunReport'
import { IdChip } from '@/components/ui'
import { TraceView } from './TraceView'
import { isReadOnly, writeGuard } from './readOnly'
import { plainModelReason } from '@/lib/fmt'
import { modelField, useModels } from '@/lib/models'
import { ModelPicker } from './ModelPicker'
type Props = { incidentId: string; runId?: string; health: Health | null; onChanged?: () => void; pollMs?: number }

export function InvestigationStudio({ incidentId, runId, health, onChanged, pollMs = 1000 }: Props) {
  const [runs, setRuns] = useState<Run[]>([])
  const [listLoaded, setListLoaded] = useState(false)
  const [run, setRun] = useState<Run | null>(null)
  const [steps, setSteps] = useState<Step[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const selectedId = runId ?? runs[0]?.id
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

  const loadRuns = useCallback(async () => {
    try {
      const data = await api<{ items: Run[] }>(`/api/incidents/${encodeURIComponent(incidentId)}/investigations`)
      setRuns(data.items)
    } catch (e) { setError(message(e)) } finally { setListLoaded(true) }
  }, [incidentId])

  const loadRun = useCallback(async (id: string) => {
    const [r, s] = await Promise.all([
      api<Run>(`/api/investigations/${encodeURIComponent(id)}`),
      api<{ items: Step[] }>(`/api/investigations/${encodeURIComponent(id)}/steps`),
    ])
    setRun(r); setSteps(s.items); setError('')
  }, [])

  useEffect(() => { setListLoaded(false); setRun(null); setSteps([]); void loadRuns() }, [incidentId, loadRuns])
  useEffect(() => {
    if (!selectedId) { setRun(null); setSteps([]); return }
    loadRun(selectedId).catch(e => setError(message(e)))
  }, [selectedId, loadRun])

  const status = run?.status
  useEffect(() => {
    if (!run || !isActive(run.status)) return
    const timer = setInterval(() => { loadRun(run.id).catch(e => setError(message(e))) }, pollMs)
    return () => clearInterval(timer)
  }, [run?.id, status, pollMs, loadRun]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (status && !isActive(status)) { void loadRuns(); onChanged?.() }
  }, [status]) // eslint-disable-line react-hooks/exhaustive-deps

  const readOnly = isReadOnly(health)
  const { choice: model } = useModels()
  const hasActive = runs.some(r => isActive(r.status)) || (run ? isActive(run.status) : false)
  const available = health?.ai_investigator_available === true
  const disabledReason = !health ? 'Checking the API…' : !available ? plainModelReason(health.ai_investigator_reason) : hasActive ? 'An investigation is already running for this incident.' : ''

  const start = async () => {
    setBusy(true); setError('')
    try {
      const picked = modelField(model)
      const created = await api<Run>(`/api/incidents/${encodeURIComponent(incidentId)}/investigations`, Object.keys(picked).length ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(picked) } : { method: 'POST' })
      setRun(created); setSteps([])
      navigate(hrefFor({ screen: 'investigate', incidentId, runId: created.id }))
      void loadRuns()
      await loadRun(created.id)
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  const cancel = async () => {
    if (!run) return
    try { await api(`/api/investigations/${encodeURIComponent(run.id)}/cancel`, { method: 'POST' }); await loadRun(run.id) } catch (e) { setError(message(e)) }
  }

  return <section className="studio">
    <div className="panel">
      <div className="panel-title"><div><h2>AI Investigation Studio</h2><small>Read-only tools, bounded steps, every step saved.</small></div>
        <div className="actions">
          {run && isActive(run.status) && <button type="button" className="ghost" {...writeGuard(readOnly)} onClick={() => void cancel()}><Square size={14} /> Cancel</button>}
          <ModelPicker disabled={busy} />
          <button type="button" className="primary" {...writeGuard(readOnly, busy || !!disabledReason)} onClick={() => void start()}><Play size={14} />{busy ? 'Starting…' : 'Run investigation'}</button>
        </div></div>
      {disabledReason && <p className="hint" role="status">{disabledReason}</p>}
      {error && <div className="error" role="alert">{error}</div>}
      <div className="runlist">
        {!listLoaded && <p className="empty">Loading investigations…</p>}
        {listLoaded && runs.length === 0 && <p className="empty">No investigations yet for this incident.{available ? ' Start one above.' : ''}</p>}
        {runs.map(r => <Link key={r.id} href={hrefFor({ screen: 'investigate', incidentId, runId: r.id })} className={'runitem' + (r.id === selectedId ? ' active' : '')}>
          <StatusBadge status={r.status} /><span>{new Date(r.created_at).toLocaleString()}</span><small className="muted">{r.model_id} · {r.agent_config_version}</small>
          {r.latest_evaluation && <small className="muted">evaluated: {r.latest_evaluation.overall_score != null ? r.latest_evaluation.overall_score.toFixed(1) : 'not scored'}</small>}</Link>)}
      </div>
    </div>
    {run && <div className="panel">
      <div className="panel-title"><div><h2>Report</h2><small><IdChip label="inspect run" id={run.id} /></small></div>
        {!isActive(run.status) && <Link className="primary linkbtn" href={hrefFor({ screen: 'evaluation', incidentId, runId: run.id })}>Evaluate this run →</Link>}</div>
      <RunReport run={run} />
      <div className="panel-title sub"><h2>Tool trace</h2><small>{steps.length} step(s) saved</small></div>
      <TraceView steps={steps} />
    </div>}
  </section>
}
