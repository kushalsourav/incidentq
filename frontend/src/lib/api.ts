/**
 * The browser always calls its own origin. Next.js (next.config.ts) proxies /api/* and /health to FastAPI, so the
 * backend address is server-side configuration (INCIDENTIQ_API_URL) and never reaches client code.
 */
export const API = ''

export type Incident = { id: string; title: string; source_kind: string; status: string; severity: string; event_count: number; created_at: string }
export type Evidence = { id: string; timestamp: string | null; ts_utc?: string | null; service: string; level: string; message: string; source_file: string; source_line: number; source_alias?: string }
export type Health = { status: string; phase: string; ai_investigator_available: boolean; ai_investigator_reason: string | null; evaluator_version: string }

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
  answer: Answer | null; citation_errors: CitationError[]; content_hash: string | null
  citations?: { ref: string; evidence_id: string; valid: number }[]; latest_evaluation?: EvalSummary | null
}
export type Step = {
  ordinal: number; kind: string; tool_name: string | null; arguments_json: string | null; result_json: string | null; result_truncated: number
  returned_evidence_ids: string[]; started_at: string; finished_at: string | null; error: string | null
}
export type MetricStatus = 'pass' | 'fail' | 'unverified' | 'not_applicable'
export type Metric = { id: string; status: MetricStatus; value: number | null; criteria: string; details: Record<string, unknown>; refs: { steps: number[]; evidence_ids: string[] } }
export type FailureItem = { code: string; severity: string; message: string; refs: { steps: number[]; evidence_ids: string[] } }
export type Evaluation = {
  id: string; run_id: string; incident_id: string; created_at: string; evaluator_version: string; scoring_config_version: string; scoring_config_hash: string
  run_content_hash: string; verification_status: 'verified' | 'unverified' | 'partially_verified'; label_hash: string | null; overall_score: number | null
  score_cap_applied: boolean; metrics: Metric[]; failures: FailureItem[]; agent_config_version: string
  score: { score_basis: string; score_note: string; scored_metrics: string[] }
  ground_truth?: { case_id: string; kind: string; expected_outcome: string; root_cause: string | null; note: string | null }
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try { res = await fetch(`${API}${path}`, init) } catch (e) { throw new ApiError(`Could not reach the API: ${String(e)}`, 0) }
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
