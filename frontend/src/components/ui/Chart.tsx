'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { DrawLine, motion, useReducedMotion } from '@/components/motion'
import { fmtClock } from '@/lib/fmt'
import { dur, ease, palette, withAlpha } from '@/lib/theme'
import { Chip } from '@/components/ui/core'

export function useElementWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null)
  const [w, setW] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(160, Math.floor(e.contentRect.width))))
    ro.observe(el)
    setW(Math.max(160, Math.floor(el.getBoundingClientRect().width || fallback)))
    return () => ro.disconnect()
  }, [fallback])
  return { ref, width: w }
}

export type Pt = { t: number; v: number }
const pathOf = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
const nice = (n: number) => Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Number.isInteger(n) ? String(n) : n.toFixed(Math.abs(n) < 10 ? 2 : 1)

/**
 * Full-width signal chart. The line draws left to right, the anomaly window fades in as a band, and a pin drops on `pin`.
 * `secondary` is drawn under the main line (for example all events under the errors).
 */
export function PulseChart({ main, secondary, band, pin, height = 220, mainLabel, secondaryLabel, mainColor = palette.proof, delay = 0, dots = false }: {
  main: Pt[]; secondary?: Pt[]; band?: { from: number; to: number } | null; pin?: { t: number; label: string } | null
  height?: number; mainLabel: string; secondaryLabel?: string; mainColor?: string; delay?: number; /** Mark every reading with a dot (sparse data). */ dots?: boolean
}) {
  const { ref, width } = useElementWidth<HTMLDivElement>()
  const reduce = useReducedMotion()
  const gid = useId().replace(/:/g, '')
  const padL = 36, padR = 16, padT = 28, padB = 28
  const all = [...main, ...(secondary ?? [])]
  if (all.length < 2) return <div ref={ref} className="grid h-[120px] place-items-center rounded-md border border-dashed border-outline-variant text-body-m text-on-surface-variant">Not enough timed signal to draw a chart.</div>
  const t0 = Math.min(...all.map(p => p.t)), t1 = Math.max(...all.map(p => p.t)), tSpan = t1 - t0 || 1
  const vMax = Math.max(1, ...all.map(p => p.v))
  const x = (t: number) => padL + ((t - t0) / tSpan) * (width - padL - padR)
  const y = (v: number) => padT + (1 - v / vMax) * (height - padT - padB)
  const toPts = (s: Pt[]): [number, number][] => s.map(p => [x(p.t), y(p.v)])
  const mainPts = toPts(main), secPts = secondary ? toPts(secondary) : []
  const base = height - padB
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => t0 + f * tSpan)
  const bandX = band ? [Math.max(padL, x(band.from)), Math.min(width - padR, x(band.to))] : null
  const pinX = pin ? x(pin.t) : 0
  return <div ref={ref} className="w-full">
    <svg width={width} height={height} role="img" aria-label={`${mainLabel} over time`} className="overflow-visible">
      <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={withAlpha(mainColor, 0.28)} /><stop offset="1" stopColor={withAlpha(mainColor, 0)} /></linearGradient></defs>
      {[0, 0.5, 1].map(f => <g key={f}><line x1={padL} x2={width - padR} y1={padT + f * (height - padT - padB)} y2={padT + f * (height - padT - padB)} stroke={palette.hairline} strokeDasharray="3 4" />
        <text x={padL - 8} y={padT + f * (height - padT - padB) + 4} textAnchor="end" className="fill-on-surface-variant text-label-s">{nice(vMax * (1 - f))}</text></g>)}
      {ticks.map((t, ti) => <text key={t} x={x(t)} y={height - 6} textAnchor={ti === ticks.length - 1 ? 'end' : ti === 0 ? 'start' : 'middle'} className="fill-on-surface-variant text-label-s">{fmtClock(new Date(t).toISOString())}</text>)}
      {bandX && bandX[1] > bandX[0] && <motion.rect x={bandX[0]} y={padT - 8} width={bandX[1] - bandX[0]} height={height - padT - padB + 8} rx={4} fill={palette.dangerContainer} fillOpacity={0.4}
        initial={reduce ? false : { opacity: 0, scaleX: 0.6 }} animate={{ opacity: 1, scaleX: 1 }} style={{ transformOrigin: `${(bandX[0] + bandX[1]) / 2}px 0px` }} transition={{ duration: dur.long2, delay: delay + 0.5, ease: ease.emphasized }} />}
      {bandX && bandX[1] > bandX[0] && <motion.text x={bandX[0] + 6} y={base - 8} className="fill-error text-label-s" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + 0.9 }}>Anomaly window</motion.text>}
      {secPts.length > 1 && <DrawLine d={pathOf(secPts)} stroke={palette.claim} strokeWidth={2} delay={delay} duration={dur.long4} />}
      {mainPts.length > 1 && <>
        <motion.path d={`${pathOf(mainPts)} L${mainPts[mainPts.length - 1][0]},${base} L${mainPts[0][0]},${base} Z`} fill={`url(#${gid})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + 0.5, duration: dur.long4 }} />
        <DrawLine d={pathOf(mainPts)} stroke={mainColor} strokeWidth={2} delay={delay} duration={dur.long4} />
        {dots && mainPts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r={3.5} fill={mainColor} stroke={palette.bg} strokeWidth={1.5} />)}</>}
      {pin && <motion.g initial={reduce ? false : { y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: dur.medium3, ease: ease.emphasized, delay: delay + 0.7 }}>
        <line x1={pinX} x2={pinX} y1={padT - 6} y2={base} stroke={palette.proof} strokeDasharray="3 3" />
        <circle cx={pinX} cy={padT - 10} r={6} fill={palette.proof} /><circle cx={pinX} cy={padT - 10} r={2.2} fill={palette.bg} />
        <text x={pinX > width * 0.6 ? pinX - 10 : pinX + 10} y={padT - 6} textAnchor={pinX > width * 0.6 ? "end" : "start"} className="fill-primary text-label-m">{pin.label}</text></motion.g>}
    </svg>
    <div className="mt-2 flex flex-wrap gap-2"><Chip icon={<i className="inline-block h-0.5 w-3" style={{ background: mainColor }} />}>{mainLabel}</Chip>
      {secondaryLabel && <Chip icon={<i className="inline-block h-0.5 w-3" style={{ background: palette.claim }} />}>{secondaryLabel}</Chip>}</div>
  </div>
}

/** One metric of one component: all of its readings, a faint band for the baseline, the anomaly window shaded and the real peak (or low) marked. */
export function SmallMultiple({ title, subtitle, metric, points, band, baseline, delay = 0, color = palette.proof, format, unitTip }: {
  title: string; subtitle: string; metric?: string; points: Pt[]; band?: { from: number; to: number } | null; baseline?: number | null
  delay?: number; color?: string; format?: (v: number) => string; unitTip?: string
}) {
  const { ref, width } = useElementWidth<HTMLDivElement>(260)
  const reduce = useReducedMotion()
  const h = 104, padT = 10, padB = 8
  if (points.length < 2) return null
  const fmt = format ?? ((v: number) => nice(v))
  const t0 = points[0].t, t1 = points[points.length - 1].t, span = t1 - t0 || 1
  const vals = points.map(p => p.v)
  const vMin = Math.min(...vals, baseline ?? Infinity), vMax = Math.max(...vals, baseline ?? -Infinity), vSpan = vMax - vMin || 1
  const x = (t: number) => 4 + ((t - t0) / span) * (width - 32)
  const y = (v: number) => padT + (1 - (v - vMin) / vSpan) * (h - padT - padB)
  const pts: [number, number][] = points.map(p => [x(p.t), y(p.v)])
  const sorted = [...vals].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)]
  const dips = median - Math.min(...vals) > Math.max(...vals) - median // the story is a drop (for example availability), not a spike
  const peak = points.reduce((a, p) => (dips ? p.v < a.v : p.v > a.v) ? p : a, points[0])
  const bx = band ? (() => { const a = Math.max(0, x(band.from)), b = Math.min(width - 24, x(band.to)); return b - a < 16 ? [Math.max(0, a - 8), Math.min(width - 24, a + 8)] : [a, b] })() : null
  const lo = baseline != null ? y(baseline * 1.25) : null, hi = baseline != null ? y(baseline * 0.8) : null
  const titleEl = <span className="shrink-0 whitespace-nowrap font-mono text-label-s text-on-surface-variant">{subtitle}</span>
  return <motion.div ref={ref} initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, delay, ease: ease.decelerate }} className="rounded-md border border-outline-variant bg-surface p-3">
    <div className="mb-1 flex items-baseline justify-between gap-2"><span className="truncate text-title-s text-on-surface" title={title}>{title}</span>{unitTip ? <span title={unitTip} className="cursor-help">{titleEl}</span> : titleEl}</div>
    <svg width={Math.max(120, width - 24)} height={h} role="img" aria-label={`${title} ${subtitle}`} className="overflow-visible">
      {lo != null && hi != null && <rect x={0} y={Math.min(lo, hi)} width={Math.max(120, width - 24)} height={Math.abs(hi - lo)} fill={withAlpha(palette.proof, 0.08)} />}
      {bx && bx[1] > bx[0] && <motion.rect x={bx[0]} y={0} width={bx[1] - bx[0]} height={h} fill={palette.dangerContainer} fillOpacity={0.4} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + 0.5, duration: dur.medium2 }} />}
      <DrawLine d={pathOf(pts)} stroke={color} strokeWidth={1.8} delay={delay + 0.1} duration={dur.long4} />
      {pts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r={2} fill={color} opacity={0.6} />)}
      <motion.circle cx={x(peak.t)} cy={y(peak.v)} r={4} fill={color} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ delay: delay + 0.6, duration: dur.medium1, ease: ease.emphasized }} style={{ transformOrigin: `${x(peak.t)}px ${y(peak.v)}px` }} />
    </svg>
    <div className="mt-1 flex justify-between font-mono text-label-s text-on-surface-variant"><span>{fmtClock(new Date(t0).toISOString())}</span><span className="text-on-surface-variant">{dips ? 'low' : 'peak'} {fmt(peak.v)}</span><span>{fmtClock(new Date(t1).toISOString())}</span></div>
    {metric && baseline != null && <div className="mt-0 text-body-s text-on-surface-variant">usual {fmt(baseline)}</div>}
  </motion.div>
}
