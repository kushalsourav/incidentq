import { notFound } from 'next/navigation'
import { IncidentsScreen } from '@/components/screens'

export default async function IncidentsPage({ params }: { params: Promise<{ incidentId?: string[] }> }) {
  const { incidentId } = await params
  if ((incidentId?.length ?? 0) > 1) notFound()
  return <IncidentsScreen incidentId={incidentId?.[0]} />
}
