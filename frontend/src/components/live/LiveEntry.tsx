'use client'
import { useEffect, useState } from 'react'
import { Card, Chip, LinkButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { listRuns, type OrchRun } from '@/lib/live'

/** Entry to the Live screen on the Cases page, with the latest saved run. */
export function LiveEntry() {
  const [latest, setLatest] = useState<OrchRun | null | undefined>(undefined)
  useEffect(() => { listRuns().then(r => setLatest(r[0] ?? null)).catch(() => setLatest(null)) }, [])
  return <Card variant="outlined" className="mb-6 flex flex-wrap items-center gap-4">
    <Icon name="sensors" size={28} className="text-primary" />
    <div className="min-w-[240px] flex-1"><h2 className="m-0 text-title-m text-on-surface">Live</h2>
      <p className="m-0 text-body-m text-on-surface-variant">Stream a real AWS issue in, and watch the detector, the investigator agent, the referee and the improver agent work on it.</p></div>
    {latest && <Chip icon={<Icon name="history" size={16} />} href={`/live?run=${encodeURIComponent(latest.id)}`}>Latest run: {latest.status === 'running' ? 'running now' : latest.status === 'awaiting_approval' ? 'waiting for a decision' : (latest.outcome ?? latest.status).replace(/_/g, ' ')}</Chip>}
    <LinkButton variant="filled" href="/live" icon={<Icon name="play_arrow" size={18} />}>Open Live</LinkButton>
  </Card>
}
