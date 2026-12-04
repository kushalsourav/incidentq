'use client'
import { useEffect } from 'react'
import { useApp } from '@/components/AppProvider'
import { CaseProvider, useCase } from '@/components/case/CaseContext'
import { InvestigationReplay } from '@/components/case/InvestigationReplay'
import { useCaseSummary } from '@/components/cases/useCaseSummaries'
import { Skeleton } from '@/components/ui'
function PlayOnce() {
  const { requestPlay, steps } = useCase()
  useEffect(() => { if (steps.status === 'ready') requestPlay() }, [steps.status]) // eslint-disable-line react-hooks/exhaustive-deps
  return <InvestigationReplay />
}
/** The same NOW / FOUND / SUSPECTS player as the case page, for the incident that just finished, playing from the start. */
export function FinishedInvestigation({ incidentId }: { incidentId: string }) {
  const { incidents, reload } = useApp()
  const incident = incidents.find(i => i.id === incidentId)
  useEffect(() => { if (!incident) void reload() }, [incident, reload])
  const { summary, error } = useCaseSummary(incident)
  if (error) return <p className="m-0 text-body-m text-on-surface-variant" role="alert">The investigation could not be loaded: {error}</p>
  if (!incident || !summary) return <Skeleton className="h-64 w-full" />
  return <CaseProvider incident={incident} summary={summary}><PlayOnce /></CaseProvider>
}
