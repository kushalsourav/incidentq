'use client'
import { useEffect, useMemo, useState } from 'react'
import { motion, useInView, useReducedMotion } from '@/components/motion'
import { Chip, EmptyState, Skeleton, SideSheet, cx, type Tone } from '@/components/ui'
import { useElementWidth } from '@/components/ui/Chart'
import { Sparkline } from '@/components/ui/Sparkline'
import { Icon } from '@/components/ui/icons'
import type { Evaluation, Evidence, Incident, Run, Step, TimeSeries } from '@/lib/api'
import { cachedGet, prettyComponent } from '@/lib/cases'
import { fmtClock } from '@/lib/fmt'
import type { OutcomeKind } from '@/lib/outcome'
import { buildProof, componentTotals, connected, type Proof, type ProofLink, type ProofNode } from '@/lib/proof'
import { buildReplay } from '@/lib/replay'
import { dur, ease, palette, withAlpha } from '@/lib/theme'

const UNIT = 9, GAP = 12, MIN_W = 700
const COL_W = [150, 156, 232, 176]
const NODE_FILL: Record<string, string> = {
  raw: palette.surface3, read: palette.proofContainer, unread: palette.dangerContainer, root: palette.claimContainer, claim: palette.claimContainer, hanging: palette.dangerContainer, ruledout: palette.surface2,
}
const VERDICT_FILL: Record<string, string> = { success: palette.successContainer, error: palette.dangerContainer, warning: palette.judgeContainer, neutral: palette.surface4 }
const LINK_COLOUR = (l: ProofLink, from?: ProofNode) => l.muted ? palette.outline : from?.col === 0 ? palette.proof : from?.col === 1 ? palette.claim : palette.secondary
const toneOf = (kind: OutcomeKind, tone?: Tone) => tone ?? (kind === 'proven' || kind === 'declined' ? 'success' : kind === 'wrong' || kind === 'guessing' ? 'error' : 'neutral')

type Data = { status: 'loading' | 'ready' | 'error'; rows: Map<string, Evidence>; totals: Map<string, number>; readIds: string[]; error?: string }
function useProofData(incident: Incident, run: Run, steps: Step[]): Data {
  const [d, setD] = useState<Data>({ status: 'loading', rows: new Map(), totals: new Map(), readIds: [] })
  useEffect(() => {
    let cancelled = false
    setD(s => ({ ...s, status: 'loading' }))
    ;(async () => {
      const replay = buildReplay(run, steps)
      const readIds = [...new Set(replay.steps.flatMap(s => s.readIds))]
      const a = run.answer
      const cited = a ? [...a.root_cause_evidence_ids, ...a.claims.flatMap(c => c.evidence_ids), ...a.hypotheses.flatMap(h => h.evidence_ids)] : []
      const ids = [...new Set([...readIds, ...cited])].slice(0, 200)
      const rows = new Map<string, Evidence>(replay.stageRows.map(r => [r.id, r]))
      const need = ids.filter(id => !rows.has(id))
      for (let i = 0; i < need.length; i += 24) {
        const got = await Promise.all(need.slice(i, i + 24).map(id => cachedGet<Evidence>(`/api/evidence/${encodeURIComponent(id)}`).catch(() => null)))
        got.forEach(r => { if (r) rows.set(r.id, r) })
      }
      const ts = await cachedGet<TimeSeries>(`/api/incidents/${encodeURIComponent(incident.id)}/timeseries`).catch(() => null)
      if (!cancelled) setD({ status: 'ready', rows, totals: componentTotals(ts), readIds })
    })().catch(e => { if (!cancelled) setD(s => ({ ...s, status: 'error', error: e instanceof Error ? e.message : String(e) })) })
    return () => { cancelled = true }
  }, [incident.id, run, steps])
  return d
}

