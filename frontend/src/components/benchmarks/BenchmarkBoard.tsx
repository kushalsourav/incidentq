'use client'
import Link from 'next/link'
import { ArrowDown, ArrowUp, FlaskConical, Lightbulb, Minus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion, Reveal, StaggerList, useInView, useReducedMotion, WordReveal } from '@/components/motion'
import { Badge, Button, Dialog, Drawer, EmptyState, Input, Skeleton, Stamp, Tooltip, type StampKind } from '@/components/ui'
import { useElementWidth } from '@/components/ui/Chart'
import type { AgentVersions, Benchmark, Comparison, Proposal } from '@/lib/api'
import { api, postJson } from '@/lib/api'
import { guardPreview, guardReason, headline, latestByVersion, meanScore, moves, movesSentence, pctRight, SECTIONS, tileOutcome, versionOrder, type Section } from '@/lib/benchmarks'
import { cachedGet, clearCaseCache, listTitle } from '@/lib/cases'
import { moveOf, type Move, type Outcome, type OutcomeKind } from '@/lib/outcome'
import { easeOut, palette } from '@/lib/theme'

const TILE: Record<OutcomeKind, string> = {
  proven: 'border-success/40 bg-success-soft text-success', declined: 'border-success/40 bg-success-soft text-success',
  nocause: 'border-hairline bg-surface-3 text-fg-2', wrong: 'border-danger/40 bg-danger-soft text-danger', guessing: 'border-danger/40 bg-danger-soft text-danger',
  ranout: 'border-hairline bg-surface-1 text-fg-3', unscored: 'border-hairline bg-surface-2 text-fg-2', undetermined: 'border-hairline bg-surface-3 text-fg-2', pending: 'border-hairline bg-surface-1 text-fg-3',
}
const VERSION_COLORS = [palette.neutral, palette.claim, palette.proof, palette.judge, palette.info]
type SectionData = { section: Section; versions: string[]; bench: Map<string, Benchmark> }
const MOVE_ICON: Record<Exclude<Move, 'same'>, { icon: ReactNode; cls: string; word: string }> = {
  fixed: { icon: <ArrowUp size={14} />, cls: 'border-success text-success', word: 'Fixed' },
  broken: { icon: <ArrowDown size={14} />, cls: 'border-danger text-danger', word: 'Broke' },
  changed: { icon: <Minus size={14} />, cls: 'border-fg-3 text-fg-2', word: 'Changed, still unsolved' },
}

/** One cell. A cell whose outcome changed against the baseline first shows the old outcome, then flips to the new one. */
function Tile({ o, from, delay, tip, href }: { o: Outcome; from?: Outcome; delay: number; tip: string; href: string }) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.5 })
  const [flipped, setFlipped] = useState(!from)
  useEffect(() => { if (!from || !inView) return; const t = window.setTimeout(() => setFlipped(true), reduce ? 0 : (delay + 0.9) * 1000); return () => window.clearTimeout(t) }, [from, inView, delay, reduce])
  const shown = flipped ? o : (from as Outcome)
  const move = from ? moveOf(from.kind, o.kind) : 'same'
  return <motion.div ref={ref} initial={reduce ? false : { rotateX: -90, opacity: 0 }} animate={{ rotateX: 0, opacity: 1 }} transition={{ delay, duration: 0.5, ease: easeOut }} style={{ transformPerspective: 600 }}>
    <Tooltip content={tip} className="block w-full">
      <Link href={href} aria-label={`${shown.label}: ${tip}`} className="relative block h-[58px] w-full no-underline hover:no-underline">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={shown.kind} initial={reduce ? false : { rotateX: -80, opacity: 0 }} animate={{ rotateX: 0, opacity: 1 }} exit={reduce ? undefined : { rotateX: 80, opacity: 0 }} transition={{ duration: 0.28 }}
            className={'flex h-full w-full flex-col justify-center rounded-xl border px-3 transition-transform hover:-translate-y-0.5 ' + TILE[shown.kind]}>
            <span className="truncate text-[13px] font-medium">{shown.label}</span>
            {shown.score != null && <span className="text-xs text-fg-3">score {Math.round(shown.score)}</span>}
          </motion.span>
        </AnimatePresence>
        {flipped && from && move !== 'same' && <motion.span initial={reduce ? false : { scale: 0, y: 8 }} animate={{ scale: 1, y: 0 }} transition={{ delay: 0.15, type: 'spring', stiffness: 420, damping: 14 }}
          className={'absolute -right-2 -top-2 grid size-6 place-items-center rounded-full border bg-surface-1 ' + MOVE_ICON[move].cls} aria-label={MOVE_ICON[move].word}>{MOVE_ICON[move].icon}</motion.span>}
      </Link></Tooltip>
  </motion.div>
}

