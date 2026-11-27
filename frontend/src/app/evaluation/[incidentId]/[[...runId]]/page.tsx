import { notFound } from 'next/navigation'
import { EvaluationScreen } from '@/components/screens'

export default async function EvaluationPage({ params }: { params: Promise<{ incidentId: string; runId?: string[] }> }) {
  const { incidentId, runId } = await params
  if ((runId?.length ?? 0) > 1) notFound()
  return <EvaluationScreen incidentId={incidentId} runId={runId?.[0]} />
}
