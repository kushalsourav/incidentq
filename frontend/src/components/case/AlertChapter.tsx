'use client'
import { Play, Radar } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { DrawLine, FadeUp, motion, Pulse, Reveal, Typewriter, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, EmptyState, Footnote, Skeleton } from '@/components/ui'
import { PulseChart, SmallMultiple, useElementWidth, type Pt } from '@/components/ui/Chart'
import { postJson, type DetectionRun, type DetectionRunSummary, type EvidencePage, type TimeSeries } from '@/lib/api'
import { anomalyWindow, firstAppearances, traceLinks, whatWeSaw, type Appearance, type TraceLink } from '@/lib/alert'
import { analyseSeries, fmtValue, rankChanges, UNIT_NOTE, unitOf } from '@/lib/symptom'
import { cachedGet, caseKind, caseVariant, clearCaseCache, kindLabel, PETSHOP_CITATION, prettyComponent } from '@/lib/cases'
import { fmtClock, fmtWhen } from '@/lib/fmt'
import { palette } from '@/lib/theme'
import { ComponentGraph, useComponentGraph } from './ComponentGraph'
import { useCase } from './CaseContext'

type Loaded = { detection: DetectionRun | null; ts: TimeSeries | null; links: TraceLink[] }

function useAlertData(incidentId: string, real: boolean, version: number) {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; data: Loaded | null; error?: string }>({ status: 'loading', data: null })
  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading', data: null })
    const id = encodeURIComponent(incidentId)
    ;(async () => {
      const [list, ts, ev] = await Promise.all([
        cachedGet<{ items: DetectionRunSummary[] }>(`/api/incidents/${id}/detections`).then(r => r.items),
        cachedGet<TimeSeries>(`/api/incidents/${id}/timeseries`).catch(() => null),
        real ? Promise.resolve(null) : cachedGet<EvidencePage>(`/api/incidents/${id}/evidence?limit=500&order=time`).catch(() => null),
      ])
      const latest = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      const detection = latest ? await cachedGet<DetectionRun>(`/api/detections/${encodeURIComponent(latest.id)}`) : null
      if (!cancelled) setState({ status: 'ready', data: { detection, ts, links: ev ? traceLinks(ev.items) : [] } })
    })().catch(e => { if (!cancelled) setState({ status: 'error', data: null, error: e instanceof Error ? e.message : String(e) }) })
    return () => { cancelled = true }
  }, [incidentId, real, version])
  return state
}

/** Affected services light up one after another, in order of first appearance. Solid lines only where trace parents exist. */
function BlastRadius({ seen, links }: { seen: Appearance[]; links: TraceLink[] }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(700)
  const reduce = useReducedMotion()
  const inView = useInView(ref, { once: true, amount: 0.4 })
  const n = seen.length
  const step = Math.min(210, (width - 80) / Math.max(1, n - 1 || 1))
  const total = n > 1 ? step * (n - 1) : 0
  const x0 = Math.max(60, (width - total) / 2)
  const xs = seen.map((_, i) => x0 + i * step)
  const idx = new Map(seen.map((s, i) => [s.service, i]))
  const drawn = links.filter(l => idx.has(l.from) && idx.has(l.to))
  return <div ref={ref} className="w-full overflow-hidden">
    <svg width={width} height={140} role="img" aria-label={`Affected services in order of first appearance: ${seen.map(s => s.service).join(', ')}`}>
      {drawn.map((l, i) => {
        const a = xs[idx.get(l.from)!], b = xs[idx.get(l.to)!]
        const lift = 26 + Math.abs(idx.get(l.to)! - idx.get(l.from)!) * 6
        return inView ? <DrawLine key={l.from + l.to} d={`M${a},50 C${a},${50 - lift} ${b},${50 - lift} ${b},50`} stroke={palette.proof} strokeWidth={1.8} delay={0.6 + n * 0.5 + i * 0.2} /> : null
      })}
      {seen.map((s, i) => <motion.g key={s.service} initial={reduce ? false : { opacity: 0.25 }} animate={inView || reduce ? { opacity: 1 } : { opacity: 0.25 }} transition={{ delay: 0.3 + i * 0.5, duration: 0.5 }}>
        <motion.circle cx={xs[i]} cy={70} r={20} fill={palette.surface2} stroke={palette.hairline} strokeWidth={1.5}
          animate={inView || reduce ? { stroke: palette.proof, filter: 'drop-shadow(0 0 8px rgba(45,212,191,.55))' } : {}} transition={{ delay: 0.3 + i * 0.5, duration: 0.5 }} />
        <text x={xs[i]} y={75} textAnchor="middle" fontSize="13" fill={palette.fg} fontFamily="var(--font-mono)">{i + 1}</text>
        <text x={xs[i]} y={112} textAnchor="middle" fontSize="13" fill={palette.fg}>{s.service.length > 22 ? s.service.slice(0, 21) + '…' : s.service}</text>
        <text x={xs[i]} y={130} textAnchor="middle" fontSize="12" fill={palette.fg3}>{fmtClock(s.at)}</text>
      </motion.g>)}
    </svg>
  </div>
}

