import { XRayScreen } from '@/components/screens'
export default async function XRayPage({ params, searchParams }: { params: Promise<{ incidentId: string }>; searchParams: Promise<{ evidence?: string | string[] }> }) {
  const { incidentId } = await params
  const { evidence } = await searchParams
  return <XRayScreen incidentId={incidentId} evidenceId={(Array.isArray(evidence) ? evidence[0] : evidence) || undefined} />
}
