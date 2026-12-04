import { Suspense } from 'react'
import { LabHome } from '@/components/lab/LabHome'
export default function HowItWorksPage() {
  return <Suspense fallback={null}><LabHome /></Suspense>
}
