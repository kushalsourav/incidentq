'use client'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, DrawLine, motion, Reveal, StaggerList, useInView, useReducedMotion, WordReveal } from '@/components/motion'
import { PageHeader, SectionHeader } from '@/components/shell'
import { Button, Card, Chip, Dialog, EmptyState, ListItem, SideSheet, Skeleton, TextField, Tooltip, Verdict, cx, toneContainer, verdictMeta } from '@/components/ui'
import { EvolutionTree } from './EvolutionTree'
import { useElementWidth } from '@/components/ui/Chart'
import { Icon } from '@/components/ui/icons'
import type { AgentVersions, Benchmark, Comparison, Proposal } from '@/lib/api'
import { api, postJson } from '@/lib/api'
import { judgeFetch } from '@/lib/judgeCode'
import { guardPreview, guardReason, headline, latestByVersion, meanScore, moves, movesSentence, pctRight, rightCount, SECTIONS, totalCount, tileOutcome, versionOrder, type Section } from '@/lib/benchmarks'
import { cachedGet, clearCaseCache, listTitle } from '@/lib/cases'
import { moveOf, type Move, type Outcome, type OutcomeKind } from '@/lib/outcome'
import { dur, ease, palette, series } from '@/lib/theme'

export type SectionData = { section: Section; versions: string[]; bench: Map<string, Benchmark> }
const MOVE: Record<Exclude<Move, 'same'>, { icon: string; cls: string; word: string }> = {
  fixed: { icon: 'arrow_upward', cls: 'bg-success-container text-on-success-container', word: 'Fixed against the baseline' },
  broken: { icon: 'arrow_downward', cls: 'bg-error-container text-on-error-container', word: 'Broke against the baseline' },
  changed: { icon: 'remove', cls: 'bg-surface-container-highest text-on-surface-variant', word: 'Changed, still unsolved' },
}
/** One heatmap cell: an icon chip in the outcome's colour. When the outcome changed against the baseline, it first shows the old outcome, then flips to the new one and a change badge appears. */
function OutcomeCell({ o, from, delay, tip, href }: { o: Outcome; from?: Outcome; delay: number; tip: string; href: string }) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.5 })
  const [flipped, setFlipped] = useState(!from)
  useEffect(() => { if (!from || !inView) return; const t = window.setTimeout(() => setFlipped(true), reduce ? 0 : (delay + 0.6) * 1000); return () => window.clearTimeout(t) }, [from, inView, delay, reduce])
  const shown = flipped ? o : (from as Outcome)
  const meta = verdictMeta(shown.kind)
  const move = from ? moveOf(from.kind, o.kind) : 'same'
  return <span ref={ref} className="relative flex justify-center">
    <Tooltip content={tip}><Link href={href} aria-label={`${shown.label}: ${tip}`} className="no-underline hover:no-underline">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={shown.kind} className={cx('state-layer inline-flex h-9 w-[72px] items-center justify-center rounded-sm', toneContainer[meta.tone])} initial={reduce ? false : { opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={reduce ? undefined : { opacity: 0, scale: 0.85 }} transition={{ duration: dur.short4, ease: ease.standard, delay: flipped && !from ? delay : 0 }}>
          <Icon name={meta.icon} size={20} fill /></motion.span>
      </AnimatePresence></Link></Tooltip>
    {flipped && from && move !== 'same' && <motion.span initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ duration: dur.medium2, ease: ease.emphasized }} title={MOVE[move].word} role="img" aria-label={MOVE[move].word}
      className={'absolute -top-1.5 left-1/2 ml-[26px] grid size-5 place-items-center rounded-full ring-2 ring-surface ' + MOVE[move].cls}><Icon name={MOVE[move].icon} size={14} /></motion.span>}
  </span>
}
/** Solved share per version, drawn above the version columns. */
function SolvedLine({ d }: { d: SectionData }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(480)
  const inView = useInView(ref, { once: true, amount: 0.3 })
  const reduce = useReducedMotion()
  const n = d.versions.length, H = 68, pad = 26
  const pts = d.versions.map((v, i) => { const pct = pctRight(d.bench.get(v)); return pct == null ? null : { v, pct, x: ((i + 0.5) / n) * width, y: pad + (1 - pct / 100) * (H - pad * 2) } })
  const line = pts.filter((p): p is NonNullable<typeof p> => !!p)
  return <div ref={ref} className="w-full"><svg width={width} height={H} role="img" aria-label={`Share of cases solved per version: ${line.map(p => `${p.v} ${Math.round(p.pct)}%`).join(', ')}`} className="overflow-visible">
    <line x1={0} x2={width} y1={H - pad} y2={H - pad} stroke={palette.hairline} strokeDasharray="3 4" />
    {line.length > 1 && inView && <DrawLine d={line.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ')} stroke={palette.proof} strokeWidth={2} duration={dur.long4} />}
    {line.map((p, i) => <motion.g key={p.v} initial={reduce ? false : { opacity: 0, scale: 0 }} animate={inView || reduce ? { opacity: 1, scale: 1 } : { opacity: 0 }} transition={{ delay: 0.15 + i * 0.12, duration: dur.medium1, ease: ease.emphasized }} style={{ transformOrigin: `${p.x}px ${p.y}px` }}>
      <circle cx={p.x} cy={p.y} r={4} fill={palette.proof} /><text x={p.x} y={p.y - 9} textAnchor="middle" className="fill-on-surface text-label-s">{Math.round(p.pct)}%</text></motion.g>)}
  </svg></div>
}
function Heatmap({ d, titles, focus }: { d: SectionData; titles: Map<string, string>; focus: string | null }) {
  const caseIds = useMemo(() => { const s = new Set<string>(); d.bench.forEach(b => b.cases.forEach(c => s.add(c.incident_id))); return [...s].sort((x, y) => (titles.get(x) ?? x).localeCompare(titles.get(y) ?? y)) }, [d, titles])
  if (!d.versions.length) return <EmptyState icon={<Icon name="science" size={24} />} title="No completed benchmark here yet">Run a benchmark from Your agent to fill this table.</EmptyState>
  const base = d.versions[0], n = d.versions.length
  const cols = `minmax(170px,1.8fr) repeat(${n}, minmax(80px,1fr))`
  return <div className="space-y-3">
    <div className="overflow-x-auto"><div className="grid min-w-[480px] items-center gap-x-0 gap-y-0" style={{ gridTemplateColumns: cols }} role="table" aria-label={`Outcome of each case by investigator version (${d.section.title})`}>
      <div className="text-label-m text-on-surface-variant">Cases solved</div><div style={{ gridColumn: `span ${n}` }}><SolvedLine d={d} /></div>
      <div role="row" className="contents">
        <div className="pb-1 text-label-l text-on-surface-variant">Case</div>
        {d.versions.map((v, i) => <div key={v} className={cx('mx-1 rounded-sm py-1 text-center text-label-l transition-colors duration-300', focus === v ? 'bg-primary-container text-on-primary-container' : 'text-on-surface')}>{v}{i === 0 && n > 1 && <span className="block text-label-s text-on-surface-variant">baseline</span>}</div>)}</div>
      {caseIds.map((id, r) => <div key={id} role="row" className="contents">
        <Link href={`/incidents/${encodeURIComponent(id)}`} className="flex items-center self-stretch truncate border-t border-outline-variant py-2 pr-2 text-body-m text-on-surface no-underline hover:text-primary hover:no-underline">{titles.get(id) ?? 'Case'}</Link>
        {d.versions.map((v, c) => {
          const o = tileOutcome(d.bench.get(v)?.cases.find(x => x.incident_id === id))
          const from = c > 0 ? tileOutcome(d.bench.get(base)?.cases.find(x => x.incident_id === id)) : undefined
          const changed = !!from && from.kind !== o.kind
          return <div key={v} role="cell" className={cx('flex items-center justify-center self-stretch border-t border-outline-variant py-2 transition-colors duration-300', focus === v && 'bg-primary-container/30')}>
            <OutcomeCell o={o} from={changed ? from : undefined} delay={0.05 + (r % 12) * 0.04} href={`/incidents/${encodeURIComponent(id)}`}
              tip={`${v}: ${o.label}${o.score != null ? `, score ${Math.round(o.score)}` : ''}${changed ? `. ${base} had: ${from!.label}` : ''}. Open the case.`} /></div>
        })}</div>)}
    </div></div>
    <div className="flex flex-wrap items-center gap-2"><Chip icon={<span className="grid size-5 place-items-center rounded-xs bg-success-container text-on-success-container"><Icon name="verified" size={14} fill /></span>}>Proven or correctly declined</Chip>
      <Chip icon={<span className="grid size-5 place-items-center rounded-xs bg-error-container text-on-error-container"><Icon name="gpp_bad" size={14} fill /></span>}>Wrong cause or caught guessing</Chip>
      <Chip icon={<span className="grid size-5 place-items-center rounded-xs bg-surface-container-highest text-on-surface-variant"><Icon name="help" size={14} fill /></span>}>No answer or no cause found</Chip>
      <span className="text-label-m text-on-surface-variant">An arrow marks a change against {base}. Hover a square for the outcome.</span></div>
  </div>
}
/** Share of cases with a good outcome, per version, per group. Bars use the series roles; a tick marks the average score of the cases that got one. */
function RightBars({ data }: { data: SectionData[] }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(640)
  const inView = useInView(ref, { once: true, amount: 0.3 })
  const reduce = useReducedMotion()
  const versions = [...new Set(data.flatMap(d => d.versions))].sort(versionOrder)
  const h = 240, padL = 44, padB = 44, padT = 20
  const groups = data.filter(d => d.versions.length)
  if (!groups.length) return null
  const gw = (width - padL - 8) / groups.length
  const bw = Math.min(48, (gw - 40) / Math.max(1, versions.length) - 8)
  const yOf = (pct: number) => padT + (1 - pct / 100) * (h - padT - padB)
  const colour = (i: number) => series[i % series.length]
  return <div ref={ref} className="w-full">
    <svg width={width} height={h} role="img" aria-label="Share of cases solved, per version, for each group of cases">
      {[0, 50, 100].map(v => <g key={v}><line x1={padL} x2={width} y1={yOf(v)} y2={yOf(v)} stroke={palette.hairline} strokeDasharray={v === 0 ? undefined : '3 4'} /><text x={padL - 8} y={yOf(v) + 4} textAnchor="end" className="fill-on-surface-variant text-label-s">{v}%</text></g>)}
      {groups.map((g, gi) => { const gx = padL + gi * gw + gw / 2 - (versions.length * (bw + 8)) / 2
        return <g key={g.section.id}>
          {versions.map((v, vi) => { const b = g.bench.get(v); const pct = pctRight(b); const x = gx + vi * (bw + 8); const bh = pct == null ? 0 : (pct / 100) * (h - padT - padB); const avg = meanScore(b).mean
            const delay = gi * 0.2 + vi * 0.04 * 3
            return <g key={v}>{b && <motion.rect x={x} width={bw} rx={4} fill={colour(vi)} initial={reduce ? false : { y: yOf(0), height: 0 }}
              animate={inView || reduce ? { y: yOf(0) - Math.max(bh, 2), height: Math.max(bh, 2) } : { y: yOf(0), height: 0 }} transition={{ delay, duration: dur.long4, ease: ease.emphasized }}>
              <title>{`${v}: ${Math.round(pct ?? 0)}% right${avg != null ? `, average score ${Math.round(avg)}` : ''}`}</title></motion.rect>}
              {b && <motion.text x={x + bw / 2} textAnchor="middle" className="fill-on-surface text-label-m" initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1, y: yOf(0) - Math.max(bh, 2) - 6 } : { opacity: 0 }} transition={{ delay: delay + 0.4, duration: dur.medium1 }}>{Math.round(pct ?? 0)}%</motion.text>}
              {b && avg != null && <motion.line x1={x - 3} x2={x + bw + 3} y1={yOf(avg)} y2={yOf(avg)} stroke={palette.fg} strokeWidth={2} initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1 } : { opacity: 0 }} transition={{ delay: delay + 0.6 }} />}
              {!b && <text x={x + bw / 2} y={yOf(0) - 6} textAnchor="middle" className="fill-on-surface-variant text-label-s">none</text>}</g> })}
          <text x={padL + gi * gw + gw / 2} y={h - 14} textAnchor="middle" className="fill-on-surface-variant text-label-m">{g.section.title}</text></g> })}
    </svg>
    <div className="mt-2 flex flex-wrap items-center gap-2">{versions.map((v, i) => <Chip key={v} icon={<i className="inline-block size-3 rounded-xs" style={{ background: colour(i) }} />}>{v}</Chip>)}
      <Chip icon={<i className="inline-block h-0.5 w-3 bg-on-surface" />}>average score, cases that got one</Chip></div>
  </div>
}
type Promo = { cand: string; active: string; devCmp: Comparison | null; held: { title: string; cmp: Comparison | null; broken: number }[]; base: Benchmark; candB: Benchmark }

