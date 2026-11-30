import { GraphScreen } from '@/components/screens'
export default async function GraphPage({ params, searchParams }: { params: Promise<{ incidentId: string }>; searchParams: Promise<{ evidence?: string | string[] }> }) {
  const { incidentId } = await params
  const { evidence } = await searchParams
  return <GraphScreen incidentId={incidentId} evidenceId={(Array.isArray(evidence) ? evidence[0] : evidence) || undefined} />
}
