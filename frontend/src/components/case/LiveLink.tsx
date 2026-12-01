'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Button, LinkButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { caseKind } from '@/lib/cases'
import { listRuns, startLive } from '@/lib/live'
import { useCase } from './CaseContext'

/** Live is reached from a case: a streamed copy opens its own run; a real dataset case can be streamed again. */
export function LiveLink() {
  const { incident } = useCase()
  const { health } = useApp()
  const router = useRouter()
  const [runId, setRunId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const streamed = incident.id.startsWith('live_')
  useEffect(() => { if (streamed) listRuns().then(r => setRunId(r.find(x => x.incident_id === incident.id)?.id ?? null)).catch(() => setRunId(null)) }, [streamed, incident.id])
  if (streamed) return runId ? <LinkButton variant="outlined" href={`/live?run=${encodeURIComponent(runId)}`} icon={<Icon name="sensors" size={18} />}>Open this run on Live</LinkButton> : null
  if (caseKind(incident) !== 'real' || health?.read_only) return null
  const go = async () => {
    setBusy(true); setError('')
    try { const r = await startLive(30, { issue: incident.id, fullLoop: false }); router.push(`/live?run=${encodeURIComponent(r.id)}`) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }
  return <span className="inline-flex flex-wrap items-center gap-2"><Button variant="outlined" disabled={busy} onClick={go} icon={<Icon name={busy ? 'progress_activity' : 'sensors'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{busy ? 'Starting\u2026' : 'Stream this case live'}</Button>
    {error && <span className="text-body-s text-error" role="alert">{error}</span>}</span>
}
