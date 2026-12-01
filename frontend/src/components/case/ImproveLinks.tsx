'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Card, CardHeader, Chip } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { Proposal } from '@/lib/api'
import { cachedGet } from '@/lib/cases'
import { listRuns, type OrchRun } from '@/lib/live'
import { useCase } from './CaseContext'

/** Runs of the improver agent that started from this case's failures (through a saved proposal), and the versions they drafted. */
export function ImproveLinks() {
  const { incident } = useCase()
  const [runs, setRuns] = useState<OrchRun[] | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all([cachedGet<{ items: Proposal[] }>('/api/proposals').then(r => r.items).catch(() => [] as Proposal[]), listRuns().catch(() => [] as OrchRun[])]).then(([props, all]) => {
      if (cancelled) return
      const mine = new Set(props.filter(p => p.incident_id === incident.id).map(p => p.id))
      setRuns(all.filter(r => (r.proposal_id && mine.has(r.proposal_id)) || r.incident_id === incident.id))
    })
    return () => { cancelled = true }
  }, [incident.id])
  if (!runs || runs.length === 0) return null
  return <Card variant="outlined" className="mt-6 space-y-2">
    <CardHeader overline="From this case" title="The improver agent worked on its failures" supporting="Each run is stored, and it replays step by step." />
    <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{runs.map(r => <li key={r.id}><Link href={`/live?run=${encodeURIComponent(r.id)}`} className="no-underline hover:no-underline">
      <Chip icon={<Icon name="sensors" size={16} />}>{r.candidate_version ? `Drafted ${r.candidate_version}` : 'Improver run'}{r.outcome ? `, ${r.outcome.replace(/_/g, ' ')}` : ''}</Chip></Link></li>)}</ul>
  </Card>
}
