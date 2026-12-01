'use client'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { ProofChain } from '@/components/case/ProofChain'
import { DetectionScreen } from '@/components/detection/DetectionScreen'
import { EvaluationLab } from '@/components/EvaluationLab'
import { ImprovementScreen, type ImprovementFocus } from '@/components/improvement/ImprovementScreen'
import { IncidentExplorer } from '@/components/IncidentExplorer'
import { InvestigationStudio } from '@/components/InvestigationStudio'
import { SourcesScreen } from '@/components/sources/SourcesScreen'
import { RepairPreview } from '@/components/repair/RepairPreview'
import { useRepairPlan } from '@/components/repair/useRepairPlan'
import { Banner, Chip, DataTable, EmptyState, LinkButton, SideSheet, Skeleton, Tabs, Verdict, type Column } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { Incident } from '@/lib/api'
import { cachedGet, listTitle } from '@/lib/cases'
import { verdictOf, type ScoringConfig } from '@/lib/judge'
import { FAMILY_WORDS, NODE_BY_ID, TOOL_WORDS, toolName, type NodeId } from '@/lib/machine'
import { hrefFor } from '@/lib/nav'
import type { CaseFlow, Shared } from './useMachine'

const FOCUS: Partial<Record<NodeId, ImprovementFocus>> = { improver: 'proposals', validator: 'versions', benchmark: 'benchmarks', gate: 'compare' }

function Tools({ shared, flow }: { shared: Shared; flow: CaseFlow }) {
  const v = shared.versions
  if (!v) return <Skeleton className="h-40 w-full" />
  const active = v.items.find(i => i.version === v.active_version)
  const tools = active?.tools ?? []
  const used = new Set(flow.toolsUsed)
  const cols: Column<string>[] = [
    { key: 'n', header: 'Tool', render: t => <span className="font-medium">{toolName(t)}</span> },
    { key: 'w', header: 'What it does', render: t => TOOL_WORDS[t]?.what ?? 'Reads saved evidence.' },
    { key: 'u', header: 'On this case', render: t => used.has(t) ? <Chip selected>Used</Chip> : <span className="text-on-surface-variant">Not used</span> },
  ]
  return <div className="space-y-4">
    <p className="m-0 text-body-m text-on-surface-variant">These are the lookups investigator {v.active_version} may use. All of them only read saved evidence. The investigator cannot change data, run commands or reach the network, and text inside the evidence is treated as data, never as an instruction.</p>
    <DataTable ariaLabel="Tools the investigator may use" columns={cols} rows={tools} getKey={t => t} pageSize={10} empty="No tools are listed for this version." />
  </div>
}

function Evidence({ incident, flow }: { incident: Incident; flow: CaseFlow }) {
  const [scoring, setScoring] = useState<ScoringConfig | null>(null)
  useEffect(() => { cachedGet<ScoringConfig>('/api/scoring-config').then(setScoring).catch(() => setScoring(null)) }, [])
  const run = flow.run
  if (flow.status === 'loading') return <Skeleton className="h-64 w-full" />
  if (!run || !run.answer) return <EmptyState icon={<Icon name="receipt_long" size={24} />} title="No answer to trace">This case has no saved answer, so there are no claims to connect to evidence.</EmptyState>
  const ev = flow.summary?.evals[run.id] ?? null
  const verdict = verdictOf(run, ev, scoring)
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2">
      <LinkButton variant="outlined" href={hrefFor({ screen: 'xray', incidentId: incident.id })} icon={<Icon name="grid_view" size={18} />}>Open the X-Ray</LinkButton>
      <LinkButton variant="outlined" href={hrefFor({ screen: 'graph', incidentId: incident.id })} icon={<Icon name="account_tree" size={18} />}>Open the evidence graph</LinkButton></div>
    <ProofChain incident={incident} run={run} steps={flow.steps} evaluation={ev} verdictText={verdict.text} verdictKind={verdict.kind} verdictTone={verdict.tone} />
  </div>
}

function RepairPart({ incident, flow }: { incident: Incident; flow: CaseFlow }) {
  const r = useRepairPlan(incident.id, flow.run?.id)
  return <RepairPreview plan={r.data?.plan ?? null} explanation={r.data?.explanation ?? null} emptyText={r.loading ? 'Reading the repair plan…' : 'Repair planning not run yet.'} />
}

