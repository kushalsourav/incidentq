'use client'
import { useCallback, useEffect, useState } from 'react'
import { Banner, Button, Chip, Dialog } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, ApiError, type Benchmark } from '@/lib/api'
import { guardReason, latestByVersion } from '@/lib/benchmarks'
import { judgeFetch } from '@/lib/judgeCode'
import { classifyBenchmarkCase, isGood, OUTCOME_WORDS, type OutcomeKind } from '@/lib/outcome'
import { versionWord } from '@/lib/shift'
const SETS = [{ split: 'dev', label: 'Practice' }, { split: 'heldout', label: 'Unseen' }] as const
type Row = { id: string; title: string; set: string; now: OutcomeKind; next: OutcomeKind; worse: boolean }
type Evidence = { rows: Row[]; baseline: Benchmark | null; candidate: Benchmark | null; models: boolean; missing: { version: string; split: string }[] }
const ICON: Record<string, string> = { proven: 'verified', declined: 'verified', wrong: 'cancel', guessing: 'cancel', nocause: 'help', undetermined: 'help', ranout: 'timer', unscored: 'help', pending: 'hourglass_empty' }
const rank = (k: OutcomeKind) => (isGood(k) ? 2 : k === 'wrong' || k === 'guessing' ? 0 : 1)
function Result({ kind }: { kind: OutcomeKind }) {
  return <span className={`inline-flex items-center gap-1 ${isGood(kind) ? 'text-success' : kind === 'wrong' || kind === 'guessing' ? 'text-error' : 'text-on-surface-variant'}`}><Icon name={ICON[kind] ?? 'help'} size={18} fill />{OUTCOME_WORDS[kind]}</span>
}
async function gather(current: string, candidate: string, titles: Map<string, string>): Promise<Evidence> {
  const list = (await api<{ items: Benchmark[] }>('/api/benchmarks')).items.filter(b => b.status === 'completed')
  const full = (b: Benchmark | undefined) => (b ? api<Benchmark>(`/api/benchmarks/${encodeURIComponent(b.id)}`) : Promise.resolve(null))
  const rows: Row[] = []
  const missing: Evidence['missing'] = []
  let baseline: Benchmark | null = null, cand: Benchmark | null = null, models = true
  for (const s of SETS) {
    const by = latestByVersion(list, 'catalog', s.split)
    const [a, b] = await Promise.all([full(by.get(current)), full(by.get(candidate))])
    if (!a) missing.push({ version: current, split: s.split })
    if (!b) missing.push({ version: candidate, split: s.split })
    if (a && b) {
      if (a.model_id !== b.model_id) models = false
      if (s.split === 'dev') { baseline = a; cand = b }
      for (const c of b.cases) {
        const was = classifyBenchmarkCase(a.cases.find(x => x.incident_id === c.incident_id)).kind
        const now = classifyBenchmarkCase(c).kind
        rows.push({ id: c.incident_id, title: titles.get(c.incident_id) ?? 'Incident', set: s.label, now: was, next: now, worse: rank(now) < rank(was) })
      }
    }
  }
  return { rows, baseline, candidate: cand, models, missing }
}
/** Switching the version in use. With results and no worse anywhere it is one click; without results it tests first; where it is worse it says where and needs a person's explicit decision. */
export function SwitchDialog({ current, candidate, titles, open, onClose, onDone }: { current: string; candidate: string; titles: Map<string, string>; open: boolean; onClose: () => void; onDone: () => void }) {
  const [ev, setEv] = useState<Evidence | null | undefined>(undefined)
  const [testing, setTesting] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string; reasons?: string[] } | null>(null)
  const load = useCallback(() => { setEv(undefined); gather(current, candidate, titles).then(setEv).catch(() => setEv(null)) }, [current, candidate, titles])
  useEffect(() => { if (open) { setResult(null); setTesting(null); load() } }, [open, load])
  const worse = ev?.rows.filter(r => r.worse) ?? []
  const complete = !!ev && ev.missing.length === 0 && !!ev.baseline && !!ev.candidate
  /** Runs the missing test sets one after another and waits for each to finish. */
  const testFirst = async () => {
    if (!ev) return
    setBusy(true); setResult(null)
    try {
      for (const m of ev.missing) {
        setTesting(`Testing ${versionWord(m.version)} on the ${m.split === 'dev' ? 'practice' : 'unseen'} incidents\u2026`)
        const start = await judgeFetch('/api/benchmarks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent_version: m.version, suite: 'catalog', split: m.split }) })
        const b = (await start.json().catch(() => ({}))) as Benchmark & { detail?: unknown }
        if (!start.ok) throw new Error(typeof b.detail === 'string' ? b.detail : 'The test could not start.')
        for (let i = 0; i < 200; i++) {
          await new Promise(r => setTimeout(r, 4000))
          const cur = await api<Benchmark>(`/api/benchmarks/${encodeURIComponent(b.id)}`)
          if (cur.status !== 'running') { if (cur.status === 'failed') throw new Error(cur.error ?? 'The test did not finish.'); break }
        }
        window.dispatchEvent(new Event('iiq:model-call'))
      }
      setTesting(null); load()
    } catch (e) { setTesting(null); setResult({ ok: false, text: e instanceof Error ? e.message : String(e) }) } finally { setBusy(false) }
  }
  const switchNow = async (force: boolean) => {
    if (!ev?.baseline || !ev.candidate) return
    setBusy(true); setResult(null)
    try {
      const reason = force ? `Switched anyway by a person: ${versionWord(candidate)} was worse on ${worse.map(w => w.title).join(', ')}.` : `Switched by a person from Your agent after comparing the test results.`
      const res = await judgeFetch(`/api/agent-versions/${encodeURIComponent(candidate)}/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseline_benchmark_id: ev.baseline.id, candidate_benchmark_id: ev.candidate.id, reason, force }) })
      const body = await res.json().catch(() => ({}))
      if (res.ok) { setResult({ ok: true, text: `${versionWord(candidate)} is now the version in use. New runs use it straight away.` }); onDone() }
      else { const d = body.detail; setResult({ ok: false, text: typeof d === 'string' ? d : d?.message ?? 'The switch was refused.', reasons: Array.isArray(d?.reasons) ? d.reasons.map(guardReason) : [] }) }
    } catch (e) { setResult({ ok: false, text: e instanceof ApiError || e instanceof Error ? e.message : String(e) }) } finally { setBusy(false) }
  }
  const done = result?.ok
  const actions = done ? <Button variant="filled" onClick={onClose}>Close</Button>
    : <><Button variant="text" onClick={onClose}>Cancel</Button>
      {ev && !complete && <Button variant="filled" disabled={busy} onClick={() => void testFirst()}>{busy ? 'Testing\u2026' : 'Test it first (uses about 100 requests)'}</Button>}
      {complete && worse.length === 0 && <Button variant="filled" disabled={busy || !ev?.models} onClick={() => void switchNow(false)}>Switch</Button>}
      {complete && worse.length > 0 && <Button variant="outlined" disabled={busy} onClick={() => void switchNow(true)}>Switch anyway (a person&rsquo;s decision)</Button>}</>
  return <Dialog open={open} onClose={onClose} title={`Switch to ${versionWord(candidate)}?`} icon={<Icon name="swap_horiz" size={24} />} actions={actions}>
    <div className="flex flex-col gap-3">
      {ev === undefined && <p className="m-0">Looking for the test results of both versions…</p>}
      {ev === null && <Banner icon={<Icon name="error" />}>The test results could not be loaded.</Banner>}
      {ev && !complete && <p className="m-0 text-body-m">{versionWord(candidate)} {ev.missing.some(m => m.version === candidate) ? 'has no test results yet' : 'has results'}{ev.missing.some(m => m.version === current) ? `, and ${versionWord(current)} was not tested on the same incidents` : ''}. Testing runs both on the practice and unseen incidents so they can be compared.</p>}
      {complete && !ev.models && <Banner icon={<Icon name="info" />}>The two versions were tested with different models, so they cannot be compared fairly. Test it again.</Banner>}
      {ev && ev.rows.length > 0 && <div className="overflow-x-auto"><table className="w-full border-collapse text-body-s">
        <thead><tr className="text-left text-label-m text-on-surface-variant"><th className="py-1 pr-3 font-medium">Incident</th><th className="py-1 pr-3 font-medium">{versionWord(current)} (in use)</th><th className="py-1 font-medium">{versionWord(candidate)}</th></tr></thead>
        <tbody>{ev.rows.map(r => <tr key={r.id + r.set} className="border-t border-outline-variant align-top"><td className="py-1.5 pr-3 text-on-surface">{r.title} <Chip>{r.set}</Chip></td><td className="py-1.5 pr-3"><Result kind={r.now} /></td><td className="py-1.5"><Result kind={r.next} />{r.worse && <span className="ml-2 text-error">worse</span>}</td></tr>)}</tbody></table></div>}
      {complete && worse.length === 0 && ev.models && <p className="m-0 text-body-m text-on-surface">It is no worse than {versionWord(current)} on any test incident.</p>}
      {complete && worse.length > 0 && <Banner icon={<Icon name="warning" />}>{versionWord(candidate)} is worse than {versionWord(current)} on {worse.length} incident{worse.length === 1 ? '' : 's'}: {worse.map(w => w.title).join(', ')}. You can still switch, as your own decision. It is recorded in the history.</Banner>}
      {testing && <p className="m-0 flex items-center gap-2 text-body-m" aria-live="polite"><Icon name="progress_activity" className="animate-spin motion-reduce:animate-none text-primary" />{testing}</p>}
      {result && <div className={'rounded-md px-4 py-3 text-body-m ' + (result.ok ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container')} role="status">{result.text}
        {result.reasons?.length ? <ul className="mb-0 mt-1 pl-4">{result.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}</div>}
    </div>
  </Dialog>
}
