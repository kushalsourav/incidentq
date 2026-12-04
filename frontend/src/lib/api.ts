/**
 * The browser always calls its own origin. Next.js (next.config.ts) proxies /api/* and /health to FastAPI, so the
 * backend address is server-side configuration (INCIDENTIQ_API_URL) and never reaches client code.
 */
import { judgeFetch } from './judgeCode'
export const API = ''

export type Provenance = { dataset?: string; authentic?: boolean; upstream?: string; commit?: string; path?: string; license?: string; terms?: string; citation?: string | string[]; labels?: string; labels_excluded?: string; untimed_records?: number; location?: string; split?: string; live_source_id?: string; live_replay?: string; replay_of?: string; sample?: { key: string; title: string }; page?: { service: string; metric: string; at: string | null }; system?: string; architecture?: { source: string; commit: string } | null }
export type Incident = { id: string; title: string; source_kind: string; status: string; severity: string; event_count: number; created_at: string; run_count?: number; provenance?: Provenance }
export type Evidence = { id: string; timestamp: string | null; ts_utc?: string | null; service: string; level: string; message: string; source_file: string; source_line: number; source_alias?: string; kind?: string; incident_id?: string; attributes?: string }
/** Response of GET /api/incidents/{id}/evidence (bounded, paginated; `truncated` is true when rows remain after this page). */
export type EvidencePage = { items: Evidence[]; total: number; limit: number; offset: number; truncated: boolean }
export type QuotaSlot = { provider: string; slot: number; day_limit: number | null; day_remaining: number | null; minute_limit: number | null; minute_remaining: number | null; resting_until: string | null; resting_reason: string | null }
export type Health = {
  status: string; phase: string; ai_investigator_available: boolean; ai_investigator_reason: string | null; evaluator_version: string; read_only?: boolean
  keepalive?: { enabled: boolean; interval_seconds: number | null; last_ping_at: string | null; last_result: string | null; reason: string | null }
  judge?: { enabled: boolean; code_configured?: boolean; usage?: { loop: { used: number; limit: number }; investigation: { used: number; limit: number } }; note?: string }
  providers?: { primary_configured: boolean; fallback: { configured: boolean; enabled: boolean; model_id: string | null; keys: number; problems: string[] }; slots: QuotaSlot[] }
}

export type Hypothesis = { statement: string; stance: 'supported' | 'rejected' | 'unresolved'; evidence_ids: string[] }
export type Claim = { text: string; evidence_ids: string[] }
export type Answer = {
  status: 'diagnosed' | 'insufficient_evidence'; summary: string; root_cause: string | null; root_cause_evidence_ids: string[]
  hypotheses: Hypothesis[]; claims: Claim[]; next_checks: string[]; confidence: number
}
export type CitationError = { ref: string; evidence_id: string; reason: string }
export type EvalSummary = { id: string; overall_score: number | null; verification_status: string; created_at: string; failures: string[] }
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'limit_reached' | 'cancelled'
export type Run = {
  id: string; incident_id: string; status: RunStatus; failure_reason: string | null; created_at: string; started_at: string | null; finished_at: string | null
  agent_config_version: string; agent_config_hash: string; provider: string; model_id: string; temperature: number | null
  limits: Record<string, number>; prompt_hash: string; tokens_in: number | null; tokens_out: number | null
  served_models?: string[]; upstream_providers?: string[]; cost_total?: number | null
  answered_by?: { provider: string; model: string; key_slot?: number | null; turns?: number }[]
  answer: Answer | null; citation_errors: CitationError[]; content_hash: string | null
  citations?: { ref: string; evidence_id: string; valid: number }[]; latest_evaluation?: EvalSummary | null
}
export type Step = {
  ordinal: number; kind: string; tool_name: string | null; arguments_json: string | null; result_json: string | null; result_truncated: number
  returned_evidence_ids: string[]; started_at: string; finished_at: string | null; error: string | null
}
export type MetricStatus = 'pass' | 'fail' | 'unverified' | 'not_applicable' | 'withheld'
export type Metric = { id: string; status: MetricStatus; value: number | null; criteria: string; details: Record<string, unknown>; refs: { steps: number[]; evidence_ids: string[] } }
export type FailureItem = { code: string; severity: string; message: string; refs: { steps: number[]; evidence_ids: string[] } }
export type Evaluation = {
  id: string; run_id: string; incident_id: string; created_at: string; evaluator_version: string; scoring_config_version: string; scoring_config_hash: string
  run_content_hash: string; verification_status: 'verified' | 'unverified' | 'partially_verified'; label_hash: string | null; overall_score: number | null
  score_cap_applied: boolean; metrics: Metric[]; failures: FailureItem[]; agent_config_version: string
  score: { score_basis: string; score_note: string; scored_metrics: string[] }
  ground_truth?: { case_id: string; kind: string; suite?: string; split?: string; dataset?: string | null; expected_outcome: string; root_cause: string | null; note: string | null }
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try { res = await judgeFetch(`${API}${path}`, init) } catch (e) { throw new ApiError(`Could not reach the API: ${String(e)}`, 0) }
  let body: unknown = null
  try { body = await res.json() } catch { /* non-JSON body */ }
  if (!res.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail
    throw new ApiError(typeof detail === 'string' ? detail : `Request failed (${res.status})`, res.status)
  }
  return body as T
}