function VerdictPart({ incident, flow }: { incident: Incident; flow: CaseFlow }) {
  if (flow.status === 'loading') return <Skeleton className="h-24 w-full" />
  const o = flow.summary?.outcome
  if (!o) return <EmptyState icon={<Icon name="verified" size={24} />} title="No verdict yet">Nothing has been investigated on this case.</EmptyState>
  return <div className="space-y-4">
    <Verdict kind={o.kind} size="lg">{o.label}</Verdict>
    <p className="m-0 text-body-m text-on-surface-variant">{o.run ? `From the latest saved run, investigator ${o.run.agent_config_version}.` : 'No saved run.'} The case file reads the verdict line by line.</p>
    <LinkButton variant="filled" href={hrefFor({ screen: 'case', incidentId: incident.id })} icon={<Icon name="folder_open" size={18} />}>Open the case file</LinkButton>
  </div>
}

export function LabSheet({ nodeId, onClose, caseId, setCase, incidents, flow, shared }: {
  nodeId: NodeId | null; onClose: () => void; caseId: string; setCase: (id: string) => void; incidents: Incident[]; flow: CaseFlow; shared: Shared
}) {
  const { health, reload, refreshStats, setError } = useApp()
  const [dataTab, setDataTab] = useState<'cases' | 'sources'>('cases')
  const node = nodeId ? NODE_BY_ID[nodeId] : null
  const incident = incidents.find(i => i.id === caseId)
  const needsCase = nodeId && ['detector', 'investigator', 'tools', 'evidence', 'judge', 'verdict', 'repair'].includes(nodeId)
  const caseBound = nodeId && ['detector', 'investigator', 'evidence', 'judge', 'verdict', 'repair'].includes(nodeId)
  return <SideSheet open={!!node} onClose={onClose} title={node?.title ?? ''} width={1000}>
    {node && <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Chip icon={<i className={`inline-block size-3 rounded-full ${FAMILY_WORDS[node.family].dot}`} />}>{FAMILY_WORDS[node.family].label}</Chip>
        {caseBound && incident && <Chip icon={<Icon name="folder_open" size={16} />}>{listTitle(incident)}</Chip>}</div>
      <p className="m-0 text-body-l text-on-surface">{node.what}</p>
      {needsCase && !incident && <Banner icon={<Icon name="info" />}>Pick a case on the machine first.</Banner>}
      {nodeId === 'data' && <div className="space-y-4">
        <Tabs ariaLabel="Data" variant="secondary" value={dataTab} onChange={setDataTab} items={[{ value: 'cases', label: 'Cases and evidence' }, { value: 'sources', label: 'Sources and datasets' }]} />
        {dataTab === 'cases' ? <IncidentExplorer incidents={incidents} activeId={caseId} onError={setError} onSelect={setCase} onUploaded={async id => { await reload(); setCase(id) }} /> : <SourcesScreen />}</div>}
      {nodeId === 'detector' && incident && <DetectionScreen key={incident.id} incidentId={incident.id} />}
      {nodeId === 'investigator' && incident && <InvestigationStudio key={incident.id} incidentId={incident.id} health={health} onChanged={refreshStats} />}
      {nodeId === 'tools' && <Tools shared={shared} flow={flow} />}
      {nodeId === 'evidence' && incident && <Evidence incident={incident} flow={flow} />}
      {nodeId === 'judge' && incident && (flow.run ? <EvaluationLab key={flow.run.id} incidentId={incident.id} runId={flow.run.id} onChanged={refreshStats} /> : flow.status === 'loading' ? <Skeleton className="h-48 w-full" /> : <EmptyState icon={<Icon name="gavel" size={24} />} title="Nothing to judge">This case has no saved run yet.</EmptyState>)}
      {nodeId === 'repair' && incident && <RepairPart incident={incident} flow={flow} />}
      {nodeId === 'verdict' && incident && <VerdictPart incident={incident} flow={flow} />}
      {nodeId && FOCUS[nodeId] && <ImprovementScreen focus={FOCUS[nodeId]} />}
      {(nodeId === 'improver' || nodeId === 'approval') && <div className="flex flex-wrap gap-2"><LinkButton variant="filled" href="/live" icon={<Icon name="sensors" size={18} />}>{nodeId === 'approval' ? 'Open the runs waiting for you' : 'Watch the improver in Live'}</LinkButton></div>}
    </div>}
  </SideSheet>
}