function Grid({ d, titles }: { d: SectionData; titles: Map<string, string> }) {
  const allIds = useMemo(() => { const s = new Set<string>(); d.bench.forEach(b => b.cases.forEach(c => s.add(c.incident_id))); return [...s].sort() }, [d])
  const [all, setAll] = useState(false)
  const caseIds = all || allIds.length <= 12 ? allIds : allIds.slice(0, 8)
  if (!d.versions.length) return <EmptyState icon={<FlaskConical size={22} />} title="No completed benchmark here yet">Run a benchmark from the Lab to fill this grid.</EmptyState>
  const base = d.versions[0]
  return <div className="overflow-x-auto pb-1 pr-3 pt-3">
    <div className="grid min-w-[560px] gap-x-4 gap-y-3" style={{ gridTemplateColumns: `minmax(200px,1.4fr) repeat(${d.versions.length}, minmax(130px,1fr))` }}>
      <div />{d.versions.map((v, i) => <div key={v} className="pb-1 text-center text-[20px] font-medium leading-none">{v}{i === 0 && d.versions.length > 1 && <span className="ml-2 align-middle font-sans text-xs font-normal text-fg-3">baseline</span>}</div>)}
      {caseIds.map((id, r) => <div key={id} className="contents">
        <Link href={`/case/${encodeURIComponent(id)}`} className="self-center truncate pr-2 text-[14px] text-fg no-underline hover:text-proof hover:no-underline">{titles.get(id) ?? 'Case'}</Link>
        {d.versions.map((v, c) => {
          const o = tileOutcome(d.bench.get(v)?.cases.find(x => x.incident_id === id))
          const from = c > 0 ? tileOutcome(d.bench.get(base)?.cases.find(x => x.incident_id === id)) : undefined
          const changed = from && from.kind !== o.kind
          return <Tile key={v} o={o} from={changed ? from : undefined} delay={0.1 + (r * d.versions.length + c) * 0.07} href={`/case/${encodeURIComponent(id)}`}
            tip={`${v}: ${o.label}${o.score != null ? `, score ${Math.round(o.score)}` : ''}${changed ? `. ${base} had: ${from!.label}` : ''}. Open the case.`} />
        })}
      </div>)}
    </div>
    {allIds.length > 12 && <button type="button" onClick={() => setAll(a => !a)} className="mt-4 text-[13px] text-proof hover:underline">{all ? 'Show fewer cases' : `Show all ${allIds.length} cases`}</button>}
  </div>
}