export function AlertChapter() {
  const { incident, summary, runs, replay, requestPlay, scrollToChapter } = useCase()
  const { health } = useApp()
  const kind = caseKind(incident)
  const real = kind === 'real'
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const state = useAlertData(incident.id, real, version)
  const sentRef = useRef<HTMLDivElement>(null)
  const sentInView = useInView(sentRef, { once: true, amount: 0.6 })
  const det = state.data?.detection?.result ?? null
  const ts = state.data?.ts ?? null
  const seen = useMemo(() => firstAppearances(det), [det])
  const band = useMemo(() => anomalyWindow(det), [det])
  const sentence = useMemo(() => whatWeSaw(det), [det])
  const graph = useComponentGraph(incident.id, real)
  const hasRun = runs.some(r => r.answer || r.status === 'limit_reached')

  const series = useMemo(() => {
    if (!ts) return null
    const main: Pt[] = ts.buckets.map(b => ({ t: Date.parse(b.start), v: b.errors + b.warnings }))
    const all: Pt[] = ts.buckets.map(b => ({ t: Date.parse(b.start), v: b.total }))
    return { main, all }
  }, [ts])
  // Metric-only cases: the symptom component's own readings first, then the three other components that changed most (same rule as the investigator's ranking tool).
  const topChanged = useMemo(() => (real && ts ? rankChanges(ts, { metricPrefix: summary.symptomMetric ?? undefined, limit: 3, exclude: summary.symptomNode ? [summary.symptomNode] : [] }) : []), [real, ts, summary.symptomMetric, summary.symptomNode])
  const multiples = useMemo(() => {
    if (!ts || !real) return []
    const node = summary.symptomNode, fam = summary.symptomMetric
    const order = ['average', 'p99', 'p95', 'p90', 'p50']
    const mine = ts.metrics.filter(m => m.service === node && (!fam || m.metric.startsWith(fam + '.')) && m.points.length > 2)
      .sort((a, b) => order.indexOf(a.metric.split('.')[1]?.toLowerCase()) - order.indexOf(b.metric.split('.')[1]?.toLowerCase())).slice(0, 3)
    const items = [...mine.map(m => ({ svc: m.service, metric: m.metric, raw: m.points, lead: true })),
      ...topChanged.map(t => ({ svc: t.service, metric: t.metric, raw: t.points.map(p => ({ at: new Date(p.t).toISOString(), value: p.v })), lead: false }))]
    return items.map(it => ({ key: `${it.svc}/${it.metric}`, ...it, a: analyseSeries(it.svc, it.metric, it.raw) }))
  }, [ts, real, summary.symptomNode, summary.symptomMetric, topChanged])
  // The dataset's own anomaly time (its alert row) with a reading either side; fall back to the detection window.
  const anomalyBand = useMemo(() => (summary.symptomAt != null ? { from: summary.symptomAt - 150000, to: summary.symptomAt + 150000 } : band), [summary.symptomAt, band])
  const focus = useMemo(() => [...(summary.symptomNode ? [summary.symptomNode] : []), ...topChanged.map(t => t.service)], [summary.symptomNode, topChanged])

  const runDetection = async () => {
    setBusy(true); setActionError('')
    try { await postJson(`/api/incidents/${encodeURIComponent(incident.id)}/detections`, {}); clearCaseCache(); setVersion(v => v + 1) }
    catch (e) { setActionError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const watch = () => { scrollToChapter('investigation'); window.setTimeout(requestPlay, 450) }

  return <div className="space-y-10">
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <Badge tone={real ? 'proof' : 'neutral'}>{kindLabel(kind)}</Badge>
        <span className="text-[13px] text-fg-2">{caseVariant(incident) ? `${caseVariant(incident)} · ` : ''}{fmtWhen(summary.start)}</span>
      </div>
      <motion.h1 data-tour="title" layoutId={`case-title-${incident.id}`} className="max-w-[1000px] font-display text-[clamp(44px,6vw,64px)] leading-[1.02] tracking-tight">{summary.symptom}</motion.h1>
    </div>

    {state.status === 'loading' && <div className="space-y-3"><Skeleton className="h-6 w-3/4" /><Skeleton className="h-[220px] w-full" /></div>}
    {state.status === 'error' && <EmptyState tone="danger" icon={<Radar size={22} />} title="The alert details could not be loaded" action={<Button onClick={() => setVersion(v => v + 1)}>Try again</Button>}>{state.error}</EmptyState>}

    {state.status === 'ready' && <>
      <div ref={sentRef}>
        <h3 className="mb-2 text-xs uppercase tracking-[.18em] text-fg-3">What we saw</h3>
        {state.data?.detection
          ? <p className="max-w-[860px] font-display text-[26px] leading-snug text-fg"><Typewriter text={sentence} start={sentInView} speed={18} />
              <Footnote n={1} tone="neutral" label="Time order is not cause" /></p>
          : <EmptyState icon={<Radar size={22} />} title="No anomaly check has been run on this case"
              action={!health?.read_only ? <Button variant="primary" onClick={runDetection} disabled={busy}>{busy ? 'Looking…' : 'Look for anomalies'}</Button> : undefined}>
              The alert chapter reads the deterministic anomaly check. It uses rules over the stored evidence and calls no model.{actionError && <span className="mt-2 block text-danger">{actionError}</span>}</EmptyState>}
        {state.data?.detection && <p className="mt-2 text-[13px] text-fg-3"><span className="font-mono text-fg-2">1</span> Time order shows where trouble appeared first. It does not show what caused it.</p>}
      </div>

      {!real && series && <Reveal><PulseChart main={series.main} secondary={series.all} band={band} height={240}
        pin={seen[0] ? { t: seen[0].ms, label: `First signal · ${seen[0].service}` } : null} mainLabel="Errors and warnings per minute" secondaryLabel="All events per minute" /></Reveal>}

      {real && (multiples.length > 0
        ? <div><div className="grid grid-cols-3 gap-4 max-[1100px]:grid-cols-2 max-[680px]:grid-cols-1">
            {multiples.map((m, i) => <SmallMultiple key={m.key} title={`${prettyComponent(m.svc)}${m.lead ? '' : ' · changed most'}`} subtitle={m.metric.replace('.', ' ')} metric={m.metric}
              points={m.a?.points ?? []} baseline={m.a?.baseline ?? null} band={anomalyBand} delay={i * 0.12} color={m.lead ? palette.proof : palette.claim}
              format={v => fmtValue(m.metric, v)} unitTip={unitOf(m.metric) === 'other' ? undefined : UNIT_NOTE} />)}</div>
          <p className="mt-3 text-[13px] text-fg-3">The dataset records five readings per metric, five minutes apart. The shaded band is the dataset&apos;s own anomaly time; the faint band is the usual range. {PETSHOP_CITATION}</p></div>
        : <EmptyState title="No metric series to draw">This case has no timed metric values.</EmptyState>)}

      {real && graph && focus.length > 0 && <Reveal><div><h3 className="mb-2 text-xs uppercase tracking-[.18em] text-fg-3">How the components connect</h3><ComponentGraph graph={graph} focus={focus} walk={replay.walk} /></div></Reveal>}

      {seen.length > 0 && <Reveal><div>
        <h3 className="mb-1 text-xs uppercase tracking-[.18em] text-fg-3">Blast radius</h3>
        <p className="mb-2 text-[13px] text-fg-3">{state.data?.links.length ? 'Services in order of first appearance. Solid lines are calls recorded in the traces.' : 'Services in order of first appearance. No trace links are recorded, so no connections are drawn.'}</p>
        <BlastRadius seen={seen} links={state.data?.links ?? []} /></div></Reveal>}

      <FadeUp delay={0.1}><div className="flex flex-wrap items-center gap-4">
        <Pulse active={hasRun} repeat><Button variant="primary" disabled={!hasRun} onClick={watch} icon={<Play size={15} />} className="px-5 py-2.5 text-[14px]">Watch the investigation</Button></Pulse>
        {!hasRun && <span className="text-[13px] text-fg-3">There is no saved investigation for this case yet.</span>}
      </div></FadeUp>
    </>}
  </div>
}
