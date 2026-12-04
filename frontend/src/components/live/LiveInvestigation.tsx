'use client'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { CaseProvider } from '@/components/case/CaseContext'
import { InvestigationReplay } from '@/components/case/InvestigationReplay'
import { useCaseSummary } from '@/components/cases/useCaseSummaries'
import { Skeleton } from '@/components/ui'
import { clearCaseCache } from '@/lib/cases'
/** The map player of the case page (Now / Found / Suspects, the service map, the step-by-step log) for an investigation that is happening now. It follows the newest step while the agent works and settles on the finished picture. */
export function LiveInvestigation({ incidentId, running }: { incidentId: string; running: boolean }) {
  const { incidents, reload } = useApp()
  const incident = incidents.find(i => i.id === incidentId)
  const [tick, setTick] = useState(0)
  useEffect(() => { if (!incident) void reload() }, [incident, reload])
  useEffect(() => {
    if (!running) { clearCaseCache(); setTick(k => k + 1); return }  // one last read, for the answer
    const t = window.setInterval(() => { clearCaseCache(); setTick(k => k + 1) }, 2500)
    return () => window.clearInterval(t)
  }, [running])
  const { summary, error } = useCaseSummary(incident, tick)
  if (error) return <p className="m-0 text-body-m text-on-surface-variant" role="alert">The investigation could not be loaded: {error}</p>
  if (!incident || !summary) return <Skeleton className="h-64 w-full" />
  return <CaseProvider incident={incident} summary={summary} live={running}><InvestigationReplay /></CaseProvider>
}
