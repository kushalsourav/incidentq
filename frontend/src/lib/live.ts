'use client'
/**
 * The Live screen's data: orchestrator runs, their event stream, and what each part of the graph shows. Everything comes from stored events:
 * a finished run replays from the same events a running one streams.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API, api, postJson } from './api'
import { describeCall } from './replay'
import type { RepairExplanation, RepairPlan } from '@/components/repair/RepairPreview'

export type OrchEvent = { id: number; at: string; kind: string; node: string | null; data: Record<string, any> }
export type OrchRun = {
  id: string; created_at: string; updated_at: string; mode: 'live' | 'improve_only'; status: 'running' | 'awaiting_approval' | 'completed' | 'failed'
  incident_id: string | null; active_version: string | null; candidate_version: string | null; proposal_id: string | null; replay_id: string | null; error: string | null
  outcome?: string | null
  state?: Record<string, any>; latest?: Record<string, any>
  candidate?: { version: string; author?: string; parent?: string | null; change_spec?: Record<string, string> | null; valid?: boolean } | null
  replay?: { id: string; dataset: string; source_incident_id: string; incident_id: string; speed: number; status: string; points_total: number; points_ingested: number } | null
}
export type Replay = NonNullable<OrchRun['replay']>

export const listRuns = () => api<{ items: OrchRun[] }>('/api/orchestrator/runs').then(r => r.items)
export const getRun = (id: string) => api<OrchRun>(`/api/orchestrator/runs/${encodeURIComponent(id)}`)
export const startLive = (speed: number, opts: { issue?: string; version?: string; fullLoop: boolean; model?: string; dataset?: string; scenario?: string }) => postJson<OrchRun>('/api/live/replays', { dataset: opts.dataset ?? 'petshop', ...(opts.scenario ? { scenario: opts.scenario } : {}), speed, full_loop: opts.fullLoop, ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}), ...(opts.issue ? { issue: opts.issue } : {}), ...(opts.version ? { investigator_version: opts.version } : {}) })
export const startImprove = (proposalId: string) => postJson<OrchRun>(`/api/proposals/${encodeURIComponent(proposalId)}/improve-with-agent`, {})
export const decide = (id: string, approve: boolean, reason: string) => postJson<OrchRun>(`/api/orchestrator/runs/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, { reason })
export type Budget = {
  available: boolean; reason?: string; limited?: boolean; version: string; model_id?: string; remaining: number | null; limit?: number; reserve?: number
  estimate?: { parts: Record<string, number>; total: number; investigation_only: number }; sufficient_for_loop?: boolean; sufficient_for_investigation?: boolean; resets_at?: string
}
export const getBudget = (version?: string, model?: string) => {
  const q = new URLSearchParams()
  if (version) q.set('version', version)
  if (model && model !== 'auto') q.set('model', model)
  return api<Budget>(`/api/orchestrator/budget${q.size ? `?${q}` : ''}`)
}
export const stopReplay = (id: string) => postJson<Replay>(`/api/live/replays/${encodeURIComponent(id)}/stop`, {})

/** Subscribes to a run's events. `paced` replays stored events with their original timing (for a finished run). Reconnects from the last event id. */
export function useRunStream(runId: string | null, paced: number | null) {
  const [events, setEvents] = useState<OrchEvent[]>([])
  const [ended, setEnded] = useState(false)
  const last = useRef(0)
  useEffect(() => {
    setEvents([]); setEnded(false); last.current = 0
    if (!runId) return
    let closed = false
    let es: EventSource | null = null
    let timer: number | undefined
    const open = () => {
      if (closed) return
      const q = new URLSearchParams({ after: String(last.current) })
      if (paced) q.set('replay_speed', String(paced))
      es = new EventSource(`${API}/api/orchestrator/runs/${encodeURIComponent(runId)}/events?${q}`)
      const onEvent = (m: MessageEvent) => {
        try {
          const e = JSON.parse(m.data) as OrchEvent
          if (e.id <= last.current) return
          last.current = e.id
          setEvents(prev => [...prev, e])
        } catch { /* ignore a malformed frame */ }
      }
      es.onmessage = onEvent
      for (const kind of KINDS) es.addEventListener(kind, onEvent as EventListener)
      es.addEventListener('end', () => { setEnded(true); es?.close() })
      es.onerror = () => { es?.close(); if (!closed) timer = window.setTimeout(open, 900) }
    }
    open()
    return () => { closed = true; es?.close(); if (timer) window.clearTimeout(timer) }
  }, [runId, paced])
  return { events, ended }
}
const KINDS = ['run_started', 'node_started', 'node_finished', 'replay_started', 'points_ingested', 'detection_ran', 'detection_skipped', 'anomaly_detected', 'agent_started', 'agent_step', 'agent_finished', 'judge_result', 'health_changed', 'repair_planned', 'repair_explained', 'repair_gate_result', 'repair_awaiting_approval', 'repair_approval_recorded', 'repair_simulated',
  'validation_result', 'draft_rejected', 'draft_ready', 'benchmark_progress', 'benchmark_compared', 'gate_result', 'awaiting_approval', 'approval_recorded', 'rejected', 'activated', 'failed', 'run_finished', 'other_changes', 'stream_paused', 'recovery_checked', 'repair_left_for_person', 'champion_rerun', 'gate_retry', 'improver_stopped']

