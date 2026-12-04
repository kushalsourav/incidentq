'use client'
import { useMemo } from 'react'
import { LinkButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { Card } from '@/components/ui'
import { useLookupLimit } from '@/lib/limits'
import { useRun, useRunStream } from '@/lib/live'
import { IncidentPanel, verdictOfEvents } from './IncidentPanel'
/** One incident, investigated live (or replayed from a recording): the alert, the data, the investigation, the referee's verdict, and the way on to the full verdict. */
export function SingleRun({ runId, readOnly, paced = null }: { runId: string; readOnly: boolean; paced?: number | null }) {
  const { events } = useRunStream(runId, paced)
  const key = events.filter(e => ['node_finished', 'run_finished', 'anomaly_detected', 'replay_started'].includes(e.kind)).length
  const { run } = useRun(runId, key)
  const limit = useLookupLimit()
  const verdict = useMemo(() => verdictOfEvents(events, limit), [events, limit])
  const done = run?.status === 'completed' || run?.status === 'failed' || events.some(e => e.kind === 'run_finished')
  return <div className="flex flex-col gap-6">
    <IncidentPanel run={run} events={events} readOnly={readOnly} caption="The alert" />
    {done && run?.incident_id && <Card variant="filled" large className="flex flex-wrap items-center gap-4">
      <div className="min-w-[240px] flex-1"><div className="text-title-m text-on-surface">{verdict ? `The referee's verdict: ${verdict.word}` : 'The investigation has ended.'}</div>
        <p className="m-0 text-body-m text-on-surface-variant">The full verdict shows every claim with its evidence, the proposed fix, and how the agent can learn from it.</p></div>
      <LinkButton variant="filled" href={`/incidents/${encodeURIComponent(run.incident_id)}`} icon={<Icon name="gavel" size={18} />}>See the full verdict</LinkButton>
    </Card>}
  </div>
}
