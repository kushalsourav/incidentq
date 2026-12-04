'use client'
/**
 * A shift: several unseen incidents one after another, then one round of learning. Everything on screen comes from the shift's stored events,
 * so a finished shift replays from the same events a running one streams.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { API, api, postJson } from './api'
export type ShiftStatus = 'running' | 'awaiting_decision' | 'completed' | 'stopped' | 'failed'
export type Shift = {
  id: string; created_at: string; updated_at: string; status: ShiftStatus; incidents: number; speed: number; champion_start: string | null; champion_end: string | null
  current_run_id: string | null; summary: string | null; error: string | null; state: Record<string, any>; sources: number
}
export type ShiftEvent = { id: number; at: string; kind: string; data: Record<string, any> }
export type ShiftPlan = {
  available: boolean; reason?: string; incidents: number; champion: string; model_id?: string; limited?: boolean; remaining?: number | null; limit?: number; reserve?: number; sufficient?: boolean; resets_at?: string
  parts?: { incidents: number; improver: number; candidate_benchmarks: number; champion_benchmarks: number; failure_bank_reruns: number }; total?: number
  test_set?: Record<string, number>; champion_rerun?: string[]; available_incidents?: number; replayed_before?: number; learns_at?: number; judge?: { shifts_used: number; shifts_limit: number } | null
}
export const planShift = (incidents: number, model?: string, scenario?: string) => {
  const q = new URLSearchParams({ incidents: String(incidents) })
  if (scenario) q.set('scenario', scenario)
  if (model && model !== 'auto') q.set('model', model)
  return api<ShiftPlan>(`/api/shifts/plan?${q}`)
}
export type ShiftStart = { incidents?: number; model?: string; scenario?: string; random?: boolean; speed?: number }
export const startShift = (incidents: number, model?: string, scenario?: string, more: Pick<ShiftStart, 'random' | 'speed'> = {}) => postJson<Shift>('/api/shifts', { incidents, ...(scenario ? { scenario } : {}), ...(model && model !== 'auto' ? { model } : {}), ...(more.random ? { pick: 'random' } : {}), ...(more.speed ? { speed: more.speed } : {}) })
export const getShift = (id: string) => api<Shift>(`/api/shifts/${encodeURIComponent(id)}`)
export const listShifts = () => api<{ items: Shift[] }>('/api/shifts').then(r => r.items)
export const decideShift = (id: string, approved: boolean, reason: string) => postJson<Shift>(`/api/shifts/${encodeURIComponent(id)}/decision`, { approved, reason })
export const stopShift = (id: string) => postJson<Shift>(`/api/shifts/${encodeURIComponent(id)}/stop`, {})
const KINDS = ['shift_started', 'incident_started', 'paged', 'incident_finished', 'repair_simulated', 'repair_left_for_person', 'recovery_checked', 'bank_changed', 'learning_started', 'learning_run', 'improver_stopped', 'drafted', 'draft_checked',
  'champion_rerun', 'learning_cases', 'improver_step', 'draft_writing', 'benchmark_compared', 'gate_result', 'gate_retry', 'promote_ready', 'promotion_decided', 'learning_finished', 'rerun_started', 'rerun_finished', 'shift_finished']
/** Subscribes to a shift's events. `paced` replays stored events with their original timing (for a finished shift). Reconnects from the last event id. */
export function useShiftStream(shiftId: string | null, paced: number | null) {
  const [events, setEvents] = useState<ShiftEvent[]>([])
  const [ended, setEnded] = useState(false)
  const last = useRef(0)
  useEffect(() => {
    setEvents([]); setEnded(false); last.current = 0
    if (!shiftId) return
    let closed = false
    let es: EventSource | null = null
    let timer: number | undefined
    const open = () => {
      if (closed) return
      const q = new URLSearchParams({ after: String(last.current) })
      if (paced) q.set('replay_speed', String(paced))
      es = new EventSource(`${API}/api/shifts/${encodeURIComponent(shiftId)}/events?${q}`)
      const onEvent = (m: MessageEvent) => {
        try {
          const e = JSON.parse(m.data) as ShiftEvent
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
  }, [shiftId, paced])
  return { events, ended }
}
/** The shift record, refreshed while it is running. */
export function useShift(shiftId: string | null, refreshKey: number) {
  const [shift, setShift] = useState<Shift | null>(null)
  const load = useCallback(() => { if (shiftId) getShift(shiftId).then(setShift).catch(() => undefined) }, [shiftId])
  useEffect(() => { setShift(null); load() }, [load])
  useEffect(() => { load() }, [refreshKey, load])
  return { shift, reload: load }
}
// ---------------------------------------------------------------- the story, from events
export type Tone = 'done' | 'bad' | 'active' | 'idle' | 'wait'
export type Chip = { key: string; icon: string; text: string; tone: Tone; runId?: string; title?: string; group: 'incident' | 'learning' | 'rerun' }
export const VERDICT_WORD: Record<string, string> = { proven: 'Proven', not_proven: 'Not proven', declined: 'Declined to name a cause', ran_out: 'Stopped without an answer', stopped: 'Stopped', no_alert: 'No alert' }
export type Point = { n: number; proven: boolean; cumulative: number; version: string | null; title: string | null; verdict: string }
export type Rerun = { index: number; title: string | null; before: boolean; after: boolean; verdict: string; incidentId?: string }
export type LearningCases = { thisRun: number; practice: number; cheaper: boolean }
export type Promote = { runId: string; candidate: string; parent: string | null; problem?: string; change?: string; expected?: string; risks?: string; benchmarks: Record<string, { improved: number; regressed: number; unchanged: number }>; gate?: { allowed: boolean; reasons: string[] } | null }
export type TestRow = { improved: number; regressed: number; unchanged: number }
export type ShiftStory = {
  improverStep: { call: number; tool: string | null } | null; draftRejected: number
  draftLive: { spec: string; diff: string[]; changed: string[]; writes: number } | null
  tests: Record<string, TestRow>; regressed: Record<string, string[]>; learningCases: LearningCases | null; gate: { allowed: boolean; reasons: string[]; retried: boolean } | null; changes: string[]
  started?: ShiftEvent['data']; chips: Chip[]; points: Point[]; reruns: Rerun[]; banked: number; promote: Promote | null; decided: { approved: boolean } | null; drafts: { version: string; outcome: string }[]
  latestRunId: string | null; incidentRunId: string | null; sampleRunId: string | null; learning: { failures: number; champion: string } | null; finished?: ShiftEvent['data']; championNow: string | null; notes: string[]
}
/** A change sentence as a bullet: no first person, no more than about 240 characters. */
export const tidyChange = (t: string) => { const s = t.replace(/^I\s+(?:have\s+)?(\w+)/, (_m, v: string) => v[0].toUpperCase() + v.slice(1)).trim(); return s.length > 240 ? `${s.slice(0, 239)}…` : s }
const shortTitle = (t?: string | null) => (t ?? '').replace(/ at \d\d:\d\d UTC$/, '') || 'Incident'
export function deriveShift(events: ShiftEvent[]): ShiftStory {
  const out: ShiftStory = { improverStep: null, draftRejected: 0, draftLive: null, tests: {}, regressed: {}, learningCases: null, gate: null, changes: [], chips: [], points: [], reruns: [], banked: 0, promote: null, decided: null, drafts: [], latestRunId: null, incidentRunId: null, learning: null, championNow: null, notes: [], sampleRunId: null }
  const chip = (c: Chip) => { const i = out.chips.findIndex(x => x.key === c.key); if (i >= 0) out.chips[i] = c; else out.chips.push(c) }
  let proven = 0
  let quiet = 0
  for (const e of events) {
    const d = e.data
    switch (e.kind) {
      case 'shift_started': out.started = d; out.championNow = d.champion ?? null; break
      case 'incident_started': out.latestRunId = d.run_id; out.incidentRunId = d.run_id; if (!out.sampleRunId) out.sampleRunId = d.run_id; out.championNow = d.version ?? out.championNow
        chip({ key: `inc-${e.id}`, group: 'incident', icon: 'sensors', text: `Incident ${d.index + 1} of ${d.total}`, tone: 'active', runId: d.run_id }); break
      case 'paged': { const k = [...out.chips].reverse().find(c => c.group === 'incident' && c.tone === 'active'); if (k) chip({ ...k, icon: 'notifications_active', text: shortTitle(d.summary), title: String(d.summary) }); break }
      case 'incident_finished': {
        const k = [...out.chips].reverse().find(c => c.group === 'incident' && c.runId === d.run_id)
        const verdict = String(d.verdict)
        if (verdict === 'no_alert') {
          quiet += 1
          if (k) out.chips.splice(out.chips.indexOf(k), 1)
          chip({ key: 'quiet', group: 'incident', icon: 'notifications_off', text: quiet === 1 ? 'One incident paged nobody, set aside' : `${quiet} incidents paged nobody, set aside`, tone: 'idle', title: 'The entry service never changed, so nobody was paged. Another incident took its place.' })
          break
        }
        if (verdict === 'proven') proven += 1
        out.points.push({ n: out.points.length + 1, proven: verdict === 'proven', cumulative: proven / (out.points.length + 1), version: d.version ?? null, title: d.title ?? null, verdict })
        if (k) chip({ ...k, icon: verdict === 'proven' ? 'verified' : 'cancel', text: `${shortTitle(d.title ?? k.text)}: ${VERDICT_WORD[verdict] ?? verdict}${verdict === 'proven' && d.repair ? ', repair simulated' : ''}`, tone: verdict === 'proven' ? 'done' : 'bad', title: String(d.repair ?? d.title ?? '') })
        break
      }
      case 'bank_changed': out.banked = d.count; break
      case 'learning_started': out.learning = { failures: d.failures, champion: d.champion }; chip({ key: 'learn', group: 'learning', icon: 'school', text: `Learning from ${d.failures} failures`, tone: 'active' }); break
      case 'learning_run': out.latestRunId = d.run_id; chip({ key: 'learn', group: 'learning', icon: 'school', text: out.learning ? `Learning from ${out.learning.failures} failures` : 'Learning', tone: 'active', runId: d.run_id }); break
      case 'improver_stopped': chip({ key: `imp-${e.id}`, group: 'learning', icon: 'error', text: 'The improver stopped with an error', tone: 'bad', runId: d.run_id }); break
      case 'drafted': if (d.change_spec?.Change) out.changes = String(d.change_spec.Change).split(/(?<=[.!?])\s+/).map((x: string) => x.trim()).filter(Boolean).slice(0, 4).map(tidyChange)
        out.drafts.push({ version: d.version, outcome: 'drafted' }); chip({ key: `draft-${d.version}`, group: 'learning', icon: 'edit_note', text: `Drafted ${d.version}`, tone: 'done', runId: d.run_id }); break
      case 'champion_rerun': chip({ key: `rerun-${d.version}`, group: 'learning', icon: 'refresh', text: `Measured ${d.version} again`, tone: 'idle', title: `${d.reason}. ${d.note ?? ''}`, runId: d.run_id }); break
      case 'draft_writing': out.draftLive = { spec: String(d.spec ?? ''), diff: (d.system_diff ?? []) as string[], changed: (d.changed ?? []) as string[], writes: Number(d.write ?? 0) }; break
      case 'improver_step': out.improverStep = { call: d.call, tool: d.tool ?? null }; break
      case 'draft_checked': if (d.ok === false) out.draftRejected += 1; break
      case 'learning_cases': out.learningCases = { thisRun: d.this_run ?? 0, practice: d.practice ?? 0, cheaper: !!d.cheaper }; break
      case 'benchmark_compared': { const s = d.summary ?? {}; out.tests[`${d.suite}/${d.split}`] = { improved: s.improved ?? 0, regressed: s.regressed ?? 0, unchanged: s.unchanged ?? 0 }
        out.regressed[`${d.suite}/${d.split}`] = ((d.cases ?? []) as { incident_id: string; outcome: string }[]).filter(c => c.outcome === 'regressed').map(c => c.incident_id); break }
      case 'gate_result': {
        out.gate = { allowed: !!d.allowed, reasons: d.reasons ?? [], retried: out.gate?.retried ?? false }
        const v = [...out.drafts].reverse()[0]
        if (v) v.outcome = d.allowed ? 'allowed' : 'blocked'
        chip({ key: `gate-${e.id}`, group: 'learning', icon: d.allowed ? 'shield_lock' : 'block', text: d.allowed ? 'Gate: allowed to ask' : 'Gate: blocked', tone: d.allowed ? 'done' : 'bad', title: (d.reasons ?? []).join('. '), runId: d.run_id }); break
      }
      case 'gate_retry': out.tests = {}; out.regressed = {}; if (out.gate) out.gate.retried = true; chip({ key: `retry-${e.id}`, group: 'learning', icon: 'replay', text: 'One more try with the gate\u2019s reasons', tone: 'idle', runId: d.run_id }); break
      case 'promote_ready': out.changes = String(d.change ?? '').split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean).slice(0, 4).map(tidyChange)
        out.promote = { runId: d.run_id, candidate: d.candidate, parent: d.parent ?? null, problem: d.problem, change: d.change, expected: d.expected, risks: d.risks, benchmarks: d.benchmarks ?? {}, gate: d.gate }
        chip({ key: 'promote', group: 'learning', icon: 'how_to_reg', text: `Promote ${d.candidate}?`, tone: 'wait', runId: d.run_id }); break
      case 'promotion_decided': out.decided = { approved: !!d.approved }; chip({ key: 'promote', group: 'learning', icon: d.approved ? 'rocket_launch' : 'do_not_disturb_on', text: d.approved ? `${d.candidate} promoted` : `${d.candidate} not promoted`, tone: d.approved ? 'done' : 'bad' }); break
      case 'learning_finished': chip({ key: 'learn', group: 'learning', icon: 'school', text: String(d.text), tone: d.outcome === 'activated' ? 'done' : 'idle', runId: d.run_id }); if (d.outcome === 'activated') out.championNow = d.candidate; break
      case 'rerun_started': out.latestRunId = d.run_id; out.incidentRunId = d.run_id; chip({ key: `re-${d.index}`, group: 'rerun', icon: 'history', text: `Trying case ${d.index + 1} again`, tone: 'active', runId: d.run_id }); break
      case 'rerun_finished': out.reruns.push({ index: d.index, title: d.title, before: !!d.before, after: !!d.after, verdict: d.verdict, incidentId: d.incident_id })
        chip({ key: `re-${d.index}`, group: 'rerun', icon: d.after ? 'verified' : 'cancel', text: `${shortTitle(d.title)}: ${d.after ? 'now proven' : 'still not proven'}`, tone: d.after ? 'done' : 'bad', runId: d.run_id }); break
      case 'shift_finished': out.finished = d; out.championNow = d.champion_end ?? out.championNow; break
      default: break
    }
  }
  if (out.promote && out.decided) out.promote = null
  return out
}
/** "v4" as visitors read it. */
export const versionWord = (v?: string | null) => (v ? `version ${v.replace(/^v/i, '')}` : 'the current version')
export const SUITE_WORDS: Record<string, string> = {
  'catalog/dev': 'Practice incidents', 'catalog/heldout': 'Unseen incidents', 'confirmed/dev': 'Your confirmed incidents',
  'petshop/dev': 'Practice cases, real AWS', 'petshop/heldout': 'Unseen cases, real AWS', 'controlled/dev': 'Practice cases, training', 'controlled/heldout': 'Unseen cases, training',
}
/** What the gate decided, in one sentence. */
export function gateSentence(story: ShiftStory, titles?: Map<string, string>): string | null {
  const g = story.gate
  if (!g) return null
  const rows = Object.values(story.tests)
  const worse = rows.reduce((n, r) => n + r.regressed, 0)
  const better = rows.reduce((n, r) => n + r.improved, 0)
  const name = (id: string) => titles?.get(id) ?? 'one incident'
  const worseIds = [...new Set(Object.values(story.regressed).flat())]
  if (g.allowed) return better > 0 ? 'The gate allows it: it got worse on no incident and better on at least one.' : 'The gate allows it: it did as well everywhere, with fewer lookups.'
  const why = worse > 0 ? `the new version got worse on ${worse} incident${worse === 1 ? '' : 's'}${worseIds.length ? `: ${worseIds.slice(0, 3).map(name).join(', ')}` : ''}`
    : better === 0 ? 'the new version did not do better on any incident' : 'it did not meet the rules'
  return `The gate blocked it: ${why}.${g.retried ? ' The improver tried once more.' : ''} The current version stays.`
}
