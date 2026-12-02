'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo } from 'react'
import { useApp } from '@/components/AppProvider'
import { PageHeader } from '@/components/shell'
import { Banner, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { TOUR_CASE } from '@/config/featured'
import { NODE_BY_ID, type NodeId } from '@/lib/machine'
import { hrefFor } from '@/lib/nav'
import { LabSheet } from './LabSheet'
import { Machine } from './Machine'
import { VersionDesk } from './VersionDesk'
import { useCaseFlow, useIdleLabels, useShared } from './useMachine'

/** The Lab: one animated diagram of the whole product. Every part opens its detail in a side sheet; `?open=` and `?case=` make that linkable. */
export function LabHome() {
  const { incidents, loaded, connected } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  const shared = useShared()
  const idle = useIdleLabels(shared)
  const wanted = params.get('case') ?? ''
  const caseId = useMemo(() => (incidents.some(i => i.id === wanted) ? wanted : incidents.some(i => i.id === TOUR_CASE) ? TOUR_CASE : incidents[0]?.id ?? ''), [incidents, wanted])
  const incident = incidents.find(i => i.id === caseId)
  const flow = useCaseFlow(incident, shared)
  const openParam = params.get('open')
  const open = openParam && openParam in NODE_BY_ID ? (openParam as NodeId) : null
  const go = useCallback((o: NodeId | null, c: string) => router.replace(hrefFor({ screen: 'lab', open: o ?? undefined, incidentId: c || undefined }), { scroll: false }), [router])
  useEffect(() => { if (loaded && incidents.length && !wanted && caseId) go(open, caseId) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="space-y-6">
    <PageHeader title="The machine" supporting="Every part of IncidentIQ, what it is made of, and what it is allowed to do. Send a case through it, or select any part to open it." />
    {loaded && !connected && <Banner icon={<Icon name="cloud_off" />}>The investigation service is not reachable, so the counts and cases below cannot load.</Banner>}
    {!loaded ? <Skeleton className="h-[520px] w-full" /> : <Machine incidents={incidents} caseId={caseId} onCase={c => go(open, c)} idle={idle} flow={flow} onOpen={id => go(id, caseId)} />}
    {loaded && <VersionDesk />}
    <LabSheet nodeId={open} onClose={() => go(null, caseId)} caseId={caseId} setCase={c => go(open, c)} incidents={incidents} flow={flow} shared={shared} />
  </div>
}
