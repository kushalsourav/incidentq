import { CaseFile } from '@/components/case/CaseFile'
function decode(value: string) { try { return decodeURIComponent(value) } catch { return value } }
export default async function CasePage({ params }: { params: Promise<{ incidentId: string }> }) {
  const { incidentId } = await params
  return <CaseFile incidentId={decode(incidentId)} />
}