/** Main bars: share of cases with a good outcome. A thin amber tick on each bar marks the average score, which is secondary. */
function RightBars({ data }: { data: SectionData[] }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(640)
  const inView = useInView(ref, { once: true, amount: 0.3 })
  const reduce = useReducedMotion()
  const versions = [...new Set(data.flatMap(d => d.versions))].sort(versionOrder)
  const h = 240, padL = 40, padB = 44, padT = 18
  const groups = data.filter(d => d.versions.length)
  if (!groups.length) return null
  const gw = (width - padL - 10) / groups.length
  const bw = Math.min(46, (gw - 40) / Math.max(1, versions.length))
  const yOf = (pct: number) => padT + (1 - pct / 100) * (h - padT - padB)
  return <div ref={ref} className="w-full">
    <svg width={width} height={h} role="img" aria-label="Share of cases solved, per version, for each group of cases">
      {[0, 50, 100].map(v => <g key={v}><line x1={padL} x2={width} y1={yOf(v)} y2={yOf(v)} stroke={palette.hairline} strokeDasharray="2 5" /><text x={padL - 8} y={yOf(v) + 4} textAnchor="end" fontSize="12" fill={palette.fg3}>{v}%</text></g>)}
      {groups.map((g, gi) => { const gx = padL + gi * gw + gw / 2 - (versions.length * (bw + 8)) / 2
        return <g key={g.section.id}>
          {versions.map((v, vi) => { const b = g.bench.get(v); const pct = pctRight(b); const x = gx + vi * (bw + 8); const bh = pct == null ? 0 : (pct / 100) * (h - padT - padB); const avg = meanScore(b).mean
            return <g key={v}>{b && <motion.rect x={x} width={bw} rx={5} fill={VERSION_COLORS[vi % VERSION_COLORS.length]} initial={reduce ? false : { y: yOf(0), height: 0 }}
              animate={inView || reduce ? { y: yOf(0) - Math.max(bh, 2), height: Math.max(bh, 2) } : { y: yOf(0), height: 0 }} transition={{ delay: gi * 0.3 + vi * 0.15, duration: 0.9, ease: easeOut }}>
              <title>{`${v}: ${Math.round(pct ?? 0)}% right${avg != null ? `, average score ${Math.round(avg)}` : ''}`}</title></motion.rect>}
              {b && <motion.text x={x + bw / 2} textAnchor="middle" fontSize="13" fill={palette.fg} initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1, y: yOf(0) - Math.max(bh, 2) - 6 } : { opacity: 0 }} transition={{ delay: gi * 0.3 + vi * 0.15 + 0.7 }}>{Math.round(pct ?? 0)}%</motion.text>}
              {b && avg != null && <motion.line x1={x - 3} x2={x + bw + 3} y1={yOf(avg)} y2={yOf(avg)} stroke={palette.judge} strokeWidth={2} initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1 } : { opacity: 0 }} transition={{ delay: gi * 0.3 + vi * 0.15 + 1 }} />}
              {!b && <text x={x + bw / 2} y={yOf(0) - 6} textAnchor="middle" fontSize="12" fill={palette.fg3}>none</text>}</g> })}
          <text x={padL + gi * gw + gw / 2} y={h - 14} textAnchor="middle" fontSize="13" fill={palette.fg2}>{g.section.title}</text></g> })}
    </svg>
    <div className="mt-1 flex flex-wrap gap-4 text-xs text-fg-3">{versions.map((v, i) => <span key={v} className="inline-flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm" style={{ background: VERSION_COLORS[i % VERSION_COLORS.length] }} />{v}</span>)}
      <span className="inline-flex items-center gap-1.5"><i className="inline-block h-0.5 w-4 bg-judge" />average score of the cases that got one</span></div>
  </div>
}

type Promo = { cand: string; active: string; devCmp: Comparison | null; held: { title: string; cmp: Comparison | null; broken: number }[]; base: Benchmark; candB: Benchmark }