type Placed = ProofNode & { x: number; y: number; w: number; h: number }
function layout(proof: Proof, width: number) {
  const gap = (width - COL_W.reduce((a, b) => a + b, 0)) / 3
  const colX = COL_W.map((_, i) => COL_W.slice(0, i).reduce((a, b) => a + b, 0) + gap * i)
  const outSum = new Map<string, number>(), inSum = new Map<string, number>()
  proof.links.forEach(l => { outSum.set(l.from, (outSum.get(l.from) ?? 0) + l.n); inSum.set(l.to, (inSum.get(l.to) ?? 0) + l.n) })
  const heightOf = (n: ProofNode) => n.col === 0 ? Math.max(40, n.ids.length * UNIT) : n.col === 1 ? Math.max(40, Math.max(n.ids.length, outSum.get(n.id) ?? 0) * UNIT)
    : n.col === 2 ? Math.max(n.kind === 'hanging' || n.kind === 'ruledout' ? 76 : 60, (inSum.get(n.id) ?? 0) * UNIT) : Math.max(72, (inSum.get(n.id) ?? 0) * UNIT)
  const cols = [0, 1, 2, 3].map(c => proof.nodes.filter(n => n.col === c))
  const colH = cols.map(ns => ns.reduce((a, n) => a + heightOf(n), 0) + Math.max(0, ns.length - 1) * GAP)
  const H = Math.max(...colH, 120)
  const placed = new Map<string, Placed>()
  cols.forEach((ns, c) => { let y = (H - colH[c]) / 2; ns.forEach(n => { const h = heightOf(n); placed.set(n.id, { ...n, x: colX[c], y, w: COL_W[c], h }); y += h + GAP }) })
  // link ends: stack from the top of each node, ordered by the other end's position
  const outCur = new Map<string, number>(), inCur = new Map<string, number>()
  const sorted = [...proof.links].sort((a, b) => (placed.get(a.to)?.y ?? 0) - (placed.get(b.to)?.y ?? 0))
  const paths = sorted.map(l => {
    const s = placed.get(l.from), t = placed.get(l.to)
    if (!s || !t) return null
    const w = Math.max(3, l.n * UNIT)
    const sy = s.y + (outCur.get(l.from) ?? 0), ty = t.y + (inCur.get(l.to) ?? 0)
    outCur.set(l.from, (outCur.get(l.from) ?? 0) + w); inCur.set(l.to, (inCur.get(l.to) ?? 0) + w)
    const x0 = s.x + s.w, x1 = t.x, mx = (x0 + x1) / 2
    return { link: l, w, d: `M${x0},${sy + w / 2} C${mx},${sy + w / 2} ${mx},${ty + w / 2} ${x1},${ty + w / 2}`, from: s }
  }).filter((p): p is NonNullable<typeof p> => !!p)
  return { placed: [...placed.values()], paths, H, colX }
}

export function ProofChain({ incident, run, steps, evaluation, verdictText, verdictKind, verdictTone }: {
  incident: Incident; run: Run; steps: Step[]; evaluation: Evaluation | null; verdictText: string; verdictKind: OutcomeKind; verdictTone?: Tone
}) {
  const data = useProofData(incident, run, steps)
  const reduce = useReducedMotion()
  const { ref, width: rawW } = useElementWidth<HTMLDivElement>(900)
  const inView = useInView(ref, { once: true, amount: 0.2 })
  const [hover, setHover] = useState<string | null>(null)
  const [pick, setPick] = useState<ProofNode | null>(null)
  const a = run.answer
  const proof = useMemo(() => {
    if (!a || data.status !== 'ready') return null
    const rawUnsupported = evaluation?.metrics.find(m => m.id === 'unsupported_claim_rate')?.details?.unsupported
    const unsupported = new Set(Array.isArray(rawUnsupported) ? (rawUnsupported as string[]) : [])
    const rows = new Map([...data.rows].map(([id, r]) => [id, { service: r.service }]))
    return buildProof({ answer: a, readIds: data.readIds, rows, totals: data.totals, unsupported, pretty: s => prettyComponent(s.replace(/_AWS::.*$/, '')), verdictText })
  }, [a, data, evaluation, verdictText])
  const width = Math.max(MIN_W, rawW)
  const lay = useMemo(() => (proof ? layout(proof, width) : null), [proof, width])
  const lit = hover && proof ? connected(proof, hover) : null
  if (!a) return null
  if (data.status === 'loading') return <Skeleton className="h-64 w-full" />
  if (data.status === 'error' || !proof || !lay) return <EmptyState tone="error" icon={<Icon name="error" size={24} />} title="The proof chain could not be drawn">{data.error}</EmptyState>
  const titles = ['Raw data', 'Evidence the AI read', 'Claims', 'Verdict']
  const tone = toneOf(verdictKind, verdictTone)
  const delayOf = (col: number) => (reduce ? 0 : col * 0.3)
  return <div className="space-y-3">
    <div ref={ref} className="overflow-x-auto">
      <div style={{ width, minWidth: MIN_W }}>
        <div className="relative mb-2 h-5 text-label-m text-on-surface-variant">{titles.map((t, i) => <span key={t} className="absolute" style={{ left: lay.colX[i] }}>{t}</span>)}</div>
        <svg width={width} height={lay.H} role="img" aria-label="Proof chain: raw data, the evidence the investigator opened, its claims and the verdict" className="overflow-visible">
          {lay.paths.map(({ link, w, d, from }, i) => { const on = !lit || (lit.has(link.from) && lit.has(link.to))
            return <motion.path key={link.from + link.to + i} d={d} fill="none" stroke={withAlpha(LINK_COLOUR(link, from), on ? 0.4 : 0.08)} strokeWidth={w} strokeDasharray={link.muted ? '4 4' : undefined}
              initial={reduce ? false : { pathLength: 0 }} animate={inView || reduce ? { pathLength: 1 } : { pathLength: 0 }} transition={{ duration: dur.long4, delay: delayOf(from.col) + 0.15, ease: ease.decelerate }}>
              <title>{`${link.n} ${link.n === 1 ? 'row' : 'rows'}`}</title></motion.path> })}
          {lay.placed.map(n => { const dim = lit && !lit.has(n.id); const clickable = n.col <= 1 && n.kind !== 'unread'
            const fill = n.kind === 'verdict' ? VERDICT_FILL[tone] : NODE_FILL[n.kind]
            const dashed = n.kind === 'hanging' || n.kind === 'unread'
            return <motion.g key={n.id} initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: dim ? 0.3 : 1 } : { opacity: 0 }} transition={{ duration: dur.medium2, delay: delayOf(n.col) }}
              onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(n.id)} onBlur={() => setHover(null)}
              {...(clickable ? { role: 'button', tabIndex: 0, onClick: () => setPick(n), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPick(n) } } } : { tabIndex: 0 })} aria-label={`${titles[n.col]}: ${n.label}${n.sub ? `, ${n.sub}` : ''}`} className={cx('outline-none', clickable && 'cursor-pointer')}>
              <title>{n.label}</title>
              <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={8} fill={fill} stroke={dashed ? palette.danger : palette.hairline} strokeDasharray={dashed ? '5 4' : undefined} strokeWidth={1.5} />
              <foreignObject x={n.x} y={n.y} width={n.w} height={n.h}>
                <div className={cx('flex h-full flex-col justify-center gap-0.5 px-3 py-1 text-label-m', n.kind === 'verdict' ? 'text-on-surface' : n.kind === 'claim' || n.kind === 'root' ? 'text-on-tertiary-container' : n.kind === 'read' ? 'text-on-primary-container' : n.kind === 'hanging' || n.kind === 'unread' ? 'text-on-error-container' : 'text-on-surface')}>
                  <span className={cx(n.kind === 'hanging' || n.kind === 'ruledout' ? 'line-clamp-2' : 'line-clamp-3', 'break-words', n.kind === 'ruledout' && 'text-on-surface-variant line-through decoration-outline', n.kind === 'verdict' && 'text-title-s')}>
                    {n.kind === 'hanging' && <Icon name="block" size={14} className="mr-1 align-[-2px]" />}{n.label}</span>
                  {n.kind === 'raw' && <span className="text-on-surface-variant">{n.total ? `${n.ids.length} of ${n.total} rows opened` : `${n.ids.length} rows opened`}</span>}
                  {n.sub && n.kind !== 'raw' && <span className={cx('opacity-80', n.kind === 'hanging' && 'font-medium')}>{n.sub}</span>}
                </div></foreignObject>
            </motion.g> })}
        </svg>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2 text-label-m text-on-surface-variant">
      <Chip icon={<i className="inline-block h-1.5 w-4 rounded-full bg-primary" />}>Opened by a tool call</Chip>
      <Chip icon={<i className="inline-block h-1.5 w-4 rounded-full bg-tertiary" />}>Cited by a claim</Chip>
      <Chip icon={<Icon name="block" size={16} />}>Claim with no evidence</Chip>
      <span>Link width is the number of rows. Select a component to read them.</span>
      {proof.unknownCited > 0 && <span>{proof.unknownCited} cited rows could not be found.</span>}
    </div>
    <SideSheet open={!!pick} onClose={() => setPick(null)} title={pick ? `Evidence from ${pick.label}` : 'Evidence'} width={560}>
      {pick && <ComponentRows ids={pick.ids} rows={data.rows} citedIds={new Set(proof.links.filter(l => l.from.startsWith('read:')).flatMap(l => l.ids))} />}
    </SideSheet>
  </div>
}

