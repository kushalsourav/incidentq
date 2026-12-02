'use client'
import { useEffect, useState } from 'react'
import { Banner, Button, Dialog, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, ApiError, type Benchmark } from '@/lib/api'
import { guardReason } from '@/lib/benchmarks'
import { judgeFetch } from '@/lib/judgeCode'

type Pair = { baseline: Benchmark; candidate: Benchmark; label: string }
/** Finds the newest finished benchmarks of the active and the chosen version on the same cases. */
async function findPair(active: string, candidate: string): Promise<Pair | null> {
  const list = (await api<{ items: Benchmark[] }>('/api/benchmarks')).items.filter(b => b.status === 'completed')
  const newest = (v: string, suite: string, split: string) => list.filter(b => b.agent_version === v && (b.suite ?? 'controlled') === suite && (b.split ?? 'dev') === split).sort((a, b) => b.created_at.localeCompare(a.created_at))
  for (const [suite, split, label] of [['controlled', 'dev', 'training cases, development'], ['petshop', 'dev', 'real AWS cases, development']] as const) {
    for (const c of newest(candidate, suite, split)) {
      const key = (b: Benchmark) => b.cases.map(x => x.incident_id).sort().join('|')
      const base = newest(active, suite, split).find(b => key(b) === key(c))
      if (base) return { baseline: base, candidate: c, label }
    }
  }
  return null
}

/** One-click path to make another version active, through the normal promotion gate and a person's confirmation. */
export function MakeActive({ active, candidate, open, onClose, onDone }: { active: string; candidate: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const [pair, setPair] = useState<Pair | null | undefined>(undefined)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string; reasons?: string[] } | null>(null)
  useEffect(() => { if (open) { setPair(undefined); setResult(null); findPair(active, candidate).then(setPair).catch(() => setPair(null)) } }, [open, active, candidate])
  const confirm = async () => {
    if (!pair) return
    setBusy(true); setResult(null)
    try {
      const res = await judgeFetch(`/api/agent-versions/${encodeURIComponent(candidate)}/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseline_benchmark_id: pair.baseline.id, candidate_benchmark_id: pair.candidate.id, reason: reason.trim() || undefined }) })
      const body = await res.json().catch(() => ({}))
      if (res.ok) { setResult({ ok: true, text: `${candidate} is now the version new runs use.` }); onDone() }
      else { const d = body.detail; setResult({ ok: false, text: typeof d === 'string' ? d : d?.message ?? 'The gate refused.', reasons: Array.isArray(d?.reasons) ? d.reasons.map(guardReason) : [] }) }
    } catch (e) { setResult({ ok: false, text: e instanceof ApiError || e instanceof Error ? e.message : String(e) }) } finally { setBusy(false) }
  }
  return <Dialog open={open} onClose={onClose} title={`Make ${candidate} the active version?`} icon={<Icon name="shield_lock" size={24} />}
    actions={<><Button variant="text" onClick={onClose}>Close</Button><Button variant="filled" disabled={busy || !pair} onClick={confirm}>Ask the gate to make {candidate} active</Button></>}>
    <div className="space-y-3">
      {pair === undefined && <p className="m-0">Looking for finished benchmarks of both versions…</p>}
      {pair === null && <Banner icon={<Icon name="info" />}>No finished benchmark of both {active} and {candidate} covers the same cases yet, so the gate cannot compare them. Run the benchmarks first.</Banner>}
      {pair && <p className="m-0">The gate compares {active} (in use) with {candidate} on the {pair.label} cases, and checks the same rules as on the Benchmarks page. Nothing changes unless it allows it.</p>}
      <TextField label="Reason (needed if no case improved)" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} />
      {result && <div className={'rounded-md px-4 py-3 text-body-m ' + (result.ok ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container')} role="status">{result.text}
        {result.reasons?.length ? <ul className="mb-0 mt-1 pl-4">{result.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}</div>}
    </div>
  </Dialog>
}
