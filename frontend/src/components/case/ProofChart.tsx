'use client'
import { useEffect, useMemo, useState } from 'react'
import { DrawLine, motion, useReducedMotion } from '@/components/motion'
import { useElementWidth } from '@/components/ui/Chart'
import type { TimeSeries } from '@/lib/api'
import { cachedGet, petshopSymptom, prettyComponent } from '@/lib/cases'
import { fmtClock } from '@/lib/fmt'
import type { CauseFacts } from '@/lib/headline'
import { analyseSeries, symptomSeries, type SeriesChange } from '@/lib/symptom'
import { dur, ease, palette } from '@/lib/theme'
type Line = { label: string; change: SeriesChange; color: string }
const H = 240, PAD = { l: 48, r: 20, t: 58, b: 32 }  // a fixed height; the top margin holds the labels, so no line or label is ever clipped
/**
 * The proof picture: the symptom's metric and the cause's metric on one time axis, each shown as a multiple of its own normal level (1× is normal),
 * with the alert and each series' first big move marked. It shows when things changed, which is not by itself proof of cause.
 */
export function ProofChart({ incidentId, facts, symptomNode, alertMessage, alertAt }: { incidentId: string; facts: CauseFacts | null; symptomNode: string | null; alertMessage: string | null; alertAt: number | null }) {
  const [ts, setTs] = useState<TimeSeries | null | undefined>(undefined)
  const reduce = useReducedMotion()
  const { ref, width } = useElementWidth<HTMLDivElement>(640)
  useEffect(() => { let live = true; cachedGet<TimeSeries>(`/api/incidents/${encodeURIComponent(incidentId)}/timeseries`).then(r => { if (live) setTs(r) }).catch(() => { if (live) setTs(null) }); return () => { live = false } }, [incidentId])
  const lines = useMemo<Line[]>(() => {
    if (!ts) return []
    const out: Line[] = []
    const sym = petshopSymptom(alertMessage)
    const s = sym && symptomNode ? symptomSeries(ts, symptomNode, sym.metric, sym.agg) : null
    if (s && symptomNode) out.push({ label: `${prettyComponent(symptomNode)} ${sym!.metric}`, change: s, color: palette.proof })
    if (facts && facts.component !== symptomNode) {
      const m = ts.metrics.find(x => x.service === facts.component && x.metric === facts.metric)
      const c = m ? analyseSeries(m.service, m.metric, m.points) : null
      if (c) out.push({ label: `${prettyComponent(facts.component)} ${facts.metric.split('.')[0]}`, change: c, color: palette.danger })
    }
    return out
  }, [ts, facts, symptomNode, alertMessage])
  if (ts === undefined) return <div className="h-[230px] animate-pulse rounded-md bg-surface-container" aria-label="Loading the chart" />
  if (lines.length === 0) return null
  const times = lines.flatMap(l => l.change.points.map(p => p.t))
  const lo = Math.min(...times), hi = Math.max(...times)
  const norm = (l: Line) => l.change.points.map(p => ({ t: p.t, v: p.v / (Math.abs(l.change.baseline) || 1e-9) }))
  const all = lines.flatMap(norm)
  const rawMax = Math.max(1.2, ...all.map(p => p.v)), rawMin = Math.min(0.8, ...all.map(p => p.v))
  const pad = (rawMax - rawMin) * 0.08
  const vMax = rawMax + pad, vMin = Math.max(0, rawMin - pad)
  const x = (t: number) => PAD.l + ((t - lo) / Math.max(1, hi - lo)) * (width - PAD.l - PAD.r)
  const y = (v: number) => PAD.t + (1 - (v - vMin) / (vMax - vMin)) * (H - PAD.t - PAD.b)
  const iso = (t: number) => new Date(t).toISOString()
  const step = rawMax > 8 ? Math.ceil(rawMax / 4) : 1
  const ticks = Array.from({ length: Math.floor(rawMax / step) + 1 }, (_, i) => 1 + i * step).filter(v => v >= vMin && v <= vMax).slice(0, 6)
  const labels: { t: number; text: string; color: string; row: number }[] = []
  if (alertAt != null && alertAt >= lo && alertAt <= hi) labels.push({ t: alertAt, text: `alert ${fmtClock(iso(alertAt))}`, color: palette.danger, row: 0 })
  lines.forEach((l, i) => { if (l.change.onset != null) labels.push({ t: l.change.onset, text: `${l.label.split(' ').slice(0, 2).join(' ')} starts ${fmtClock(iso(l.change.onset))}`, color: l.color, row: labels.length || i + 1 }) })
  return <figure ref={ref} className="m-0 space-y-2" aria-label="The symptom and the cause on one time axis">
    <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label={`${lines.map(l => l.label).join(' and ')} over time, each as a multiple of its own normal level`}>
      {ticks.map(v => <g key={v}><line x1={PAD.l} x2={width - PAD.r} y1={y(v)} y2={y(v)} className={v === 1 ? 'stroke-outline' : 'stroke-outline-variant'} strokeDasharray={v === 1 ? '5 4' : '2 4'} strokeWidth={v === 1 ? 1.2 : 0.8} />
        <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" className="fill-on-surface-variant text-label-s">{v === 1 ? '1× (normal)' : `${v}×`}</text></g>)}
      {[lo, (lo + hi) / 2, hi].map(t => <text key={t} x={x(t)} y={H - 8} textAnchor={t === lo ? 'start' : t === hi ? 'end' : 'middle'} className="fill-on-surface-variant text-label-s">{fmtClock(iso(t))}</text>)}
      {labels.map((lb, k) => <g key={k}><line x1={x(lb.t)} x2={x(lb.t)} y1={10 + k * 14 + 4} y2={H - PAD.b} stroke={lb.color} strokeWidth={1.2} strokeDasharray="2 3" opacity={0.7} />
        <text x={Math.min(x(lb.t) + 5, width - PAD.r - 4)} y={10 + k * 14 + 4} textAnchor={x(lb.t) > width - 160 ? 'end' : 'start'} dx={x(lb.t) > width - 160 ? -10 : 0} fill={lb.color} className="text-label-s">{lb.text}</text></g>)}
      {lines.map((l, i) => {
        const pts = norm(l)
        const d = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')
        const on = l.change.onset
        const onsetPt = on != null ? pts.find(p => p.t === on) : null
        return <g key={l.label}>
          <DrawLine d={d} stroke={l.color} strokeWidth={2.6} delay={0.15 * i} duration={reduce ? 0 : 0.9} />
          {pts.map(p => <circle key={p.t} cx={x(p.t)} cy={y(p.v)} r={2.5} fill={l.color} />)}
          {onsetPt && <motion.g initial={reduce ? false : { opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.9 + 0.15 * i, duration: dur.medium2, ease: ease.decelerate }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
            <circle cx={x(onsetPt.t)} cy={y(onsetPt.v)} r={7 + i * 3} fill="none" stroke={l.color} strokeWidth={2} /></motion.g>}
        </g>
      })}
    </svg>
    <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-m text-on-surface-variant">
      {lines.map(l => <span key={l.label} className="flex items-center gap-1.5"><i className="inline-block h-0.5 w-5 rounded" style={{ background: l.color }} />{l.label}</span>)}
      <span>Each line is a multiple of its own normal level. The chart shows when things changed, not what caused what.</span>
    </figcaption>
  </figure>
}