function ComponentRows({ ids, rows, citedIds }: { ids: string[]; rows: Map<string, Evidence>; citedIds: Set<string> }) {
  const list = ids.map(id => rows.get(id)).filter((r): r is Evidence => !!r).sort((x, y) => (x.ts_utc ?? x.timestamp ?? '').localeCompare(y.ts_utc ?? y.timestamp ?? ''))
  const metrics = new Map<string, number[]>()
  list.forEach(r => { try { const at = JSON.parse(r.attributes ?? '{}') as { metric?: string; value?: number }; if (at.metric && typeof at.value === 'number') metrics.set(at.metric, [...(metrics.get(at.metric) ?? []), at.value]) } catch { /* not a metric row */ } })
  return <div className="space-y-4">
    {[...metrics].filter(([, v]) => v.length > 1).map(([m, v]) => <div key={m} className="rounded-md bg-surface-container p-3"><div className="mb-1 text-label-m text-on-surface-variant">{m}, {v.length} readings opened</div><Sparkline values={v} width={480} height={48} fluid ariaLabel={`${m} readings`} /></div>)}
    <ul className="m-0 list-none space-y-2 p-0">{list.map(r => <li key={r.id} className={cx('rounded-md px-3 py-2', citedIds.has(r.id) ? 'bg-tertiary-container text-on-tertiary-container' : 'bg-surface-container-low')}>
      <div className="flex flex-wrap items-center gap-2 text-label-m"><span className="font-mono">{r.ts_utc || r.timestamp ? fmtClock((r.ts_utc ?? r.timestamp) as string) : 'no time'}</span><span>{r.level}</span>{citedIds.has(r.id) && <Chip icon={<Icon name="format_quote" size={16} />}>Cited</Chip>}</div>
      <div className="mt-1 break-words font-mono text-body-s">{r.message}</div></li>)}
      {list.length === 0 && <li className="text-body-m text-on-surface-variant">These rows could not be loaded.</li>}</ul>
  </div>
}