/** The run record, refreshed while it is running. */
export function useRun(runId: string | null, refreshKey: number) {
  const [run, setRun] = useState<OrchRun | null>(null)
  const load = useCallback(() => { if (runId) getRun(runId).then(setRun).catch(() => undefined) }, [runId])
  useEffect(() => { setRun(null); load() }, [load])
  useEffect(() => { load() }, [refreshKey, load])
  return { run, reload: load }
}

// ---------------------------------------------------------------- the graph as drawn
export type PartId = 'ingest' | 'detect' | 'investigate' | 'judge' | 'repair' | 'improve' | 'validate' | 'benchmark' | 'gate' | 'approval' | 'activate'
export type PartState = 'idle' | 'running' | 'done' | 'failed' | 'waiting'
export type Part = { id: PartId; title: string; icon: string; kind: 'agent' | 'rules' | 'human' | 'data'; nodes: string[]; what: string }
export const PARTS: Part[] = [
  { id: 'ingest', title: 'Live data', icon: 'sensors', kind: 'data', nodes: ['ingest'], what: 'A saved real dataset issue, streamed in time order.' },
  { id: 'detect', title: 'Detector', icon: 'radar', kind: 'rules', nodes: ['detect'], what: 'Fixed rules over the growing stream. No AI.' },
  { id: 'investigate', title: 'Investigator agent', icon: 'psychology', kind: 'agent', nodes: ['investigate'], what: 'A language-model agent with read-only evidence tools.' },
  { id: 'judge', title: 'Referee', icon: 'gavel', kind: 'rules', nodes: ['judge', 'finish_passed'], what: 'Plain code that tests every claim. No AI.' },
  { id: 'repair', title: 'Repair', icon: 'build', kind: 'agent', nodes: ['repair_plan', 'repair_explain', 'repair_gate', 'repair_approval', 'repair_simulate', 'after_repair'], what: 'Agent + rules: for a proven cause only, an agent proposes up to 3 actions with read-only tools. Plain rules check each one. Risky ones need a person. Nothing is run.' },
  { id: 'improve', title: 'Improver agent', icon: 'build_circle', kind: 'agent', nodes: ['improve'], what: 'A language-model agent that drafts the next investigator version.' },
  { id: 'validate', title: 'Validator', icon: 'rule', kind: 'rules', nodes: ['validate', 'draft_rejected', 'write_version'], what: 'Checks the draft: shape, safe tools, no leaked labels. No AI.' },
  { id: 'benchmark', title: 'Benchmark', icon: 'leaderboard', kind: 'rules', nodes: ['benchmark_dev', 'benchmark_heldout'], what: 'Parent and candidate on the same cases, development first, then held out.' },
  { id: 'gate', title: 'Gate', icon: 'shield_lock', kind: 'rules', nodes: ['gate'], what: 'Promotion rules: no regression anywhere. It can only ask for approval.' },
  { id: 'approval', title: 'Human approval', icon: 'how_to_reg', kind: 'human', nodes: ['await_approval', 'human_rejected'], what: 'A person approves or rejects. Agents cannot activate anything.' },
  { id: 'activate', title: 'Activate', icon: 'rocket_launch', kind: 'rules', nodes: ['activate'], what: 'The approved version becomes active. Loaded from disk, no redeploy.' },
]
/** Why the improver agent ended, in plain words. */
export const STOP_WORDS: Record<string, string> = {
  finished: 'Finished with a valid draft', model_returned_nothing: 'Stopped: the model kept returning nothing', model_call_limit: 'Stopped: it used all its model calls', tool_call_limit: 'Stopped: it used all its tool calls',
  model_budget: 'Stopped: the daily model budget ran out', error: 'Stopped: an error', stopped_without_finishing: 'Stopped before it finished a draft',
}
/** How a run ended, in plain words, for badges. */
export const OUTCOME_BADGE: Record<string, string> = {
  passed: 'Passed, nothing to improve', no_anomaly: 'Nothing to investigate', budget: 'Stopped: daily model budget', draft_rejected: 'Draft rejected', improver_error: 'Improver stopped with an error', gate_blocked: 'Blocked by the gate', human_rejected: 'Rejected by a person',
  activated: 'New version activated', failed: 'Stopped: error', replay_only: 'Replay only',
}
const IMPROVER_TOOL_SENTENCE: Record<string, (a: Record<string, unknown>) => string> = {
  list_failures: () => 'Looked at how the current version failed on development cases.', get_run_trace: () => 'Read the steps of one failing run.', get_evaluation: () => 'Read the referee\u2019s checks for one run.',
  get_evidence: () => 'Read one evidence row.', read_version: a => `Read version ${String(a.version ?? '')}.`, read_draft: () => 'Read the draft.', list_primitives: () => 'Looked at the lookups a tool spec may use.',
  dry_run_tool_spec: () => 'Tried a tool spec on a development case.', write_draft: () => 'Wrote files into the draft.', validate_draft: () => 'Asked the validator to check the draft.', finish: () => 'Finished with a summary.',
}
const parseArgs = (v: unknown): Record<string, unknown> => { if (v && typeof v === 'object') return v as Record<string, unknown>; try { const o = JSON.parse(String(v)); return o && typeof o === 'object' ? o : {} } catch { return {} } }
export const partOfNode = (node: string | null): Part | undefined => PARTS.find(p => node && p.nodes.includes(node))

