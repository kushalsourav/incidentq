import { notFound } from 'next/navigation'
import { InvestigateScreen } from '@/components/screens'

export default async function InvestigatePage({ params }: { params: Promise<{ incidentId: string; runId?: string[] }> }) {
  const { incidentId, runId } = await params
  if ((runId?.length ?? 0) > 1) notFound()
  return <InvestigateScreen incidentId={incidentId} runId={runId?.[0]} />
}
