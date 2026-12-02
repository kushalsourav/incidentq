'use client'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Button, LinearProgress } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { postJson } from '@/lib/api'
import { derive, getBudget, lastOf, useRunStream, type Budget, type OrchRun } from '@/lib/live'
import { modelField, useModels } from '@/lib/models'
import { isPublicOutage } from '@/lib/outage'
import { ModelPicker } from '../ModelPicker'
import { useCase } from './CaseContext'

/**
 * Starts an investigation of this case: the investigator reads the evidence, the referee judges the answer and the repair planner reports.
 * No improvement loop runs and nothing is changed anywhere. Shows the model budget before it starts, and what the agent is doing while it works.
 */
export function InvestigateCard() {
  const { incident } = useCase()
  const { health } = useApp()
  const readOnly = !!health?.read_only
  const { choice: picked } = useModels()
  const [budget, setBudget] = useState<Budget | null | undefined>(undefined)
  const [runId, setRunId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { events, ended } = useRunStream(runId, null)
  const views = useMemo(() => derive(events), [events])
  const finished = lastOf(events, 'run_finished')?.data
  useEffect(() => { getBudget(undefined, picked).then(setBudget).catch(() => setBudget(null)) }, [picked])
  useEffect(() => { if (finished || ended) { const t = window.setTimeout(() => window.dispatchEvent(new Event('iiq:case-changed')), 400); return () => window.clearTimeout(t) } }, [finished, ended])

  const model = (health as (typeof health & { model?: { policy: string } }) | null)?.model
  const ownData = incident.source_kind === 'user-upload' && model?.policy === 'free_only'
  const noModel = health ? !health.ai_investigator_available : false
  const left = budget?.available && budget.limited ? budget.remaining : null
  const need = budget?.estimate?.investigation_only
  const tooFew = left != null && need != null && left < need

  const start = async () => {
    setBusy(true); setError('')
    try {
      const r = await postJson<OrchRun>('/api/orchestrator/runs', { mode: 'live', incident_id: incident.id, full_loop: false, investigate_anyway: true, suggest_only: true, ...modelField(picked) })
      setRunId(r.id)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const working = !!runId && !finished && !ended
  const line = Object.values(views).find(v => v.state === 'running')?.line
  const failed = finished?.outcome === 'failed' || finished?.status === 'failed'

  if (readOnly) return <p className="m-0 text-body-m text-on-surface-variant">This is a read-only demo, so a new investigation cannot be started.</p>
  return <div className="space-y-3">
    {ownData ? <p className="m-0 text-body-m text-on-surface-variant"><Icon name="lock" size={18} className="mr-1 align-text-bottom" />This case holds your own data. The configured model is a free hosted one that may keep what it receives, so nothing is sent to it. Connect a model you trust to investigate this case.</p>
      : noModel ? <p className="m-0 text-body-m text-on-surface-variant"><Icon name="info" size={18} className="mr-1 align-text-bottom" />{health?.ai_investigator_reason?.startsWith('Read-only') ? 'This is a read-only demo.' : 'No investigator model is set up on this machine, so an investigation cannot be started here.'}</p>
      : <>
        {!working && <p className="m-0 text-body-m text-on-surface-variant">No one has investigated this case yet. The investigator reads the evidence, the referee checks its answer, and nothing in {isPublicOutage(incident) ? 'the provider\u2019s' : 'your'} systems is touched.</p>}
        {working && <div aria-live="polite" className="space-y-2"><LinearProgress indeterminate label="Investigating" /><p className="m-0 flex items-center gap-2 text-body-m text-on-surface">{line || 'Starting\u2026'}</p></div>}
        {finished && !working && <p className="m-0 text-body-m text-on-surface" role="status">{failed ? (finished.message ?? 'The investigation stopped because of an error.') : 'The investigation is done. The answer and the referee\u2019s check are below.'}</p>}
        {!working && !finished && <div className="flex flex-wrap items-center gap-3">
          <ModelPicker disabled={busy} />
          <Button variant="filled" onClick={start} disabled={busy || tooFew} icon={<Icon name={busy ? 'progress_activity' : 'search'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{busy ? 'Starting\u2026' : 'Investigate'}</Button>
          {budget === undefined ? null : budget?.available && budget.limited
            ? <span className="text-label-m text-on-surface-variant">Free-model requests left today: <b className="font-medium text-on-surface">{budget.remaining}</b>{need != null ? `. An investigation uses up to ${need}.` : '.'}{tooFew ? ` Not enough for it today; the count resets at ${budget.resets_at ?? '00:00 UTC'}.` : ''}</span>
            : budget?.available === false ? <span className="text-label-m text-on-surface-variant">{budget.reason}</span> : null}
        </div>}
      </>}
    {error && <p className="m-0 text-body-m text-error" role="alert">{error}</p>}
  </div>
}