export function BenchmarkBoard() {
  const { incidents, health } = useApp()
  const readOnly = !!health?.read_only
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; error?: string; versions: AgentVersions | null; data: SectionData[]; proposals: Proposal[]; promo: Promo | null }>({ status: 'loading', versions: null, data: [], proposals: [], promo: null })
  const [tick, setTick] = useState(0)
  const [dialog, setDialog] = useState(false)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string; reasons?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [prop, setProp] = useState<{ p: Proposal; task: string | null } | null>(null)
  const titles = useMemo(() => new Map(incidents.map(i => [i.id, listTitle(i)])), [incidents])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [versions, list, props] = await Promise.all([
        api<AgentVersions>('/api/agent-versions'), api<{ items: Benchmark[] }>('/api/benchmarks').then(r => r.items), api<{ items: Proposal[] }>('/api/proposals').then(r => r.items).catch(() => [] as Proposal[]),
      ])
      const data: SectionData[] = []
      for (const section of SECTIONS) {
        const latest = latestByVersion(list, section.suite, section.split)
        const full = new Map<string, Benchmark>()
        await Promise.all([...latest.entries()].map(async ([v, b]) => { full.set(v, await cachedGet<Benchmark>(`/api/benchmarks/${encodeURIComponent(b.id)}`)) }))
        data.push({ section, versions: [...full.keys()].sort(versionOrder), bench: full })
      }
      // Promotion candidate: the newest version (other than the active one) with a finished development benchmark, against the active version.
      const active = versions.active_version
      const dev = data[0]
      const cand = [...dev.versions].reverse().find(v => v !== active)
      let promo: Promo | null = null
      if (cand && dev.bench.get(active)) {
        const base = dev.bench.get(active) as Benchmark, candB = dev.bench.get(cand) as Benchmark
        const cmp = (a: Benchmark, b: Benchmark) => cachedGet<Comparison>(`/api/benchmarks/compare?baseline=${encodeURIComponent(a.id)}&candidate=${encodeURIComponent(b.id)}`).catch(() => null)
        const devCmp = await cmp(base, candB)
        const held = await Promise.all(data.slice(1).map(async d => {
          const a = d.bench.get(active), b = d.bench.get(cand)
          return { title: d.section.title, cmp: a && b ? await cmp(a, b) : null, broken: a && b ? moves(a, b).broken : 0 }
        }))
        promo = { cand, active, devCmp, held, base, candB }
      }
      if (!cancelled) setState({ status: 'ready', versions, data, proposals: props, promo })
    })().catch(e => { if (!cancelled) setState(s => ({ ...s, status: 'error', error: e instanceof Error ? e.message : String(e) })) })
    return () => { cancelled = true }
  }, [tick])

  // The page headline is the most honest result available: real held-out data first, then held-out training cases, then development cases.
  const sentences = useMemo(() => state.data.map(d => d.versions.length > 1 ? (() => {
    const base = d.versions[0], cand = d.versions[d.versions.length - 1], b = d.bench.get(base), c = d.bench.get(cand)
    return { id: d.section.id, head: headline(d.section.title, base, cand, b, c), moves: movesSentence(moves(b, c), cand, base) }
  })() : null), [state.data])
  const lead = [2, 1, 0].map(i => sentences[i]).find(Boolean) ?? null
  const guard = state.promo ? guardPreview(state.promo.cand, state.promo.devCmp, state.promo.held) : null
  const stamp: { kind: StampKind; word: string } = !guard || guard.kind === 'unknown' ? { kind: 'pending', word: 'Undecided' }
    : guard.kind === 'allowed' ? { kind: 'proven', word: 'Allowed' } : guard.kind === 'blocked' ? { kind: 'wrong', word: 'Blocked' }
    : guard.kind === 'not-yet' ? { kind: 'ranout', word: 'Not yet: no held-out results' } : { kind: 'undetermined', word: 'Needs a reason' }

  const activate = async () => {
    if (!state.promo) return
    setBusy(true); setMsg(null)
    try {
      const res = await fetch(`/api/agent-versions/${encodeURIComponent(state.promo.cand)}/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseline_benchmark_id: state.promo.base.id, candidate_benchmark_id: state.promo.candB.id, reason: reason.trim() || undefined }) })
      const body = await res.json().catch(() => ({}))
      if (res.ok) { setMsg({ ok: true, text: `${state.promo.cand} is now the investigator that new runs use.` }); clearCaseCache(); setTick(t => t + 1) }
      else { const d = body.detail; setMsg({ ok: false, text: typeof d === 'string' ? d : d?.message ?? 'The guard refused this promotion.', reasons: Array.isArray(d?.reasons) ? d.reasons.map(guardReason) : [] }) }
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }) } finally { setBusy(false) }
  }
  const rollback = async () => {
    setBusy(true); setMsg(null)
    try { await postJson('/api/agent-versions/rollback', { reason: reason.trim() || undefined }); setMsg({ ok: true, text: 'Rolled back to the previous investigator.' }); setTick(t => t + 1) }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }) } finally { setBusy(false) }
  }
  const openProposal = async (p: Proposal) => {
    setProp({ p, task: null })
    try { const r = await fetch(`/api/proposals/${encodeURIComponent(p.id)}/kiro-task`); setProp({ p, task: r.ok ? await r.text() : 'The task text is not available.' }) } catch { setProp({ p, task: 'The task text is not available.' }) }
  }

  return <div className="mx-auto w-full max-w-[1200px] space-y-14 px-6 pb-28 pt-10 max-[680px]:px-4">
    <div>
      <span className="font-mono text-xs uppercase tracking-[.2em] text-proof">Benchmarks</span>
      {state.status === 'ready' && lead ? <h1 className="mt-2 max-w-[1000px] font-display text-[clamp(32px,4.4vw,52px)] font-normal leading-[1.1]"><WordReveal text={lead.head} /></h1>
        : <h1 className="mt-2 max-w-[950px] font-display text-[clamp(34px,5vw,56px)] font-normal leading-[1.08]">{state.status === 'loading' ? <Skeleton className="h-14 w-2/3" /> : 'Getting better, one version at a time.'}</h1>}
      <p className="mt-3 max-w-[780px] text-[14px] text-fg-2">Every investigator version runs on the same cases and is judged the same way. A case is fixed only when it ends proven, or correctly declined where no cause can be found. Naming a wrong cause, or saying &ldquo;not enough evidence&rdquo; where a cause exists, is not a fix.</p>
    </div>

    {state.status === 'error' && <EmptyState tone="danger" icon={<FlaskConical size={22} />} title="The benchmarks could not be loaded" action={<Button onClick={() => setTick(t => t + 1)}>Try again</Button>}>{state.error}</EmptyState>}
    {state.status === 'loading' && <div className="space-y-4"><Skeleton className="h-40 w-full" /><Skeleton className="h-64 w-full" /></div>}

    {state.status === 'ready' && <>
      {[...state.data].map((d, i) => <Reveal key={d.section.id}><section aria-labelledby={`b-${d.section.id}`}>
        <div className="mb-1 flex flex-wrap items-baseline gap-3"><h2 id={`b-${d.section.id}`} className="m-0 font-display text-[32px] font-normal">{d.section.title}</h2><span className="text-[13px] text-fg-3">{d.section.note}</span></div>
        {sentences[i] && <p className="mb-4 mt-1 text-[14px] text-fg-2">{sentences[i]!.head} {sentences[i]!.moves}</p>}
        <div className="mt-4"><Grid d={d} titles={titles} /></div></section></Reveal>)}

      <Reveal><section><h2 className="mb-3 font-display text-[32px] font-normal">Cases solved, by version</h2><RightBars data={state.data} /></section></Reveal>

      <Reveal><section aria-labelledby="promo">
        <h2 id="promo" className="mb-3 font-display text-[32px] font-normal">{state.promo ? `Promote ${state.promo.cand}?` : 'Promotion'}</h2>
        {state.promo && guard ? <div className="flex flex-wrap items-center gap-6 rounded-2xl border border-hairline bg-surface-1 p-6 shadow-edge">
          <div className="min-h-[60px] max-w-[360px]"><Stamp kind={stamp.kind} size="lg">{stamp.word}</Stamp></div>
          <div className="min-w-[260px] flex-1"><p className="m-0 text-[16px] text-fg">{guard.text}</p>
            <p className="mb-0 mt-1 text-[13px] text-fg-3">Compared with {state.promo.active}, the version in use now. The guard checks again when you promote.</p></div>
          {!readOnly && <Button variant="primary" onClick={() => { setMsg(null); setDialog(true) }}>Decide</Button>}
        </div> : <EmptyState icon={<FlaskConical size={22} />} title="Nothing to promote yet">A version needs a finished benchmark on the development cases, next to the one in use, before it can be considered.</EmptyState>}
      </section></Reveal>

      <Reveal><section aria-labelledby="next">
        <h2 id="next" className="mb-3 font-display text-[32px] font-normal">What we&apos;ll try next</h2>
        {state.proposals.length ? <StaggerList className="space-y-2" gap={0.08}>{state.proposals.map(p => <button key={p.id} type="button" onClick={() => openProposal(p)}
          className="flex w-full items-center gap-3 rounded-xl border border-hairline bg-surface-1 px-4 py-3 text-left transition-colors hover:border-proof/50"><Lightbulb size={16} className="shrink-0 text-judge" />
          <span className="min-w-0 flex-1 text-[14px] text-fg">{p.body.title}</span><Badge tone={p.status === 'applied' ? 'success' : p.status === 'pending' ? 'judge' : 'neutral'}>{p.status === 'pending' ? 'to try' : p.status.replace('_', ' ')}</Badge></button>)}</StaggerList>
          : <EmptyState icon={<Lightbulb size={22} />} title="No improvement ideas yet">When the judge catches a failure, a proposal for the next investigator version shows up here.</EmptyState>}
      </section></Reveal>
    </>}

    <Dialog open={dialog} onClose={() => setDialog(false)} title={state.promo ? `Promote ${state.promo.cand}` : 'Promotion'}>
      {guard && <p className="mt-0 text-[14px] text-fg-2">{guard.text}</p>}
      <label className="mb-1 block text-xs text-fg-3" htmlFor="why">Reason (needed when no case improved)</label>
      <Input id="why" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why this version should take over" />
      {msg && <div className={'mt-3 rounded-lg border px-3 py-2 text-[13px] ' + (msg.ok ? 'border-success/40 bg-success-soft text-success' : 'border-danger/40 bg-danger-soft text-danger')} role="status">{msg.text}
        {msg.reasons?.length ? <ul className="mb-0 mt-1 pl-4">{msg.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}</div>}
      <div className="mt-5 flex flex-wrap justify-between gap-2"><Button onClick={rollback} disabled={busy}>Roll back to the previous version</Button><div className="flex gap-2"><Button onClick={() => setDialog(false)}>Close</Button><Button variant="primary" onClick={activate} disabled={busy || !state.promo}>Promote</Button></div></div>
    </Dialog>

    <Drawer open={!!prop} onClose={() => setProp(null)} title={prop?.p.body.title ?? 'Proposal'} width={620}>
      {prop && <div className="space-y-4 text-[14px] text-fg-2">
        {prop.p.body.observed_weakness.length > 0 && <div><div className="mb-1 text-xs uppercase tracking-[.16em] text-fg-3">What went wrong</div>{prop.p.body.observed_weakness.map((t, i) => <p key={i} className="m-0 text-fg">{t}</p>)}</div>}
        {prop.p.body.proposed_change.length > 0 && <div><div className="mb-1 text-xs uppercase tracking-[.16em] text-fg-3">What to change</div>{prop.p.body.proposed_change.map((t, i) => <p key={i} className="m-0 text-fg">{t}</p>)}</div>}
        <div><div className="mb-1 text-xs uppercase tracking-[.16em] text-fg-3">Task for Kiro</div>
          {prop.task == null ? <Skeleton className="h-40 w-full" /> : <pre className="m-0 max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-xl border border-hairline bg-surface-2 p-3 font-mono text-xs text-fg-2">{prop.task}</pre>}</div>
        <p className="m-0 text-xs text-fg-3">Proposals are reviewed by a person before any new investigator version exists.</p>
      </div>}
    </Drawer>
  </div>
}