export type PartView = { state: PartState; line: string; feed: { text: string; kind: 'tool' | 'thought' | 'note' }[] }
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** What each part shows now, derived from the events so far. */
export function derive(events: OrchEvent[]): Record<PartId, PartView> {
  const out = Object.fromEntries(PARTS.map(p => [p.id, { state: 'idle' as PartState, line: '', feed: [] as PartView['feed'] }])) as Record<PartId, PartView>
  for (const e of events) {
    const part = partOfNode(e.node)
    const d = e.data
    if (e.kind === 'node_started' && part) { out[part.id].state = 'running' }
    if (e.kind === 'node_finished' && part) {
      out[part.id].state = d.ok === false ? 'failed' : 'done'
      if (d.ok === false && d.message) out[part.id].line = String(d.message)
    }
    if (e.kind === 'failed' && part) { out[part.id].state = 'failed'; out[part.id].line = String(d.message ?? '') }
    switch (e.kind) {
      case 'replay_started': out.ingest.line = `${d.points_total} points to stream`; break
      case 'points_ingested': out.ingest.state = out.ingest.state === 'done' ? 'done' : 'running'; out.ingest.line = `${d.points_ingested} of ${d.points_total} points in`; break
      case 'detection_ran': out.detect.line = d.anomalies ? plural(d.anomalies, 'anomaly', 'anomalies') + ' so far' : 'Nothing unusual yet'; break
      case 'anomaly_detected': out.detect.line = `The alert: ${d.summary}`; out.ingest.state = 'done'; break
      case 'other_changes': out.detect.feed.push({ kind: 'note', text: `Also changed at the same time (context, not the alert): ${(d.items as { service: string }[]).slice(0, 5).map(i => String(i.service).replace(/_AWS::.*$/, '').replace(/[_-]+/g, ' ')).join(', ')}.` }); break
      case 'stream_paused': out.detect.feed.push({ kind: 'note', text: String(d.note) }); break
      case 'agent_started': { const p = d.agent === 'investigator' ? out.investigate : out.improve; p.state = 'running'; p.line = d.agent === 'investigator' ? `${d.version} is investigating` : `Drafting ${d.planned} from ${d.parent}`; break }
      case 'agent_step': {
        const p = d.agent === 'investigator' ? out.investigate : out.improve
        if (d.middleware) p.feed.push({ kind: 'note', text: String(d.sentence) })
        else if (d.agent === 'investigator' && d.tool) p.feed.push({ kind: 'tool', text: describeCall(String(d.tool), (d.arguments as Record<string, unknown>) ?? {}, (d.result as Record<string, unknown>) ?? null, d.error ? String(d.error) : null) })
        else if (d.agent === 'improver' && d.tool && d.result === undefined && d.model_call === undefined) p.feed.push({ kind: 'tool', text: (IMPROVER_TOOL_SENTENCE[String(d.tool)] ?? (() => `Used ${String(d.tool)}.`))(parseArgs(d.args)) })
        else if (d.thought) p.feed.push({ kind: 'thought', text: String(d.thought) })
        if (p.feed.length > 40) p.feed.shift()
        break
      }
      case 'agent_finished': {
        const p = d.agent === 'investigator' ? out.investigate : out.improve
        p.state = d.status === 'succeeded' || d.finished || d.valid ? 'done' : 'failed'
        p.line = d.agent === 'investigator' ? (d.answer_status === 'diagnosed' ? 'Named a cause' : d.answer_status === 'insufficient_evidence' ? 'Said there is not enough evidence' : `Ended without an answer: ${String(d.failure_reason ?? d.status).replace(/_/g, ' ')}`)
          : (STOP_WORDS[String(d.stopped_because)] ?? (d.valid ? 'Draft is valid' : 'No valid draft'))
        break
      }
      case 'judge_result': out.judge.line = d.scored ? `${d.passed ? 'Passed' : 'Did not pass'}${d.score != null ? `, score ${Math.round(d.score)}` : ''}` : 'Nothing to score'; break
      case 'repair_planned': out.repair.line = d.plan.action ? `Planned: ${String(d.plan.action.title).toLowerCase()}` : 'No repair: the cause is not proven'; break
      case 'repair_explained': out.repair.line = d.source === 'model' ? 'The repair agent wrote the explanation' : 'Explained from a fixed template'; break
      case 'repair_gate_result': out.repair.line = d.result === 'allowed' ? 'Gate: allowed' : d.result === 'needs_approval' ? 'Gate: needs a person' : `Gate: blocked. ${(d.reasons ?? [])[0] ?? ''}`; break
      case 'repair_awaiting_approval': out.repair.state = 'waiting'; out.repair.line = 'Waiting for a person'; break
      case 'repair_approval_recorded': out.repair.line = d.approved ? 'Approved by a person' : 'Rejected by a person'; break
      case 'repair_simulated': out.repair.state = 'done'; out.repair.line = String(d.sentence); break
      case 'recovery_checked': out.repair.feed.push({ kind: 'note', text: 'Recovery check written, not measured: a replay cannot react to a repair.' }); break
      case 'repair_left_for_person': out.repair.state = 'done'; out.repair.line = 'Needs a person: left as a proposal'; break
      case 'champion_rerun': out.benchmark.feed.push({ kind: 'note', text: `${d.version} is measured again: ${d.reason}.` }); break
      case 'gate_retry': out.gate.feed.push({ kind: 'note', text: 'Blocked once: the improver tries again with the reasons.' }); break
      case 'improver_stopped': out.improve.state = 'failed'; out.improve.line = 'The improver stopped with an error'; break
      case 'validation_result': out.validate.line = d.ok ? 'Draft is valid' : `${plural((d.errors ?? []).length, 'problem')} found`; break
      case 'draft_ready': out.validate.state = 'done'; out.validate.line = `${d.version} written, not active`; break
      case 'draft_rejected': out.validate.state = 'failed'; out.validate.line = 'Draft rejected after two tries'; break
      case 'benchmark_progress': out.benchmark.state = 'running'; out.benchmark.line = `${d.version}: ${d.done} of ${d.total}${d.reused ? ' (saved result)' : ''}`; break
      case 'benchmark_compared': out.benchmark.line = `${d.parent} vs ${d.candidate}: ${d.summary.improved} better, ${d.summary.regressed} worse`; break
      case 'gate_result': out.gate.line = d.allowed ? 'Asks for approval' : 'Blocked'; break
      case 'awaiting_approval': out.approval.state = 'waiting'; out.approval.line = 'Waiting for a person'; break
      case 'approval_recorded': out.approval.line = d.approved ? 'Approved' : 'Rejected'; break
      case 'activated': out.activate.state = 'done'; out.activate.line = `${d.version} is active`; break
      case 'run_finished': {
        const failed = d.outcome === 'failed'
        for (const p of PARTS) if (out[p.id].state === 'running') out[p.id].state = failed ? 'failed' : 'done'  // a finished run leaves no spinner behind
        break
      }
      default: break
    }
  }
  return out
}
export type RepairView = { plan: RepairPlan | null; explanation: RepairExplanation | null; simulated: { sentence: string; simulated_at: string } | null; awaiting: { reasons: string[] } | null; readyAfterMinutes: number | null }
/** The repair panel's data, from the events of one run. */
export function repairFromEvents(events: OrchEvent[]): RepairView {
  const last = (k: string) => [...events].reverse().find(e => e.kind === k)
  const planned = last('repair_planned'), explained = last('repair_explained'), sim = last('repair_simulated'), wait = last('repair_awaiting_approval'), decided = last('repair_approval_recorded'), gate = last('repair_gate_result'), warn = last('anomaly_detected')
  const mins = warn && gate ? (Date.parse(gate.at) - Date.parse(warn.at)) / 60000 : null
  return { plan: (planned?.data.plan as RepairPlan) ?? null, explanation: explained ? (explained.data as RepairExplanation) : null, simulated: sim ? { sentence: String(sim.data.sentence), simulated_at: String(sim.data.simulated_at) } : null,
    awaiting: wait && (!decided || decided.id < wait.id) ? { reasons: (wait.data.reasons as string[]) ?? [] } : null, readyAfterMinutes: mins != null && Number.isFinite(mins) ? mins : null }
}
export const lastOf = (events: OrchEvent[], kind: string) => [...events].reverse().find(e => e.kind === kind)
export const allOf = (events: OrchEvent[], kind: string) => events.filter(e => e.kind === kind)
export function useNow(active: boolean) {
  const [n, setN] = useState(0)
  useEffect(() => { if (!active) return; const t = window.setInterval(() => setN(x => x + 1), 1000); return () => window.clearInterval(t) }, [active])
  return n
}
export const memoEvents = <T,>(events: OrchEvent[], fn: (e: OrchEvent[]) => T) => useMemo(() => fn(events), [events]) // eslint-disable-line react-hooks/exhaustive-deps
