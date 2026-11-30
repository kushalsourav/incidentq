'use client'

import { DetectionScreen as DetectionView } from './detection/DetectionScreen'
import { EvaluationLab } from './EvaluationLab'
import { GraphScreen as GraphView } from './graph/GraphScreen'
import { IncidentExplorer } from './IncidentExplorer'
import { InvestigationStudio } from './InvestigationStudio'
import { XRayScreen as XRayView } from './xray/XRayScreen'
import { useApp } from './AppProvider'
import { hrefFor, useNavigate } from '@/lib/nav'

const safeDecode = (value?: string) => { if (!value) return undefined; try { return decodeURIComponent(value) } catch { return value } }

export function IncidentsScreen({ incidentId }: { incidentId?: string }) {
  const { incidents, setError, reload } = useApp()
  const navigate = useNavigate()
  const wanted = safeDecode(incidentId)
  const activeId = (wanted && incidents.some(i => i.id === wanted) ? wanted : incidents[0]?.id) ?? ''
  return <IncidentExplorer incidents={incidents} activeId={activeId} onError={setError}
    onUploaded={async id => { await reload(); navigate(hrefFor({ screen: 'incidents', incidentId: id })) }} />
}

export function InvestigateScreen({ incidentId, runId }: { incidentId: string; runId?: string }) {
  const { health, refreshStats } = useApp()
  const id = safeDecode(incidentId) as string
  return <InvestigationStudio key={id} incidentId={id} runId={safeDecode(runId)} health={health} onChanged={refreshStats} />
}

export function EvaluationScreen({ incidentId, runId }: { incidentId: string; runId?: string }) {
  const { refreshStats } = useApp()
  const id = safeDecode(incidentId) as string
  return <EvaluationLab key={id} incidentId={id} runId={safeDecode(runId)} onChanged={refreshStats} />
}

export function DetectionScreen({ incidentId }: { incidentId: string }) {
  const id = safeDecode(incidentId) as string
  return <DetectionView key={id} incidentId={id} />
}

export function GraphScreen({ incidentId, evidenceId }: { incidentId: string; evidenceId?: string }) {
  const id = safeDecode(incidentId) as string
  return <GraphView key={id} incidentId={id} evidenceId={evidenceId} />
}

export function XRayScreen({ incidentId, evidenceId }: { incidentId: string; evidenceId?: string }) {
  const id = safeDecode(incidentId) as string
  return <XRayView key={id} incidentId={id} evidenceId={evidenceId} />
}
