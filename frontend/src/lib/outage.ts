/** Types and calls for the public-outage import, the case story (timeline) and the post-incident report. */
import { api, postJson, type Incident } from './api'

export type OutageRow = { line: number; at: string | null; message: string; service: string; services: string[]; level: string; url: string | null; warnings: string[]; problems: string[] }
export type OutageReportRow = { line: number; at: string | null; count: number | null; warnings: string[]; problems: string[] }
export type OutagePreview = { rows: OutageRow[]; reports: OutageReportRow[]; links: string[]; bad_links: string[]; valid: number; skipped: number; reports_valid: number; services: string[]; from: string | null; to: string | null }
export type OutageInput = { title: string; source_name: string; text: string; links: string[]; reports: string[]; services: string[]; date: string | null; public_confirmed: boolean }

export const previewOutage = (body: OutageInput) => postJson<OutagePreview>('/api/incidents/public-outage/preview', body)
export const createOutage = (body: OutageInput) => postJson<Incident & { imported: number; skipped: number }>('/api/incidents/public-outage', body)

export type MarkerKind = 'first_report' | 'acknowledged' | 'mitigated' | 'resolved'
export type StoryEvent = { id: string; at: string; service: string; services: string[]; level: string; text: string; kind: string; url: string | null; source_name: string | null }
export type Story = {
  incident_id: string; source_kind: string
  mix: { metrics: number; reports: number; status_updates: number; logs: number; structure: number }
  events: StoryEvent[]; lanes: { service: string; count: number }[]
  markers: { kind: MarkerKind; evidence_id: string; at: string }[]
  reports: { id: string; at: string; count: number }[]
  start: string | null; end: string | null; untimed: number; truncated: boolean; note: string
}
export const getStory = (incidentId: string) => api<Story>(`/api/incidents/${encodeURIComponent(incidentId)}/story`)

export type OfficialReport = { incident_id: string; added_at: string; text: string; url: string | null; component: string | null; mechanism: string[][] }
export type Graded = { run_id: string; evaluation_id?: string; accuracy?: string; overall_score?: number | null; error?: string }
export const getOfficialReport = (incidentId: string) => api<{ report: OfficialReport | null }>(`/api/incidents/${encodeURIComponent(incidentId)}/official-report`).then(r => r.report)
export const addOfficialReport = (incidentId: string, body: { text: string; url?: string; component?: string; mechanism: string[] }) =>
  postJson<{ report: OfficialReport; graded: Graded[] }>(`/api/incidents/${encodeURIComponent(incidentId)}/official-report`, body)

export const MARKER_WORDS: Record<MarkerKind, { label: string; icon: string }> = {
  first_report: { label: 'First report', icon: 'flag' },
  acknowledged: { label: 'Acknowledged', icon: 'visibility' },
  mitigated: { label: 'Mitigation under way', icon: 'build' },
  resolved: { label: 'Resolved', icon: 'check_circle' },
}

export const isPublicOutage = (i: Pick<Incident, 'source_kind'>) => i.source_kind === 'public-report'

/** Split a textarea into non-empty lines. */
export const lines = (t: string) => t.split(/\r?\n/).map(l => l.trim()).filter(Boolean)

import type { Evaluation, Run } from './api'
import type { OutcomeKind } from './outcome'

/** What the referee found, in the words of a case that has only a provider's status updates. Accuracy is graded only after an official report is added. */
export function outageVerdict(run: Run | null, ev: Evaluation | null): { kind: OutcomeKind; text: string; grounded: boolean | null } | null {
  if (!run?.answer || !ev || ev.verification_status === 'verified') return null
  if (run.answer.status !== 'diagnosed') return { kind: 'undetermined', text: 'Still unknown', grounded: null }
  const ok = (id: string) => ev.metrics.find(m => m.id === id)?.status
  const bad = ok('unsupported_claim_rate') === 'fail' || ok('citation_integrity') === 'fail' || ev.failures.some(f => f.code === 'UNSUPPORTED_DIAGNOSIS')
  return bad ? { kind: 'guessing', text: 'Some claims have no source', grounded: false } : { kind: 'proven', text: 'Every claim cites an update', grounded: true }
}
