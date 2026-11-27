import { GraphScreen } from '@/components/screens'

export default async function GraphPage({ params }: { params: Promise<{ incidentId: string }> }) {
  const { incidentId } = await params
  return <GraphScreen incidentId={incidentId} />
}
