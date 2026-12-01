import { Suspense } from 'react'
import { LabHome } from '@/components/lab/LabHome'
export default function LabPage() {
  return <Suspense fallback={null}><LabHome /></Suspense>
}