export const TERMINAL: RunStatus[] = ['succeeded', 'failed', 'timed_out', 'limit_reached', 'cancelled']
export const isActive = (s: RunStatus) => !TERMINAL.includes(s)

// ---------- M2: detection, correlation, management, time series ----------
export type Anomaly = {
  id: string; rule_id: string; category: string; severity: 'low' | 'medium' | 'high'; service: string | null
  window_start: string | null; window_end: string | null; score: number; summary: string; basis: 'threshold' | 'baseline'
  details: Record<string, unknown>; evidence_ids: string[]; evidence_total: number
}
export type CorrelationGroup = {
  id: string; anomaly_ids: string[]; services: string[]; window_start: string | null; window_end: string | null; basis: string[]
  earliest_signal_anomaly_id: string | null; preceding_change_anomaly_ids: string[]; statement: string
  timeline: { at: string | null; anomaly_id: string; rule_id: string; category: string; service: string | null; summary: string; evidence_ids: string[] }[]
}
export type DetectionResult = {
  detector_version: string; note: string; counts: { evidence: number; logs: number; metrics: number; timed: number; untimed: number }
  anomalies: Anomaly[]; correlations: CorrelationGroup[]; uncorrelated_anomaly_ids: string[]
  skipped: { rule_id: string; reason: string; observed: number; required: number; unit?: string; scope?: string }[]
}
export type DetectionRunSummary = { id: string; created_at: string; detector_version: string; config_version: string; config_hash: string; included_incident_ids: string[]; evidence_count: number; anomaly_count: number }
export type DetectionRun = DetectionRunSummary & { incident_id: string; result: DetectionResult }
export type TimeSeries = {
  bucket_seconds: number; start: string | null; end: string | null; data_start?: string | null; data_end?: string | null; included_incident_ids: string[]
  buckets: { start: string; total: number; errors: number; warnings: number }[]
  services: { service: string; total: number[]; errors: number[] }[]
  metrics: { service: string; metric: string; unit: string; points: { at: string; value: number; evidence_id: string }[] }[]
  untimed_log_events: number; untimed_metric_points: number
}
export type IncidentDetail = Incident & { affected_services: string[]; merged_into: string | null }
export type HistoryEvent = { id: number; at: string; kind: string; actor: string; data: Record<string, unknown> }

export const STATUS_TRANSITIONS: Record<string, string[]> = {
  imported: ['detected', 'investigating'], detected: ['investigating'], investigating: ['diagnosed'],
  diagnosed: ['reviewed', 'investigating'], reviewed: ['resolved', 'investigating'], resolved: ['investigating'], merged: [],
}
export const SEVERITIES = ['unknown', 'low', 'medium', 'high', 'critical'] as const

export const postJson = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// ---------- M3: evidence graph and timeline ----------
export type Epistemic = 'observed' | 'correlated' | 'inferred' | 'verified'
export type GraphNode = {
  id: string; kind: 'service' | 'evidence' | 'anomaly' | 'change' | 'correlation' | 'hypothesis' | 'diagnosis'; label: string; ref: string
  service?: string | null; at?: string | null; severity?: string; epistemic?: Epistemic; assessment?: string; stance?: string; rule_id?: string
  details?: Record<string, unknown>; basis?: string | string[]; statement?: string; services?: string[]; confidence?: number; evaluation_id?: string | null
  model_id?: string; evidence_kind?: string; incident_id?: string
}
export type GraphEdge = { id: string; relation: string; source: string; target: string; epistemic: Epistemic; label: string; provenance: { source: string; id: string | null; evidence_ids?: string[]; evaluation_id?: string } }
export type EvidenceGraph = {
  nodes: GraphNode[]; edges: GraphEdge[]; legend: Record<Epistemic, string>; banner: string; notes: string[]; filters: Record<string, string>
  counts: { evidence_total: number; evidence_matching_filters: number; evidence_shown: number; evidence_truncated: number; nodes: number; edges: number }
  sources: { detection_run_id: string | null; run_id: string | null; evaluation_id: string | null }; services: string[]; included_incident_ids: string[]
}
export type TimelineItem = {
  at: string | null; end?: string | null; type: 'evidence' | 'anomaly' | 'change' | 'correlation' | 'investigation' | 'evaluation'; epistemic: Epistemic; ref: string; label: string
  service?: string | null; level?: string; evidence_id?: string; evidence_ids?: string[]; run_id?: string; evaluation_id?: string; statement?: string; severity?: string
}
export type Timeline = { items: TimelineItem[]; untimed: TimelineItem[]; total: number; untimed_total: number; limit: number; note: string }

