import { DetectionScreen } from '@/components/screens'

export default async function DetectionPage({ params }: { params: Promise<{ incidentId: string }> }) {
  const { incidentId } = await params
  return <DetectionScreen incidentId={incidentId} />
}