export function BenchmarkBoard({ embedded = false }: { embedded?: boolean } = {}) {
  const { incidents, health } = useApp()
  const readOnly = !!health?.read_only
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; error?: string; versions: AgentVersions | null; data: SectionData[]; proposals: Proposal[]; promo: Promo | null }>({ status: 'loading', versions: null, data: [], proposals: [], promo: null })
  const [tick, setTick] = useState(0)
  const [focus, setFocus] = useState<string | null>(null)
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

  // The page headline is the most honest result available: real unseen data first, then unseen training cases, then practice cases.
  const sentences = useMemo(() => state.data.map(d => d.versions.length > 1 ? (() => {
    const base = d.versions[0], cand = d.versions[d.versions.length - 1], b = d.bench.get(base), c = d.bench.get(cand)
    return { id: d.section.id, head: headline(d.section.title, base, cand, b, c), moves: movesSentence(moves(b, c), cand, base) }
  })() : null), [state.data])
  const trend = useMemo(() => {
    const word = (v: string) => `version ${v.replace(/^v/i, '')}`
    const part = (i: number, label: string) => {
      const d = state.data[i]; if (!d || d.versions.length < 2) return null
      const base = d.versions[0], cand = d.versions[d.versions.length - 1], b = d.bench.get(base), c = d.bench.get(cand)
      if (!b || !c) return null
      return i === 2 ? `On ${label}: ${word(base)} got ${rightCount(b)} of ${totalCount(b)}, ${word(cand)} got ${rightCount(c)} of ${totalCount(c)}.` : `On ${label}: ${rightCount(b)} of ${totalCount(b)} \u2192 ${rightCount(c)} of ${totalCount(c)}.`
    }
    const out = [part(2, 'unseen real AWS cases'), part(1, 'unseen training cases')].filter(Boolean)
    return out.length ? out.join(' ') : null
  }, [state.data])
  const guard = state.promo ? guardPreview(state.promo.cand, state.promo.devCmp, state.promo.held) : null
  const verdict: { kind: OutcomeKind; word: string } = !guard || guard.kind === 'unknown' ? { kind: 'pending', word: 'Undecided' }
    : guard.kind === 'allowed' ? { kind: 'proven', word: 'Allowed' } : guard.kind === 'blocked' ? { kind: 'wrong', word: 'Blocked' }
    : guard.kind === 'not-yet' ? { kind: 'ranout', word: 'Not yet: no unseen results' } : { kind: 'undetermined', word: 'Needs a reason' }

  const activate = async () => {
    if (!state.promo) return
    setBusy(true); setMsg(null)
    try {
      const res = await judgeFetch(`/api/agent-versions/${encodeURIComponent(state.promo.cand)}/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseline_benchmark_id: state.promo.base.id, candidate_benchmark_id: state.promo.candB.id, reason: reason.trim() || undefined }) })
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

  return <div className="space-y-12">
    {embedded ? (state.status === 'ready' && trend ? <p className="m-0 text-title-m text-on-surface">{trend}</p> : null) : <PageHeader id="benchmarks-title" title={state.status === 'ready' && trend ? <WordReveal text={trend} /> : state.status === 'loading' ? <Skeleton className="h-8 w-2/3" /> : 'Getting better, one version at a time.'}
      supporting="Every investigator version runs on the same cases and is judged the same way. A case is fixed only when it ends proven, or correctly declined where no cause can be found. Naming a wrong cause, or saying “not enough evidence” where a cause exists, is not a fix." />}
    {state.status === 'error' && <EmptyState tone="error" icon={<Icon name="error" size={24} />} title="The benchmarks could not be loaded" action={<Button variant="tonal" onClick={() => setTick(t => t + 1)}>Try again</Button>}>{state.error}</EmptyState>}
    {state.status === 'loading' && <div className="space-y-4"><Skeleton className="h-40 w-full" /><Skeleton className="h-64 w-full" /></div>}
    {state.status === 'ready' && <>
      {state.versions && <Reveal><Card as="section" large><SectionHeader id="evolution" title="How the investigator evolved" supporting="Each step is a new version file, written by a developer or drafted by the improver agent, and measured on unseen cases." />
        <EvolutionTree versions={state.versions} sections={state.data.map(d => ({ id: d.section.id, versions: d.versions, bench: d.bench }))} onPick={v => { setFocus(v); document.getElementById('b-' + (state.data.find(d => d.versions.includes(v))?.section.id ?? 'heldout'))?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} /></Card></Reveal>}
      {state.data.map((d, i) => <Reveal key={d.section.id}><Card as="section" large>
        <SectionHeader id={`b-${d.section.id}`} title={d.section.title} supporting={d.section.note} />
        {sentences[i] && <p className="mb-4 mt-0 text-body-m text-on-surface-variant">{sentences[i]!.head} {sentences[i]!.moves}</p>}
        <Heatmap d={d} titles={titles} focus={focus} /></Card></Reveal>)}
      <Reveal><Card as="section" large><SectionHeader title="Cases solved, by version" /><RightBars data={state.data} /></Card></Reveal>
      <Reveal><section aria-labelledby="promo">
        <SectionHeader id="promo" title={state.promo ? `Promote ${state.promo.cand}?` : 'Promotion'} />
        {state.promo && guard ? <Card variant="filled" large className="flex flex-wrap items-center gap-6">
          <Verdict kind={verdict.kind} size="lg">{verdict.word}</Verdict>
          <div className="min-w-[260px] flex-1"><p className="m-0 text-body-l text-on-surface">{guard.text}</p>
            <p className="mb-0 mt-1 text-body-m text-on-surface-variant">Compared with {state.promo.active}, the version in use now. The guard checks again when you promote.</p></div>
          {!readOnly && <Button variant="filled" onClick={() => { setMsg(null); setDialog(true) }}>Decide</Button>}
        </Card> : <EmptyState icon={<Icon name="science" size={24} />} title="Nothing to promote yet">A version needs a finished benchmark on the practice cases, next to the one in use, before it can be considered.</EmptyState>}
      </section></Reveal>
      <Reveal><section aria-labelledby="next">
        <SectionHeader id="next" title="What we’ll try next" />
        {state.proposals.length ? <Card className="overflow-hidden !p-0"><StaggerList gap={0.06}>{state.proposals.map((p, i) => <div key={p.id}>{i > 0 && <hr className="m-0 h-px border-0 bg-outline-variant" />}
          <ListItem lines={1} onClick={() => openProposal(p)} leading={<Icon name="lightbulb" size={24} />} headline={p.body.title}
            trailing={<Chip>{p.status === 'pending' ? 'to try' : p.status.replace('_', ' ')}</Chip>} /></div>)}</StaggerList></Card>
          : <EmptyState icon={<Icon name="lightbulb" size={24} />} title="No improvement ideas yet">When the judge catches a failure, a proposal for the next investigator version shows up here.</EmptyState>}
      </section></Reveal>
    </>}
    <Dialog open={dialog} onClose={() => setDialog(false)} title={state.promo ? `Promote ${state.promo.cand}` : 'Promotion'}
      actions={<><Button variant="text" onClick={rollback} disabled={busy} className="mr-auto">Roll back to the previous version</Button><Button variant="text" onClick={() => setDialog(false)}>Close</Button><Button variant="filled" onClick={activate} disabled={busy || !state.promo}>Promote</Button></>}>
      {guard && <p className="mt-0">{guard.text}</p>}
      <TextField label="Reason (needed when no case improved)" value={reason} onChange={e => setReason(e.target.value)} />
      {msg && <div className={'mt-4 rounded-md px-4 py-3 text-body-m ' + (msg.ok ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container')} role="status">{msg.text}
        {msg.reasons?.length ? <ul className="mb-0 mt-1 pl-4">{msg.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}</div>}
    </Dialog>
    <SideSheet open={!!prop} onClose={() => setProp(null)} title={prop?.p.body.title ?? 'Proposal'} width={620}>
      {prop && <div className="space-y-4 text-body-m text-on-surface-variant">
        {prop.p.body.observed_weakness.length > 0 && <div><div className="mb-1 text-label-l text-on-surface-variant">What went wrong</div>{prop.p.body.observed_weakness.map((t, i) => <p key={i} className="m-0 text-on-surface">{t}</p>)}</div>}
        {prop.p.body.proposed_change.length > 0 && <div><div className="mb-1 text-label-l text-on-surface-variant">What to change</div>{prop.p.body.proposed_change.map((t, i) => <p key={i} className="m-0 text-on-surface">{t}</p>)}</div>}
        <div><div className="mb-1 text-label-l text-on-surface-variant">Task for a developer</div>
          {prop.task == null ? <Skeleton className="h-40 w-full" /> : <pre className="m-0 max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-md bg-surface-container p-3 font-mono text-body-s text-on-surface-variant">{prop.task}</pre>}</div>
        <p className="m-0 text-label-m text-on-surface-variant">A person reviews a proposal before it becomes a version. The improver agent can draft one from it in Live.</p>
      </div>}
    </SideSheet>
  </div>
}
