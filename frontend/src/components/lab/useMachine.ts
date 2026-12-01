'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import type { AgentVersions, Benchmark, DetectionRunSummary, Incident, Proposal, Run, Step } from '@/lib/api'
import { cachedGet, caseKind, clearCaseCache, kindLabel, loadCaseSummary, pickLatestRun, type CaseSummary } from '@/lib/cases'
import { plural } from '@/lib/fmt'
import { NODE_BY_ID, toolName, type NodeId } from '@/lib/machine'
import { buildReplay } from '@/lib/replay'
import { listRuns, type OrchRun } from '@/lib/live'
import { tileOutcome } from '@/lib/benchmarks'

export type Shared = { versions: AgentVersions | null; benchmarks: Benchmark[]; proposals: Proposal[]; runs: OrchRun[]; error: string }
/** Versions, benchmarks and proposals, loaded once for the whole Lab page. */
export function useShared(): Shared & { reload: () => void } {
  const [s, setS] = useState<Shared>({ versions: null, benchmarks: [], proposals: [], runs: [], error: '' })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let cancelled = false
    Promise.all([
      cachedGet<AgentVersions>('/api/agent-versions'), cachedGet<{ items: Benchmark[] }>('/api/benchmarks').then(r => r.items),
      cachedGet<{ items: Proposal[] }>('/api/proposals').then(r => r.items).catch(() => [] as Proposal[]),
      listRuns().catch(() => [] as OrchRun[]),
    ]).then(([versions, benchmarks, proposals, runs]) => { if (!cancelled) setS({ versions, benchmarks, proposals, runs, error: '' }) })
      .catch(e => { if (!cancelled) setS(p => ({ ...p, error: e instanceof Error ? e.message : String(e) })) })
    return () => { cancelled = true }
  }, [tick])
  const reload = useCallback(() => { clearCaseCache(); setTick(t => t + 1) }, [])
  return { ...s, reload }
}

/** What each part holds in total, from saved records. A value is left out when the records do not give it. */
export function useIdleLabels(shared: Shared): Record<NodeId, string> {
  const { incidents, reliability } = useApp()
  return useMemo(() => {
    const rows = incidents.reduce((n, i) => n + (i.event_count || 0), 0)
    const v = shared.versions
    const active = v?.items.find(i => i.version === v.active_version)
    const newest = v ? [...v.items].filter(i => i.valid).map(i => i.version).sort().pop() : undefined
    const done = shared.benchmarks.filter(b => b.status === 'completed').length
    return {
      data: incidents.length ? `${incidents.length} cases, ${rows.toLocaleString('en-US')} rows` : 'No cases yet',
      detector: 'Fixed rules, no AI',
      investigator: v ? `${v.active_version} in use${newest && newest !== v.active_version ? `, ${newest} newest` : ''}` : 'Version unknown',
      tools: active?.tools ? `${plural(active.tools.length, 'read-only tool')}` : 'Read-only tools',
      evidence: 'Log lines and metrics',
      judge: reliability?.evaluated ? `${plural(reliability.evaluated, 'run')} judged` : 'Plain code, no AI',
      verdict: reliability?.verified ? `${reliability.verified} checked against a known cause` : 'Proven, wrong, declined',
      repair: 'Proven causes only, simulated',
      improver: shared.runs.length ? plural(shared.runs.length, 'run') + ' so far' : 'No run yet',
      validator: v ? (v.items.some(i => i.author === 'improver agent') ? plural(v.items.filter(i => i.author === 'improver agent').length, 'draft') + ' kept' : 'Checks every draft') : 'Checks every draft',
      benchmark: shared.benchmarks.length ? `${plural(done, 'finished benchmark')}` : 'No benchmarks yet',
      gate: 'No regression anywhere',
      approval: v && v.history.some(h => h.kind === 'activated' || h.kind === 'activated_without_improvement') ? plural(v.history.filter(h => h.kind.startsWith('activated')).length, 'activation') : 'No activation yet',
    } satisfies Record<NodeId, string>
  }, [incidents, reliability, shared])
}

