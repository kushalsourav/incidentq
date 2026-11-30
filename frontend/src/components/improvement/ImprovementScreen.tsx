'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, api, postJson, type AgentVersions, type Benchmark, type Comparison, type Proposal } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { useApp } from '../AppProvider'
import { ChipList } from '../EvidenceChip'
import { isReadOnly, WriteOnly, writeGuard } from '../readOnly'

const OUTCOME_STYLE: Record<string, string> = { improved: 'text-[#8fe0bb]', regressed: 'text-[#ef9c99]', unchanged: 'text-[#9daebe]', incomparable: 'text-[#f3c682]' }
const REASON_TEXT: Record<string, string> = {
  baseline_missing: 'choose a completed benchmark of the active version', candidate_missing: 'choose a completed benchmark of this version',
  not_completed: 'both benchmarks must be completed', baseline_version_mismatch: 'the baseline is not a benchmark of the active version',
  candidate_version_mismatch: 'the candidate benchmark is for a different version', no_improvement_needs_reason: 'no case improved; give a reason to promote anyway',
  already_active: 'already active', stub_benchmark: 'a benchmark used the protocol stub, which ignores prompts; it is not evidence about a version',
  model_mismatch: 'the two benchmarks used different models', case_set_mismatch: 'the two benchmarks ran different cases',
  router_model: 'a benchmark used a router model id, which picks a different model per request; pin one model',
  served_model_mismatch: 'the provider served more than one distinct model across the two benchmarks',
  model_snapshot_mismatch: 'the catalog listed a different dated model snapshot for one of the benchmarks',
  scoring_mismatch: 'the evaluations used different evaluator or scoring versions', comparison_missing: 'no comparison of completed benchmarks',
}
const reasonText = (r: string) => (r.startsWith('regressions:') ? `${r.split(':')[1]} case(s) regressed` : r.startsWith('incomparable:') ? `${r.split(':')[1]} case(s) could not be compared` : REASON_TEXT[r] ?? r)
const msg = (e: unknown) => (e instanceof ApiError && typeof e.message === 'string' ? e.message : e instanceof Error ? e.message : String(e))

