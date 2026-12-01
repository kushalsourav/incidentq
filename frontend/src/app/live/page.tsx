import { Suspense } from 'react'
import { LiveScreen } from '@/components/live/LiveScreen'
export default function LivePage() {
  return <Suspense fallback={null}><LiveScreen /></Suspense>
}
