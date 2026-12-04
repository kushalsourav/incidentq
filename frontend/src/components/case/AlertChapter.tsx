'use client'
import { Play, Radar } from '@/components/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { ServiceBoard } from '@/components/health/ServiceBoard'
import { useHealth } from '@/lib/health'
import { DrawLine, FadeUp, motion, Reveal, Typewriter, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, Card, CardHeader, EmptyState, Footnote, Skeleton } from '@/components/ui'
import { PulseChart, SmallMultiple, useElementWidth, type Pt } from '@/components/ui/Chart'
import { postJson, type DetectionRun, type DetectionRunSummary, type EvidencePage, type TimeSeries } from '@/lib/api'
import { anomalyWindow, firstAppearances, traceLinks, whatWeSaw, type Appearance, type TraceLink } from '@/lib/alert'
import { analyseSeries, fmtValue, hasChanged, rankChanges, unitOf } from '@/lib/symptom'
import { cachedGet, caseKind, caseVariant, clearCaseCache, datasetInfo, kindLabel, prettyComponent, readingGap } from '@/lib/cases'
import { fmtClock, fmtDate, fmtWhen } from '@/lib/fmt'
import { palette } from '@/lib/theme'
import { ComponentGraph, useComponentGraph } from './ComponentGraph'
import { useCase } from './CaseContext'
import { StoryTimeline } from './StoryTimeline'
import { LiveLink } from './LiveLink'
import { useStory } from './useStory'
import { isPublicOutage } from '@/lib/outage'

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
          animate={inView || reduce ? { stroke: palette.proof } : {}} transition={{ delay: 0.3 + i * 0.5, duration: 0.5 }} />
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
  const outage = isPublicOutage(incident)
  const { story } = useStory(incident.id)
  const hasMetrics = real || (story?.mix.metrics ?? 0) > 0
  const hasText = !real && ((story?.mix.status_updates ?? 0) + (story?.mix.logs ?? 0)) > 0
  const info = datasetInfo(incident)
  const board = useHealth(incident.id, summary.alertRow?.ts_utc ?? null, hasMetrics)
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
  const topChanged = useMemo(() => (hasMetrics && ts ? rankChanges(ts, { metricPrefix: summary.symptomMetric ?? undefined, limit: 3, exclude: summary.symptomNode ? [summary.symptomNode] : [] }) : []), [hasMetrics, ts, summary.symptomMetric, summary.symptomNode])
  const multiples = useMemo(() => {
    if (!ts || !hasMetrics) return []
    const node = summary.symptomNode, fam = summary.symptomMetric
    const order = ['average', 'p99', 'p95', 'p90', 'p50']
    const mine = ts.metrics.filter(m => m.service === node && (!fam || m.metric.startsWith(fam + '.')) && m.points.length > 2)
      .sort((a, b) => order.indexOf(a.metric.split('.')[1]?.toLowerCase()) - order.indexOf(b.metric.split('.')[1]?.toLowerCase())).slice(0, 3)
    const items = [...mine.map(m => ({ svc: m.service, metric: m.metric, raw: m.points, lead: true })),
      ...topChanged.map(t => ({ svc: t.service, metric: t.metric, raw: t.points.map(p => ({ at: new Date(p.t).toISOString(), value: p.v })), lead: false }))]
    // only series that changed: the peak is clearly away from the usual level, and not too small for its kind of metric to mean anything
    return items.map(it => ({ key: `${it.svc}/${it.metric}`, ...it, a: analyseSeries(it.svc, it.metric, it.raw) })).filter(it => hasChanged(it.a))
  }, [ts, hasMetrics, summary.symptomNode, summary.symptomMetric, topChanged])
  // The dataset's own anomaly time (its alert row) with a reading either side; fall back to the detection window.
  const anomalyBand = useMemo(() => (summary.symptomAt != null ? { from: summary.symptomAt - 150000, to: summary.symptomAt + 150000 } : band), [summary.symptomAt, band])
  const readings = useMemo(() => readingGap(ts), [ts])
  const focus = useMemo(() => [...(summary.symptomNode ? [summary.symptomNode] : []), ...topChanged.map(t => t.service)], [summary.symptomNode, topChanged])

  const runDetection = async () => {
    setBusy(true); setActionError('')
    try { await postJson(`/api/incidents/${encodeURIComponent(incident.id)}/detections`, {}); clearCaseCache(); setVersion(v => v + 1) }
    catch (e) { setActionError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const watch = () => { scrollToChapter('investigation'); window.setTimeout(requestPlay, 450) }

  const blastWorth = seen.length >= 2 && !outage
  // Connections between the affected services: calls recorded in the traces, else the dependencies of the recorded component graph (a service map exists for PetShop and RCAEval cases).
  const traceLinks_ = state.data?.links ?? []
  const graphLinks = useMemo<TraceLink[]>(() => (graph ? graph.edges.filter(([a, b]) => seen.some(s => s.service === a) && seen.some(s => s.service === b)).map(([from, to]) => ({ from, to })) : []), [graph, seen])
  const blastLinks = traceLinks_.length ? traceLinks_ : graphLinks
  const blastNote = traceLinks_.length ? 'Services in order of first appearance. Solid lines are calls recorded in the traces.'
    : graph ? (graphLinks.length ? 'Services in order of first appearance. Lines are dependencies in the recorded service map: the service at the start of a line calls the one at its end.' : 'Services in order of first appearance. None of them is directly connected in the recorded service map.')
    : 'Services in order of first appearance.'
  return <div className="space-y-6">
    <Card variant="filled" large>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-label-m text-on-surface-variant">
        <Badge tone={real ? 'primary' : 'neutral'}>{kindLabel(kind, incident)}</Badge><span>{caseVariant(incident) ? `${caseVariant(incident)} · ` : ''}{summary.start ? fmtWhen(summary.start) : 'no clock times in the data'}{incident.provenance?.live_replay ? ` · replayed on ${fmtDate(incident.created_at)}` : ''}</span></div>
      <motion.h1 data-tour="title" layoutId={`case-title-${incident.id}`} className="m-0 text-headline-s text-on-surface">{summary.symptom}</motion.h1>

      {state.status === 'loading' && <div className="mt-4 space-y-3"><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-1/2" /></div>}
      {state.status === 'error' && <div className="mt-4"><EmptyState tone="danger" icon={<Radar size={28} />} title="The alert details could not be loaded" action={<Button variant="outlined" onClick={() => setVersion(v => v + 1)}>Try again</Button>}>{state.error}</EmptyState></div>}
      {state.status === 'ready' && <div ref={sentRef} className="mt-4">
        <div className="text-label-m text-on-surface-variant">What we saw</div>
        {outage ? <p className="m-0 mt-1 text-body-l text-on-surface">{story ? `${story.events.length} status ${story.events.length === 1 ? 'update' : 'updates'}${story.start ? ` from ${fmtWhen(story.start)} to ${fmtClock(story.end)} UTC` : ''}.` : 'Reading the updates\u2026'}{' '}<span className="text-body-m text-on-surface-variant">Only what the provider and its sources said is on this page.</span></p>
          : state.data?.detection
          ? <><p className="m-0 mt-1 text-body-l text-on-surface"><Typewriter text={sentence} start={sentInView} speed={14} /><Footnote n={1} tone="neutral" label="Time order is not cause" /></p>
              <p className="m-0 mt-2 text-body-s text-on-surface-variant">[1] Time order shows where trouble appeared first. It does not show what caused it.</p></>
          : <EmptyState icon={<Radar size={28} />} title="No anomaly check has been run on this case"
              action={!health?.read_only ? <Button variant="filled" onClick={runDetection} disabled={busy}>{busy ? 'Looking…' : 'Look for anomalies'}</Button> : undefined}>
              This chapter reads the deterministic anomaly check. It uses rules over the stored evidence and calls no model.{actionError && <span className="mt-2 block text-error">{actionError}</span>}</EmptyState>}
      </div>}
    </Card>

    {state.status === 'ready' && <>
      {!real && !outage && series && !(hasMetrics && !hasText) && <Reveal><Card variant="outlined"><CardHeader title="Errors and warnings per minute" supporting="Against all events per minute, with the anomaly window shaded." />
        <div className="mt-4"><PulseChart main={series.main} secondary={series.all} band={band} height={240}
          pin={seen[0] ? { t: seen[0].ms, label: `First signal · ${seen[0].service}` } : null} mainLabel="Errors and warnings per minute" secondaryLabel="All events per minute" /></div></Card></Reveal>}

      {hasText && story && !story.start && <Reveal><Card variant="outlined"><CardHeader title="What the logs say, and when" supporting="These log lines carry no clock times, so they cannot be placed on a timeline. The investigator reads them in the order they were written." /></Card></Reveal>}
      {hasText && story && !!story.start && <Reveal><StoryTimeline story={story} replay={replay} title={outage ? 'What the provider said, and when' : 'What the logs say, and when'} /></Reveal>}
      {hasMetrics && <Reveal><Card variant="outlined"><CardHeader title="Services right now" supporting="Each service against its own earlier readings, as of the alert." />
        <div className="mt-4"><ServiceBoard health={board.health} loading={!board.health && !board.error} /></div></Card></Reveal>}
      {hasMetrics && (multiples.length > 0
        ? <section aria-label="Metric charts"><div className="mb-3 text-title-m text-on-surface">What the metrics did</div>
          <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3">
            {multiples.map((m, i) => <SmallMultiple key={m.key} title={`${prettyComponent(m.svc)}${m.lead ? '' : ' · changed most'}`} subtitle={m.metric.replace('.', ' ')} metric={m.metric}
              points={m.a?.points ?? []} baseline={m.a?.baseline ?? null} band={anomalyBand} delay={i * 0.08} color={m.lead ? palette.proof : palette.claim}
              format={v => fmtValue(m.metric, v)} unitTip={unitOf(m.metric) === 'other' ? undefined : `Unit assumed: ${info.name} does not state units.`} />)}</div>
          <p className="mb-0 mt-3 text-body-s text-on-surface-variant">{readings ? `Readings are ${readings.text} apart. ` : ''}{info.bandNote ?? 'The shaded band is when the alert fired.'} The faint band is the usual range.{info.citation ? ` ${info.citation}` : ''}{info.mapNote ? ` ${info.mapNote}` : ''}</p></section>
        : <EmptyState title="No metric changed clearly">Nothing in the metrics moved far enough from its usual level to draw.</EmptyState>)}

      {real && graph && focus.length > 0 && <Reveal><Card variant="outlined"><CardHeader title="How the components connect" supporting="Recorded dependencies around the symptom component. Lines are structure, not cause." />
        <div className="mt-4"><ComponentGraph graph={graph} focus={focus} walk={replay.walk} /></div></Card></Reveal>}

      {blastWorth && !outage && <Reveal><Card variant="outlined"><CardHeader title="Blast radius" supporting={blastNote} />
        <div className="mt-2"><BlastRadius seen={seen} links={blastLinks} /></div></Card></Reveal>}

      <FadeUp delay={0.1}><div className="flex flex-wrap items-center gap-4">
        <Button variant="filled" disabled={!hasRun} onClick={watch} icon={<Play size={20} />}>Watch the investigation</Button>
        {!hasRun && <span className="text-body-m text-on-surface-variant">There is no saved investigation for this case yet.</span>}
        <LiveLink />
      </div></FadeUp>
    </>}
  </div>
}
