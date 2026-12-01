'use client'
import { useEffect, useState } from 'react'
import { cachedGet } from '@/lib/cases'
import type { Story } from '@/lib/outage'

/** The text evidence of a case as a timeline (lanes, markers, tracker counts). Null while loading or when it cannot be read. */
export function useStory(incidentId: string): { story: Story | null; loading: boolean } {
  const [state, setState] = useState<{ story: Story | null; loading: boolean }>({ story: null, loading: true })
  useEffect(() => {
    let cancelled = false
    setState({ story: null, loading: true })
    cachedGet<Story>(`/api/incidents/${encodeURIComponent(incidentId)}/story`).then(s => { if (!cancelled) setState({ story: s, loading: false }) }).catch(() => { if (!cancelled) setState({ story: null, loading: false }) })
    return () => { cancelled = true }
  }, [incidentId])
  return state
}