async function activateCall(version: string, body: unknown): Promise<{ ok: true; forced: boolean; withoutImprovement: boolean } | { ok: false; message: string; reasons: string[] }> {
  const res = await fetch(`/api/agent-versions/${encodeURIComponent(version)}/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (res.ok) return { ok: true, forced: data.forced === true, withoutImprovement: data.without_improvement === true }  // report what the server recorded, not what was requested
  const detail = data.detail
  return { ok: false, message: typeof detail === 'string' ? detail : detail?.message ?? `Request failed (${res.status})`, reasons: Array.isArray(detail?.reasons) ? detail.reasons : [] }
}

export function ComparisonTable({ comparison }: { comparison: Comparison }) {
  return <div className="px-5 pb-4" aria-label="Benchmark comparison">
    <p className="mb-2 text-xs text-[#9daebe]">{comparison.baseline.agent_version} ({comparison.baseline.model_id}) → {comparison.candidate.agent_version} ({comparison.candidate.model_id}):{' '}
      {(['improved', 'regressed', 'unchanged', 'incomparable'] as const).map(k => <span key={k} className={`mr-3 ${OUTCOME_STYLE[k]}`}>{comparison.summary[k]} {k}</span>)}</p>
    {comparison.warnings.map((w, i) => <p key={i} className="warn-box mb-2" role="note">{w}</p>)}
    <table className="w-full text-left text-[12px]"><thead className="text-[#8ea5b8]"><tr><th className="py-1">Case</th><th>Baseline</th><th>Candidate</th><th>Outcome</th></tr></thead>
      <tbody>{comparison.cases.map(r => <tr key={r.incident_id} className="border-t border-[#223142] align-top">
        <td className="py-1.5 pr-2"><code>{r.incident_id}</code></td>
        {[r.baseline, r.candidate].map((c, i) => <td key={i} className="pr-2">{c?.evaluation_id ? <>{c.score != null ? c.score.toFixed(1) : 'not scored'} · accuracy {c.root_cause_accuracy ?? '—'}
          {c.failures && c.failures.length > 0 && <div className="text-[10.5px] text-[#ef9c99]">{c.failures.join(', ')}</div>}
          {c.run_id && <div><Link className="text-[10.5px]" href={hrefFor({ screen: 'evaluation', incidentId: r.incident_id, runId: c.run_id })}>evaluation</Link></div>}</> : <span className="muted">{c?.status ?? 'missing'}{c?.error ? `: ${c.error}` : ''}</span>}</td>)}
        <td className={OUTCOME_STYLE[r.outcome]}><b>{r.outcome}</b>{r.reasons.map((x, i) => <div key={i} className="text-[10.5px]">{x}</div>)}</td>
      </tr>)}</tbody></table>
  </div>
}

export function ImprovementScreen() {
  const { health } = useApp()
  const readOnly = isReadOnly(health)
  const [versions, setVersions] = useState<AgentVersions | null>(null)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [benchmarks, setBenchmarks] = useState<Benchmark[]>([])
  const [selected, setSelected] = useState<Proposal | null>(null)
  const [task, setTask] = useState('')
  const [baseline, setBaseline] = useState('')
  const [candidate, setCandidate] = useState('')
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [blocked, setBlocked] = useState<{ version: string; reasons: string[]; message: string } | null>(null)
  const [reason, setReason] = useState('')
  const [applyVersion, setApplyVersion] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [v, p, b] = await Promise.all([api<AgentVersions>('/api/agent-versions'), api<{ items: Proposal[] }>('/api/proposals'), api<{ items: Benchmark[] }>('/api/benchmarks')])
      setVersions(v); setProposals(p.items); setBenchmarks(b.items); setError('')
    } catch (e) { setError(msg(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!benchmarks.some(b => b.status === 'running')) return
    const t = setInterval(() => { void load() }, 1500)
    return () => clearInterval(t)
  }, [benchmarks, load])
  useEffect(() => {
    setComparison(null)
    if (!baseline || !candidate) return
    api<Comparison>(`/api/benchmarks/compare?baseline=${encodeURIComponent(baseline)}&candidate=${encodeURIComponent(candidate)}`).then(setComparison).catch(e => setError(msg(e)))
  }, [baseline, candidate])

  const openProposal = async (id: string) => {
    try { const [p, t] = await Promise.all([api<Proposal>(`/api/proposals/${id}`), fetch(`/api/proposals/${id}/kiro-task`).then(r => r.text())]); setSelected(p); setTask(t) } catch (e) { setError(msg(e)) }
  }
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(''); setNotice('')
    try { await fn(); if (done) setNotice(done); await load() } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  const [suite, setSuite] = useState('controlled')
  const [split, setSplit] = useState('')
  const startBenchmark = (v: string) => run(() => postJson('/api/benchmarks', { agent_version: v, suite, split: split || undefined }), `Benchmark for ${v} started (${suite}${split ? `, ${split}` : ''}).`)
  const activate = async (v: string, force = false) => {
    setBusy(true); setError(''); setNotice(''); setBlocked(null)
    const r = await activateCall(v, { baseline_benchmark_id: baseline || undefined, candidate_benchmark_id: candidate || undefined, reason: reason || undefined, force })
    if (r.ok) setNotice(`${v} is now active${r.forced ? ' (forced past the guard)' : r.withoutImprovement ? ' (no case improved; recorded with your reason)' : ''}.`)
    else if (r.reasons.length) setBlocked({ version: v, reasons: r.reasons, message: r.message })
    else setError(r.message)
    setBusy(false); await load()
  }
  const completed = benchmarks.filter(b => b.status === 'completed')
  const benchmarkRunning = benchmarks.some(b => b.status === 'running')
  const available = health?.ai_investigator_available === true

  return <section className="studio">
    {error && <div className="error" role="alert">{error}</div>}
    {notice && <div className="rounded-lg border border-[#2f7a5a] bg-[#1f4235] px-3 py-2 text-xs text-[#8fe0bb]" role="status">{notice}</div>}
    <div className="panel">
      <div className="panel-title"><div><h2>Investigator versions</h2><small>Runtime config in backend/agent_config/. New versions are added as files (with Kiro), then measured here.</small></div></div>
      {!versions ? <p className="empty">Loading versions…</p> : <div className="px-5 py-3">
        <table className="w-full text-left text-[12px]"><thead className="text-[#8ea5b8]"><tr><th className="py-1">Version</th><th>Config / prompt hash</th><th>Status</th><th /></tr></thead>
          <tbody>{versions.items.map(v => <tr key={v.version} className="border-t border-[#223142]" aria-label={`Version ${v.version}`}>
            <td className="py-2"><b>{v.version}</b>{v.version === versions.active_version && <span className="ml-2 rounded bg-[#1f4235] px-1.5 py-0.5 text-[10px] text-[#8fe0bb]">active</span>}</td>
            <td><code className="text-[11px]">{v.config_hash?.slice(0, 10) ?? '—'} / {v.prompt_hash?.slice(0, 10) ?? '—'}</code></td>
            <td>{v.valid ? 'loadable' : <span className="text-[#ef9c99]">broken: {v.error}</span>}</td>
            <td className="flex flex-wrap justify-end gap-2 py-1.5">
              <button type="button" className="ghost !py-1" title={!available ? health?.ai_investigator_reason ?? '' : benchmarkRunning ? 'A benchmark is running' : ''} {...writeGuard(readOnly, busy || !v.valid || !available || benchmarkRunning)} onClick={() => void startBenchmark(v.version)}>Run benchmark</button>
              {v.version !== versions.active_version && <button type="button" className="ghost !py-1" {...writeGuard(readOnly, busy || !v.valid)} onClick={() => void activate(v.version)}>Activate…</button>}
            </td></tr>)}</tbody></table>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1">Benchmark suite<select aria-label="Benchmark suite" value={suite} onChange={e => setSuite(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
            <option value="controlled">controlled synthetic cases</option><option value="petshop">PetShop (public dataset)</option></select></label>
          <label className="flex items-center gap-1">Split<select aria-label="Benchmark split" value={split} onChange={e => setSplit(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
            <option value="">all</option><option value="dev">dev</option><option value="heldout">held-out</option></select></label>
          <small className="muted">Check a change developed on dev cases against held-out cases before promoting it.</small>
        </div>
        {!available && <p className="hint mt-2" role="status">Benchmarks need a model: {health?.ai_investigator_reason ?? 'API unavailable'}</p>}
        {benchmarkRunning && <p className="hint mt-2">A benchmark is running. Benchmarks run one at a time so their cases do not collide.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1">Baseline<select aria-label="Baseline benchmark" value={baseline} onChange={e => setBaseline(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
            <option value="">choose…</option>{completed.map(b => <option key={b.id} value={b.id}>{b.agent_version} · {b.model_id} · {new Date(b.created_at).toLocaleTimeString()}</option>)}</select></label>
          <label className="flex items-center gap-1">Candidate<select aria-label="Candidate benchmark" value={candidate} onChange={e => setCandidate(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
            <option value="">choose…</option>{completed.map(b => <option key={b.id} value={b.id}>{b.agent_version} · {b.model_id} · {new Date(b.created_at).toLocaleTimeString()}</option>)}</select></label>
          <input aria-label="Promotion reason" {...writeGuard(readOnly)} placeholder="Reason (needed if nothing improved, or to force)" value={reason} onChange={e => setReason(e.target.value)} maxLength={1000}
            className="min-w-64 flex-1 rounded-lg border border-[#34495d] bg-[#0f1824] p-2 text-[#d6e6f2]" />
          <button type="button" className="ghost" {...writeGuard(readOnly, busy)} onClick={() => void run(() => postJson('/api/agent-versions/rollback', { reason: reason || undefined }), 'Rolled back to the previous version.')}>Roll back</button>
        </div>
        {blocked && <div className="warn-box mt-3" role="alert" aria-label="Promotion blocked"><b>Promotion of {blocked.version} blocked.</b><ul>{blocked.reasons.map(r => <li key={r}>{reasonText(r)}</li>)}</ul>
          {blocked.reasons.length === 1 && blocked.reasons[0] === 'no_improvement_needs_reason'
            ? <button type="button" className="ghost mt-2" {...writeGuard(readOnly, busy || !reason.trim())} onClick={() => void activate(blocked.version)}>Activate with the reason above</button>
            : <button type="button" className="ghost mt-2" {...writeGuard(readOnly, busy || !reason.trim())} onClick={() => void activate(blocked.version, true)}>Force with the reason above</button>}</div>}
        <details className="mt-3 text-xs"><summary className="cursor-pointer text-[#8ea5b8]">Version history ({versions.history.length})</summary><ol className="mt-1" aria-label="Version history">
          {versions.history.map(h => <li key={h.id} className="border-b border-[#223142] py-1"><span className="muted mr-2">{new Date(h.at).toLocaleString()}</span><b>{h.kind}</b> {h.version}
            {Array.isArray(h.data.reasons) ? ` (${(h.data.reasons as string[]).map(reasonText).join('; ')})` : ''}{h.data.reason ? `: ${h.data.reason}` : ''}</li>)}</ol></details>
      </div>}
    </div>

    <div className="panel">
      <div className="panel-title"><div><h2>Benchmarks</h2><small>Fresh investigations on every labeled controlled case, then independent evaluation.</small></div></div>
      {benchmarks.length === 0 ? <p className="empty">No benchmarks yet.</p> : <ul className="px-5 py-3 text-xs" aria-label="Benchmarks">{benchmarks.map(b => <li key={b.id} className="border-b border-[#223142] py-1.5">
        <b>{b.agent_version}</b> · {b.suite ?? 'controlled'}{b.split ? `/${b.split}` : ''} · <span className={b.status === 'completed' ? 'text-[#8fe0bb]' : b.status === 'failed' ? 'text-[#ef9c99]' : 'text-[#f3c682]'}>{b.status}</span> · {b.model_id}
        {b.model_id === 'protocol-stub' && <span className="ml-1 text-[#f3c682]">(protocol stub: mechanics only)</span>}{b.status !== 'running' && <> · saved result</>} · {b.cases.filter(c => c.status === 'done').length}/{b.cases.length} cases · <code>{b.id}</code>{b.error ? ` · ${b.error}` : ''}</li>)}</ul>}
      {comparison && <ComparisonTable comparison={comparison} />}
    </div>

    <div className="panel">
      <div className="panel-title"><div><h2>Improvement proposals</h2><small>Created from evaluation failures (Evaluation Lab). Templated suggestions, reviewed and implemented with Kiro.</small></div></div>
      {proposals.length === 0 ? <p className="empty">No proposals yet. Open an evaluation with failures and choose “Create improvement proposal”.</p>
        : <ul className="px-5 py-3 text-xs" aria-label="Proposals">{proposals.map(p => <li key={p.id} className="flex flex-wrap items-center gap-2 border-b border-[#223142] py-1.5">
          <span className="rounded bg-[#273a48] px-1.5 py-0.5 text-[10px] uppercase">{p.status}</span><button type="button" className="text-left underline decoration-dotted" onClick={() => void openProposal(p.id)}>{p.body.title}</button>
          <span className="muted">{p.failure_codes.join(', ')}</span>{p.applied_version && <span className="muted">→ {p.applied_version}</span>}</li>)}</ul>}
      {selected && <div className="mx-5 mb-4 rounded-xl border border-[#27384b] p-4 text-xs" aria-label="Proposal detail">
        <div className="mb-2 flex items-center justify-between"><b className="font-display text-sm">{selected.body.title}</b><button type="button" className="ghost !px-2 !py-1" onClick={() => setSelected(null)} aria-label="Close proposal">×</button></div>
        <p className="muted mb-2">{selected.body.kind} · generator {selected.generator_version} · from <Link href={hrefFor({ screen: 'evaluation', incidentId: selected.incident_id, runId: selected.source_run_id })}>evaluation of run {selected.source_run_id}</Link> ({selected.source_agent_version})</p>
        <h4 className="mt-2 text-[#8ea5b8]">Observed weakness</h4><ul>{selected.body.observed_weakness.map((w, i) => <li key={i}>{w}</li>)}</ul>
        <h4 className="mt-2 text-[#8ea5b8]">Suspected reason <span className="text-[#f3c682]">({selected.body.suspected_reason.label})</span></h4><ul>{selected.body.suspected_reason.text.map((w, i) => <li key={i}>{w}</li>)}</ul>
        <h4 className="mt-2 text-[#8ea5b8]">Proposed change</h4><ul>{selected.body.proposed_change.map((w, i) => <li key={i}>{w}</li>)}</ul>
        <p className="mt-2">Trace steps: {selected.body.evidence.steps.map(s => '#' + s).join(', ') || 'none'} · Evidence: <ChipList ids={selected.body.evidence.evidence_ids} /></p>
        <p className="mt-1">Target files: {selected.body.target_files.map(f => <code key={f} className="mr-2">{f}</code>)}</p>
        <p className="mt-1">Regression cases: {selected.body.regression_cases.join(', ')}</p>
        <details className="mt-2"><summary className="cursor-pointer text-[#8ea5b8]">Kiro task (Markdown)</summary><pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-[#0f1824] p-2 text-[11px]" aria-label="Kiro task">{task}</pre>
          <button type="button" className="ghost mt-1" onClick={() => void navigator.clipboard?.writeText(task)}>Copy</button></details>
        {selected.status === 'pending' && <WriteOnly fallback={<p className="muted mt-3" role="note">Proposal status: {selected.status}. Marking it applied or rejected is disabled in this read-only demo.</p>}><div className="mt-3 flex flex-wrap items-center gap-2">
          <select aria-label="Applied version" value={applyVersion} onChange={e => setApplyVersion(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
            <option value="">version that implements it…</option>{versions?.items.filter(v => v.valid && v.version !== selected.source_agent_version).map(v => <option key={v.version} value={v.version}>{v.version}</option>)}</select>
          <button type="button" className="ghost" disabled={busy || !applyVersion} onClick={() => void run(async () => { await postJson(`/api/proposals/${selected.id}/status`, { status: 'applied', applied_version: applyVersion }); await openProposal(selected.id) }, 'Proposal marked applied.')}>Mark applied</button>
          <button type="button" className="ghost" disabled={busy || !reason.trim()} title="Uses the reason field above" onClick={() => void run(async () => { await postJson(`/api/proposals/${selected.id}/status`, { status: 'rejected', reason }); await openProposal(selected.id) }, 'Proposal rejected.')}>Reject (reason above)</button>
        </div></WriteOnly>}
        {selected.history && <p className="muted mt-2">History: {selected.history.map(h => h.kind).join(' → ')}</p>}
      </div>}
    </div>
  </section>
}
