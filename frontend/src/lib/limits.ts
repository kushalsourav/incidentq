'use client'
import { useEffect, useState } from 'react'
import { api, type AgentVersions } from './api'
/** How many lookups the investigator in use may make. Read once from the versions; null until known. */
let cached: number | null = null
export function useLookupLimit(): number | null {
  const [n, setN] = useState<number | null>(cached)
  useEffect(() => {
    if (cached != null) return
    api<AgentVersions>('/api/agent-versions').then(v => { const m = v.items.find(x => x.version === v.active_version)?.limits?.max_steps ?? null; cached = m; setN(m) }).catch(() => undefined)
  }, [])
  return n
}
