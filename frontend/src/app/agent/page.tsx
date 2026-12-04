import { Suspense } from 'react'
import { AgentScreen } from '@/components/agent/AgentScreen'
export default function AgentPage() {
  return <Suspense fallback={null}><AgentScreen /></Suspense>
}