// ---------- M4: improvement loop ----------
export type AgentVersion = { version: string; temperature?: number | null; author?: 'developer' | 'improver agent'; parent?: string | null; change_spec?: Record<string, string> | null; prompt_diff?: string | null; tool_specs?: { name: string; description: string; steps: string[] }[]; valid: boolean; config_hash: string | null; prompt_hash: string | null; limits: Record<string, number> | null; tools: string[] | null; files: string[]; error: string | null }
export type VersionEvent = { id: number; at: string; version: string; kind: 'activated' | 'activated_without_improvement' | 'rolled_back' | 'promotion_blocked' | 'forced'; actor: string; data: Record<string, unknown> }
export type AgentVersions = { active_version: string; items: AgentVersion[]; history: VersionEvent[] }
export type Proposal = {
  id: string; created_at: string; updated_at: string; status: 'pending' | 'applied' | 'rejected' | 'rolled_back'; source_run_id: string; source_evaluation_id: string
  source_agent_version: string; incident_id: string; failure_codes: string[]; generator_version: string; applied_version: string | null
  body: { title: string; kind: string; observed_weakness: string[]; suspected_reason: { text: string[]; label: string }; proposed_change: string[]; evidence: { steps: number[]; evidence_ids: string[] }
    target_files: string[]; suggested_version: string; regression_cases: string[]; unhandled_failure_codes: string[] }
  history?: { at: string; kind: string; actor: string; data: Record<string, unknown> }[]
}
export type BenchmarkCase = { incident_id: string; status: string; run_id: string | null; evaluation_id: string | null; error?: string | null; score?: number | null; verification?: string | null; root_cause_accuracy?: string | null; insufficient_evidence_handling?: string | null; failures?: string[] }
/** Counts only, computed by the server (a held-out case never says which way it went). */
export type BenchmarkCounts = { right: number; wrong: number; ran_out: number; other: number; total: number }
export type Benchmark = { id: string; counts?: BenchmarkCounts; created_at: string; finished_at: string | null; agent_version: string; agent_config_hash: string; status: 'running' | 'completed' | 'failed'; error: string | null; provider: string; model_id: string; suite?: string; split?: string | null; cases: BenchmarkCase[] }
export type ComparisonRow = { incident_id: string; outcome: 'improved' | 'regressed' | 'unchanged' | 'incomparable'; reasons: string[]; baseline: BenchmarkCase | null; candidate: BenchmarkCase | null }
export type Comparison = { baseline: Partial<Benchmark>; candidate: Partial<Benchmark>; cases: ComparisonRow[]; summary: Record<ComparisonRow['outcome'], number>; warnings: string[]; score_drop_threshold: number }

// ---------- M5: datasets, live sources, notifications ----------
export type Dataset = { id: string; name: string; upstream: string; commit: string; license: string; citation: string; content: string; labels: string
  fetched: { commit: string; fetched_at: string; files: number } | null; available_issues: number; imported: number; fetch_command: string }
export type SyncRow = { id: string; source_id: string; started_at: string; finished_at: string | null; status: 'running' | 'ok' | 'partial' | 'error'; fetched: number; inserted: number
  duplicates: number; window_start_ms: number | null; window_end_ms: number | null; incident_id: string | null; detection_run_id: string | null; error_code: string | null; error: string | null }
export type Source = { id: string; kind: 'cloudwatch_logs' | 'opensearch'; name: string; config: Record<string, unknown>; enabled: boolean; poll_interval_s: number; auto_investigate: boolean
  created_at: string; cursor_ms: number | null; current_incident_id: string | null; freshness: 'never_synced' | 'fresh' | 'stale' | 'failing'; last_success_at: string | null
  last_sync: SyncRow | null; syncing: boolean }
export type Notification = { id: string; created_at: string; kind: string; severity: string; title: string; body: Record<string, unknown>; incident_id: string | null
  source_id: string | null; run_id: string | null; read_at: string | null }
