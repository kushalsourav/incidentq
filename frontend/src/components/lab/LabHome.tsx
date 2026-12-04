'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo } from 'react'
import { useApp } from '@/components/AppProvider'
import { FadeUp } from '@/components/motion'
import { PageHeader } from '@/components/shell'
import { Banner, Card, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { TOUR_CASE } from '@/config/featured'
import { FAMILY_WORDS, NODE_BY_ID, type NodeId } from '@/lib/machine'
import { hrefFor } from '@/lib/nav'
import { Machine } from './Machine'
import { useCaseFlow, useIdleLabels, useShared } from './useMachine'
/** How it works: one animated diagram of the whole product. Selecting a part says what it is and what it may do; `?open=` and `?case=` make that linkable. */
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
  const go = useCallback((o: NodeId | null, c: string) => router.replace(hrefFor({ screen: 'how', open: o ?? undefined, incidentId: c || undefined }), { scroll: false }), [router])
  useEffect(() => { if (loaded && incidents.length && !wanted && caseId) go(open, caseId) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const node = open ? NODE_BY_ID[open] : null
  return <div className="space-y-6">
    <PageHeader title="How it works" supporting="An agent investigates, a referee with no AI checks every claim, and a better version goes live only after it proves itself on unseen cases and a person agrees. Send a case through it to watch, or select any part." />
    {loaded && !connected && <Banner icon={<Icon name="cloud_off" />}>The investigation service is not reachable, so the counts and cases below cannot load.</Banner>}
    {!loaded ? <Skeleton className="h-[520px] w-full" /> : <Machine incidents={incidents} caseId={caseId} onCase={c => go(open, c)} idle={idle} flow={flow} onOpen={id => go(id === open ? null : id, caseId)} />}
    {node && <FadeUp key={node.id}><Card variant="outlined" large className="flex flex-col gap-1"><div className="flex items-center gap-2 text-title-m text-on-surface"><Icon name={node.icon} fill />{node.title}<span className="text-label-m text-on-surface-variant">{FAMILY_WORDS[node.family]?.label}</span></div>
      <p className="m-0 text-body-m text-on-surface-variant">{node.what}</p></Card></FadeUp>}
  </div>
}