export type CaseFlow = { status: 'loading' | 'ready' | 'error'; values: Partial<Record<NodeId, string>>; summary: CaseSummary | null; run: Run | null; steps: Step[]; toolsUsed: string[]; error?: string }
const EMPTY: CaseFlow = { status: 'loading', values: {}, summary: null, run: null, steps: [], toolsUsed: [] }
/** The values one case gives each part, from its saved summary, detection runs, run steps, proposals and benchmarks. Nothing is estimated. */
export function useCaseFlow(incident: Incident | undefined, shared: Shared): CaseFlow {
  const [st, setSt] = useState<CaseFlow>(EMPTY)
  const seen = useRef('')
  useEffect(() => {
    if (!incident) { setSt(EMPTY); return }
    let cancelled = false
    if (seen.current !== incident.id) { seen.current = incident.id; setSt(s => ({ ...s, status: 'loading' })) }
    ;(async () => {
      const id = encodeURIComponent(incident.id)
      const [summary, det] = await Promise.all([loadCaseSummary(incident), cachedGet<{ items: DetectionRunSummary[] }>(`/api/incidents/${id}/detections`).then(r => r.items).catch(() => [] as DetectionRunSummary[])])
      const run = pickLatestRun(summary.runs)
      let steps: Step[] = []
      if (run) steps = await cachedGet<{ items: Step[] }>(`/api/investigations/${encodeURIComponent(run.id)}/steps`).then(r => r.items).catch(() => [])
      const replay = run ? buildReplay(run, steps) : null
      const tools = replay ? [...new Set(replay.steps.map(s => s.tool))] : []
      const read = replay ? new Set(replay.steps.flatMap(s => s.readIds)) : new Set<string>()
      const repairPlan = await cachedGet<{ plan: { proven: boolean; action: { title: string } | null; gate: { result: string } } }>(`/api/incidents/${id}/repair-plan${run ? `?run_id=${encodeURIComponent(run.id)}` : ''}`).then(r => r.plan).catch(() => null)
      const latestDet = [...det].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      const mine = shared.proposals.filter(p => p.incident_id === incident.id)
      const versionsRan = [...new Set(summary.runs.map(r => r.agent_config_version))].sort()
      const inBench = shared.benchmarks.filter(b => b.cases.some(c => c.incident_id === incident.id))
      const solvedBy = [...new Set(inBench.map(b => b.agent_version))].filter(v => {
        const b = [...inBench].filter(x => x.agent_version === v).sort((x, y) => y.created_at.localeCompare(x.created_at))[0]
        const o = tileOutcome(b.cases.find(c => c.incident_id === incident.id))
        return o.kind === 'proven' || o.kind === 'declined'
      })
      const values: Partial<Record<NodeId, string>> = {
        data: `${plural(incident.event_count, 'row')}, ${kindLabel(caseKind(incident)).replace(' (public PetShop dataset)', '')}`,
        detector: latestDet ? `${plural(latestDet.anomaly_count, 'anomaly', 'anomalies')} flagged` : 'No detection saved',
        investigator: run ? `${run.agent_config_version}, ${plural(replay?.steps.length ?? 0, 'tool call')}` : 'No saved run',
        tools: tools.length ? tools.map(toolName).slice(0, 2).join(', ') + (tools.length > 2 ? `, +${tools.length - 2}` : '') : 'None used',
        evidence: run ? `${plural(read.size, 'row')} opened, ${replay?.cited.length ?? 0} cited` : 'Nothing opened',
        judge: summary.outcome.score != null ? `Score ${Math.round(summary.outcome.score)}` : run ? 'Not judged yet' : 'Nothing to judge',
        verdict: summary.outcome.label,
        repair: !repairPlan ? 'No plan' : repairPlan.proven && repairPlan.action ? `${repairPlan.action.title}: ${repairPlan.gate.result === 'allowed' ? 'allowed' : repairPlan.gate.result === 'needs_approval' ? 'needs approval' : 'blocked'}` : 'Cause not proven: no repair',
        improver: mine.length ? plural(mine.length, 'proposal') + ' from this case' : 'No proposal from this case',
        validator: versionsRan.length ? `${versionsRan.join(', ')} investigated it` : 'No version has run it',
        benchmark: inBench.length ? `In ${plural(inBench.length, 'benchmark')}` : 'In no benchmark',
        gate: inBench.length ? (solvedBy.length ? `${solvedBy.sort().join(', ')} solved it` : 'No version solved it') : 'Not tested yet',
        approval: 'A person decides',
      }
      if (!cancelled) setSt({ status: 'ready', values, summary, run, steps, toolsUsed: tools })
    })().catch(e => { if (!cancelled) setSt({ ...EMPTY, status: 'error', error: e instanceof Error ? e.message : String(e) }) })
    return () => { cancelled = true }
  }, [incident, shared.proposals, shared.benchmarks])
  return st
}
export const describeNode = (id: NodeId) => NODE_BY_ID[id].what
