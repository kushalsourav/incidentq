'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { startImprove } from '@/lib/live'
import { PageHeader, SectionHeader } from '@/components/shell'
import { Banner, Button, Card, Chip, DataTable, Dialog, EmptyState, IdChip, ListItem, Select, SideSheet, Skeleton, TextField, type Column } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { Reveal } from '@/components/motion'
import { ApiError, api, postJson, type AgentVersion, type AgentVersions, type Benchmark, type Comparison, type ComparisonRow, type Proposal } from '@/lib/api'
import { listTitle } from '@/lib/cases'
import { judgeFetch } from '@/lib/judgeCode'
import { plainModelReason } from '@/lib/fmt'
import { hrefFor } from '@/lib/nav'
import { useApp } from '../AppProvider'
import { ChipList } from '../EvidenceChip'
import { isReadOnly, WriteOnly, writeGuard } from '../readOnly'
const OUTCOME_WORD: Record<string, string> = { improved: 'Improved', regressed: 'Regressed', unchanged: 'Unchanged', incomparable: 'Could not compare' }
const SUITE_WORD = (b: { suite?: string; split?: string | null }) => `${b.suite === 'petshop' ? 'Real AWS data (public PetShop dataset)' : 'Training cases'}${b.split ? `, ${b.split === 'heldout' ? 'held-out' : b.split}` : ''}`
const STATUS_WORD: Record<string, string> = { running: 'Running', completed: 'Finished', failed: 'Failed' }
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
  const res = await judgeFetch(`/api/agent-versions/${encodeURIComponent(version)}/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (res.ok) return { ok: true, forced: data.forced === true, withoutImprovement: data.without_improvement === true }  // report what the server recorded, not what was requested
  const detail = data.detail
  return { ok: false, message: typeof detail === 'string' ? detail : detail?.message ?? `Request failed (${res.status})`, reasons: Array.isArray(detail?.reasons) ? detail.reasons : [] }
}

export function ComparisonTable({ comparison, titles }: { comparison: Comparison; titles?: Map<string, string> }) {
  const score = (c: ComparisonRow['baseline']) => c?.evaluation_id ? (c.score != null ? `Score ${c.score.toFixed(0)}` : 'Not scored') : (c?.status ?? 'Missing')
  const cols: Column<ComparisonRow>[] = [
    { key: 'case', header: 'Case', render: r => titles?.get(r.incident_id) ?? 'Case' },
    { key: 'base', header: comparison.baseline.agent_version ?? 'Baseline', render: r => <span className="text-body-s">{score(r.baseline)}{r.baseline?.run_id && <> · <Link href={hrefFor({ screen: 'evaluation', incidentId: r.incident_id, runId: r.baseline.run_id })}>evaluation</Link></>}</span> },
    { key: 'cand', header: comparison.candidate.agent_version ?? 'Candidate', render: r => <span className="text-body-s">{score(r.candidate)}{r.candidate?.failures && r.candidate.failures.length > 0 && <span className="block text-error">{r.candidate.failures.join(', ')}</span>}
      {r.candidate?.run_id && <> · <Link href={hrefFor({ screen: 'evaluation', incidentId: r.incident_id, runId: r.candidate.run_id })}>evaluation</Link></>}</span> },
    { key: 'out', header: 'Result', render: r => <span title={r.reasons.join('; ')} className="inline-flex"><Chip>{OUTCOME_WORD[r.outcome]}</Chip></span> },
  ]
  return <div className="space-y-3" aria-label="Benchmark comparison">
    <p className="m-0 text-body-m text-on-surface-variant">{comparison.baseline.agent_version} → {comparison.candidate.agent_version}: {(['improved', 'regressed', 'unchanged', 'incomparable'] as const).filter(k => comparison.summary[k] > 0).map(k => `${comparison.summary[k]} ${OUTCOME_WORD[k].toLowerCase()}`).join(', ') || 'nothing to compare'}.</p>
    {comparison.warnings.map((w, i) => <Banner key={i} icon={<Icon name="info" />}>{w}</Banner>)}
    <DataTable ariaLabel="Case-by-case comparison" columns={cols} rows={comparison.cases} getKey={r => r.incident_id} pageSize={10} />
  </div>
}
export type ImprovementFocus = 'versions' | 'benchmarks' | 'compare' | 'proposals'
/** `focus` shows one section only (used inside the Lab's side sheet). */
export function ImprovementScreen({ focus }: { focus?: ImprovementFocus } = {}) {
  const { health, incidents } = useApp()
  const router = useRouter()
  const titles = useMemo(() => new Map(incidents.map(i => [i.id, listTitle(i)])), [incidents])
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
  const [inspectV, setInspectV] = useState<string | null>(null)
  const [inspectB, setInspectB] = useState<Benchmark | null>(null)
  const [rollOpen, setRollOpen] = useState(false)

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
  const benchOpt = (b: Benchmark) => `${b.agent_version}, ${SUITE_WORD(b)}, ${new Date(b.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
  const versionCols: Column<AgentVersion>[] = [
    { key: 'v', header: 'Version', render: v => <span className="inline-flex items-center gap-2 font-medium">{v.version}{versions && v.version === versions.active_version && <Chip selected>In use</Chip>}</span> },
    { key: 's', header: 'State', render: v => v.valid ? 'Ready' : <span className="text-error">Broken: {v.error}</span> },
    { key: 'a', header: <span className="block text-right">Actions</span>, render: v => <span className="flex flex-wrap justify-end gap-2">
      <Button variant="text" onClick={() => setInspectV(v.version)}>Inspect</Button>
      <Button variant="tonal" title={!available ? plainModelReason(health?.ai_investigator_reason) : benchmarkRunning ? 'A benchmark is running' : ''} {...writeGuard(readOnly, busy || !v.valid || !available || benchmarkRunning)} onClick={() => void startBenchmark(v.version)}>Run benchmark</Button>
      {versions && v.version !== versions.active_version && <Button variant="outlined" {...writeGuard(readOnly, busy || !v.valid)} onClick={() => void activate(v.version)}>Activate…</Button>}</span> },
  ]
  const benchCols: Column<Benchmark>[] = [
    { key: 'v', header: 'Version', render: b => <span className="font-medium">{b.agent_version}</span> },
    { key: 'su', header: 'Cases', render: b => SUITE_WORD(b) },
    { key: 'st', header: 'State', render: b => <Chip selected={b.status === 'completed'}>{STATUS_WORD[b.status]}</Chip> },
    { key: 'm', header: 'Model', render: b => <span>{b.model_id}{b.model_id === 'protocol-stub' && <span className="ml-1 text-warning">(protocol stub: mechanics only)</span>}</span> },
    { key: 'n', numeric: true, header: 'Cases done', render: b => `${b.cases.filter(c => c.status === 'done').length} of ${b.cases.length}` },
  ]
  const hist = versions?.history ?? []
  return <div className="space-y-8">
 {!focus && <PageHeader title="Improvement Lab" supporting="Measure each investigator version on the same cases, compare two benchmarks, and decide which version new runs use." />}
    {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
    {notice && <Banner icon={<Icon name="check_circle" />}><span role="status">{notice}</span></Banner>}
    {(!focus || focus === 'versions') && <Reveal><section aria-labelledby="iv"><SectionHeader id="iv" title="Investigator versions" supporting="New versions are files, written by a developer or by the improver agent, then measured here." />
      {!versions ? <Skeleton className="h-48 w-full" /> : <div className="space-y-4">
        <DataTable ariaLabel="Investigator versions" columns={versionCols} rows={versions.items} getKey={v => v.version} pageSize={8} />
        <Card className="flex flex-wrap items-center gap-4">
          <Select label="Cases" aria-label="Benchmark suite" value={suite} onChange={e => setSuite(e.target.value)} className="w-72"><option value="controlled">Training cases</option><option value="petshop">Real AWS data (public PetShop dataset)</option></Select>
          <Select label="Split" aria-label="Benchmark split" value={split} onChange={e => setSplit(e.target.value)} className="w-40"><option value="">All</option><option value="dev">Development</option><option value="heldout">Held-out</option></Select>
          <span className="min-w-60 flex-1 text-label-m text-on-surface-variant">Check a change made on development cases against held-out cases before promoting it.</span>
        </Card>
        {!available && <Banner icon={<Icon name="cloud_off" />}><span role="status">Benchmarks need a model: {health ? plainModelReason(health.ai_investigator_reason) : 'the API is unavailable'}</span></Banner>}
        {benchmarkRunning && <Banner icon={<Icon name="hourglass_top" />}>A benchmark is running. Benchmarks run one at a time so their cases do not collide.</Banner>}
        {hist.length > 0 && <details className="text-body-m"><summary className="cursor-pointer text-on-surface-variant">Version history</summary><ol className="m-0 mt-2 list-none space-y-1 p-0" aria-label="Version history">
          {hist.map(h => <li key={h.id} className="rounded-sm bg-surface-container-low px-3 py-2"><span className="mr-2 text-on-surface-variant">{new Date(h.at).toLocaleString()}</span><b className="font-medium">{h.kind.replace(/_/g, ' ')}</b> {h.version}
            {Array.isArray(h.data.reasons) ? ` (${(h.data.reasons as string[]).map(reasonText).join('; ')})` : ''}{h.data.reason ? `: ${h.data.reason}` : ''}</li>)}</ol></details>}
      </div>}</section></Reveal>}
    {(!focus || focus === 'benchmarks') && <Reveal><section aria-labelledby="ib"><SectionHeader id="ib" title="Benchmarks" supporting="Fresh investigations on every labelled case, then independent evaluation. Click a row for details." />
      <DataTable ariaLabel="Benchmarks" columns={benchCols} rows={benchmarks} getKey={b => b.id} pageSize={8} onRowClick={b => setInspectB(b)} empty="No benchmarks yet." /></section></Reveal>}
    {(!focus || focus === 'compare') && <Reveal><section aria-labelledby="ic"><SectionHeader id="ic" title="Compare and promote" supporting="Pick two finished benchmarks. The guard checks them again when you promote." />
      <Card large className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <Select label="Baseline" aria-label="Baseline benchmark" value={baseline} onChange={e => setBaseline(e.target.value)} className="w-80"><option value="">Choose a baseline</option>{completed.map(b => <option key={b.id} value={b.id}>{benchOpt(b)}</option>)}</Select>
          <Icon name="arrow_forward" className="text-on-surface-variant" />
          <Select label="Candidate" aria-label="Candidate benchmark" value={candidate} onChange={e => setCandidate(e.target.value)} className="w-80"><option value="">Choose a candidate</option>{completed.map(b => <option key={b.id} value={b.id}>{benchOpt(b)}</option>)}</Select>
        </div>
        <TextField label="Reason (needed if nothing improved, or to force)" aria-label="Promotion reason" {...writeGuard(readOnly)} value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} />
        {blocked && <Banner icon={<Icon name="block" />}><div role="alert" aria-label="Promotion blocked"><b className="font-medium">Promotion of {blocked.version} was blocked.</b><ul className="m-0 mt-1 pl-5">{blocked.reasons.map(r => <li key={r}>{reasonText(r)}</li>)}</ul></div></Banner>}
        <div className="flex flex-wrap justify-end gap-2">
          {blocked && (blocked.reasons.length === 1 && blocked.reasons[0] === 'no_improvement_needs_reason'
            ? <Button variant="tonal" {...writeGuard(readOnly, busy || !reason.trim())} onClick={() => void activate(blocked.version)}>Activate with this reason</Button>
            : <Button variant="tonal" {...writeGuard(readOnly, busy || !reason.trim())} onClick={() => void activate(blocked.version, true)}>Force with this reason</Button>)}
          <Button variant="outlined" {...writeGuard(readOnly, busy)} onClick={() => setRollOpen(true)}>Roll back</Button>
        </div>
        {comparison && <ComparisonTable comparison={comparison} titles={titles} />}
      </Card></section></Reveal>}
    {(!focus || focus === 'proposals') && <Reveal><section aria-labelledby="ip"><SectionHeader id="ip" title="Improvement proposals" supporting="Created from evaluation failures. A developer can implement one by hand, or the improver agent can draft a version from it." />
      {proposals.length === 0 ? <EmptyState icon={<Icon name="lightbulb" size={24} />} title="No proposals yet">Open an evaluation with failures and choose “Create improvement proposal”.</EmptyState>
        : <Card className="overflow-hidden !p-0"><ul aria-label="Proposals" className="m-0 list-none p-0">{proposals.map((p, i) => <li key={p.id}>{i > 0 && <hr className="m-0 h-px border-0 bg-outline-variant" />}
          <ListItem lines={2} onClick={() => void openProposal(p.id)} leading={<Icon name="lightbulb" size={24} />} headline={p.body.title} supporting={[p.failure_codes.join(', '), p.applied_version ? `Applied in ${p.applied_version}` : ''].filter(Boolean).join(' · ')}
            trailing={<Chip>{p.status === 'pending' ? 'To try' : p.status.replace('_', ' ')}</Chip>} /></li>)}</ul></Card>}</section></Reveal>}

    <Dialog open={rollOpen} onClose={() => setRollOpen(false)} title="Roll back to the previous version?" icon={<Icon name="history" size={24} />}
      actions={<><Button variant="text" onClick={() => setRollOpen(false)}>Cancel</Button><Button variant="filled" disabled={busy} onClick={() => { setRollOpen(false); void run(() => postJson('/api/agent-versions/rollback', { reason: reason || undefined }), 'Rolled back to the previous version.') }}>Roll back</Button></>}>
      New runs will use the version that was in use before the current one. The reason above, if any, is recorded.</Dialog>

    <Dialog open={!!inspectV} onClose={() => setInspectV(null)} title={`Inspect ${inspectV ?? ''}`} actions={<Button variant="text" onClick={() => setInspectV(null)}>Close</Button>}>
      {(() => { const v = versions?.items.find(x => x.version === inspectV); return v ? <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3">
        <dt>Setup fingerprint</dt><dd className="m-0"><IdChip label="Copy" id={v.config_hash ?? ''} /></dd>
        <dt>Prompt fingerprint</dt><dd className="m-0"><IdChip label="Copy" id={v.prompt_hash ?? ''} /></dd></dl> : null })()}</Dialog>

    <Dialog open={!!inspectB} onClose={() => setInspectB(null)} title={inspectB ? `${inspectB.agent_version} benchmark` : 'Benchmark'} actions={<Button variant="text" onClick={() => setInspectB(null)}>Close</Button>}>
      {inspectB && <div className="space-y-3"><p className="m-0">{SUITE_WORD(inspectB)}. {STATUS_WORD[inspectB.status]}, {new Date(inspectB.created_at).toLocaleString()}. Model: {inspectB.model_id}. Saved result.</p>
        {inspectB.error && <p className="m-0 text-error">{inspectB.error}</p>}
        <div className="flex flex-wrap gap-2"><IdChip label="Copy benchmark id" id={inspectB.id} /><IdChip label="Copy setup fingerprint" id={inspectB.agent_config_hash} /></div></div>}</Dialog>

    <SideSheet open={!!selected} onClose={() => setSelected(null)} title={selected?.body.title ?? 'Proposal'} width={620}>
      {selected && <div className="space-y-4 text-body-m text-on-surface-variant" aria-label="Proposal detail">
        <p className="m-0">{selected.body.kind} · from the <Link href={hrefFor({ screen: 'evaluation', incidentId: selected.incident_id, runId: selected.source_run_id })}>evaluation of a {selected.source_agent_version} run</Link></p>
        <div><div className="mb-1 text-label-l">What went wrong</div><ul className="m-0 pl-5 text-on-surface">{selected.body.observed_weakness.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
        <div><div className="mb-1 text-label-l">Suspected reason ({selected.body.suspected_reason.label})</div><ul className="m-0 pl-5 text-on-surface">{selected.body.suspected_reason.text.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
        <div><div className="mb-1 text-label-l">What to change</div><ul className="m-0 pl-5 text-on-surface">{selected.body.proposed_change.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
        <p className="m-0">Evidence: <ChipList ids={selected.body.evidence.evidence_ids} /></p>
        <details><summary className="cursor-pointer">Inspect</summary><div className="mt-2 space-y-2">
          <p className="m-0">Trace steps: {selected.body.evidence.steps.map(s => '#' + s).join(', ') || 'none'}</p>
          <p className="m-0">Target files: {selected.body.target_files.map(f => <code key={f} className="mr-2 font-mono">{f}</code>)}</p>
          <p className="m-0">Regression cases: {selected.body.regression_cases.join(', ')}</p>
          <p className="m-0">Generator {selected.generator_version}</p></div></details>
        <details><summary className="cursor-pointer">Task for a developer</summary><pre className="mb-2 mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-surface-container p-3 font-mono text-body-s" aria-label="Developer task">{task}</pre>
          <Button variant="text" icon={<Icon name="content_copy" size={18} />} onClick={() => void navigator.clipboard?.writeText(task)}>Copy</Button></details>
        <WriteOnly><div className="flex flex-wrap items-center gap-3"><Button variant="filled" icon={<Icon name="build_circle" size={18} />} disabled={busy} onClick={() => void startImprove(selected.id).then(r => router.push(`/live?run=${encodeURIComponent(r.id)}`)).catch(e => setError(msg(e)))}>Improve with agent</Button>
          <span className="text-label-m text-on-surface-variant">The improver agent drafts a version. You approve or reject it in Live.</span></div></WriteOnly>
        {selected.status === 'pending' && <WriteOnly fallback={<p className="m-0 text-label-m" role="note">Marking a proposal applied or rejected is disabled in this read-only demo.</p>}><div className="flex flex-wrap items-center gap-3">
          <Select label="Version that implements it" aria-label="Applied version" value={applyVersion} onChange={e => setApplyVersion(e.target.value)} className="w-64"><option value="">Version that implements it</option>{versions?.items.filter(v => v.valid && v.version !== selected.source_agent_version).map(v => <option key={v.version} value={v.version}>{v.version}</option>)}</Select>
          <Button variant="tonal" disabled={busy || !applyVersion} onClick={() => void run(async () => { await postJson(`/api/proposals/${selected.id}/status`, { status: 'applied', applied_version: applyVersion }); await openProposal(selected.id) }, 'Proposal marked applied.')}>Mark applied</Button>
          <Button variant="outlined" disabled={busy || !reason.trim()} title="Uses the reason field in the compare section" onClick={() => void run(async () => { await postJson(`/api/proposals/${selected.id}/status`, { status: 'rejected', reason }); await openProposal(selected.id) }, 'Proposal rejected.')}>Reject</Button></div></WriteOnly>}
        {selected.history && <p className="m-0 text-label-m">History: {selected.history.map(h => h.kind).join(' → ')}</p>}
      </div>}
    </SideSheet>
  </div>
}
