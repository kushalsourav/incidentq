'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { DrawLine, motion, useReducedMotion } from '@/components/motion'
import { fmtClock } from '@/lib/fmt'
import { easeOut, palette, withAlpha } from '@/lib/theme'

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
export function PulseChart({ main, secondary, band, pin, height = 220, mainLabel, secondaryLabel, mainColor = palette.danger, delay = 0 }: {
  main: Pt[]; secondary?: Pt[]; band?: { from: number; to: number } | null; pin?: { t: number; label: string } | null
  height?: number; mainLabel: string; secondaryLabel?: string; mainColor?: string; delay?: number
}) {
  const { ref, width } = useElementWidth<HTMLDivElement>()
  const reduce = useReducedMotion()
  const gid = useId().replace(/:/g, '')
  const padL = 36, padR = 16, padT = 28, padB = 28
  const all = [...main, ...(secondary ?? [])]
  if (all.length < 2) return <div ref={ref} className="grid h-[120px] place-items-center rounded-xl border border-dashed border-hairline text-[13px] text-fg-3">Not enough timed signal to draw a chart.</div>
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
      {[0, 0.5, 1].map(f => <g key={f}><line x1={padL} x2={width - padR} y1={padT + f * (height - padT - padB)} y2={padT + f * (height - padT - padB)} stroke={palette.hairline} strokeDasharray="2 5" />
        <text x={padL - 8} y={padT + f * (height - padT - padB) + 4} textAnchor="end" fontSize="12" fill={palette.fg3}>{nice(vMax * (1 - f))}</text></g>)}
      {ticks.map((t, ti) => <text key={t} x={x(t)} y={height - 6} textAnchor={ti === ticks.length - 1 ? 'end' : ti === 0 ? 'start' : 'middle'} fontSize="12" fill={palette.fg3}>{fmtClock(new Date(t).toISOString())}</text>)}
      {bandX && bandX[1] > bandX[0] && <motion.rect x={bandX[0]} y={padT - 8} width={bandX[1] - bandX[0]} height={height - padT - padB + 8} rx={6} fill={withAlpha(palette.judge, 0.12)} stroke={withAlpha(palette.judge, 0.35)}
        initial={reduce ? false : { opacity: 0, scaleX: 0.6 }} animate={{ opacity: 1, scaleX: 1 }} style={{ transformOrigin: `${(bandX[0] + bandX[1]) / 2}px 0px` }} transition={{ duration: 0.7, delay: delay + 1.1, ease: easeOut }} />}
      {bandX && bandX[1] > bandX[0] && <motion.text x={bandX[0] + 6} y={base - 8} fontSize="12" fill={palette.judge} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + 1.6 }}>Anomaly window</motion.text>}
      {secPts.length > 1 && <DrawLine d={pathOf(secPts)} stroke={palette.fg3} strokeWidth={1.4} delay={delay} duration={1.2} />}
      {mainPts.length > 1 && <>
        <motion.path d={`${pathOf(mainPts)} L${mainPts[mainPts.length - 1][0]},${base} L${mainPts[0][0]},${base} Z`} fill={`url(#${gid})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + 0.9, duration: 0.6 }} />
        <DrawLine d={pathOf(mainPts)} stroke={mainColor} strokeWidth={2.2} delay={delay} duration={1.2} /></>}
      {pin && <motion.g initial={reduce ? false : { y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 14, delay: delay + 1.3 }}>
        <line x1={pinX} x2={pinX} y1={padT - 6} y2={base} stroke={palette.proof} strokeDasharray="3 3" />
        <circle cx={pinX} cy={padT - 10} r={6} fill={palette.proof} /><circle cx={pinX} cy={padT - 10} r={2.2} fill={palette.bg} />
        <text x={pinX + 10} y={padT - 6} fontSize="12" fill={palette.proof}>{pin.label}</text></motion.g>}
    </svg>
    <div className="mt-1 flex gap-4 text-xs text-fg-3"><span className="inline-flex items-center gap-1.5"><i className="inline-block h-0.5 w-4" style={{ background: mainColor }} />{mainLabel}</span>
      {secondaryLabel && <span className="inline-flex items-center gap-1.5"><i className="inline-block h-0.5 w-4 bg-fg-3" />{secondaryLabel}</span>}</div>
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
  const titleEl = <span className="shrink-0 font-mono text-xs text-fg-3">{subtitle}</span>
  return <motion.div ref={ref} initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay, ease: easeOut }} className="rounded-xl border border-hairline bg-surface-1 p-3 shadow-edge">
    <div className="mb-1 flex items-baseline justify-between gap-2"><span className="truncate text-[13px] text-fg" title={title}>{title}</span>{unitTip ? <span title={unitTip} className="cursor-help">{titleEl}</span> : titleEl}</div>
    <svg width={Math.max(120, width - 24)} height={h} role="img" aria-label={`${title} ${subtitle}`} className="overflow-visible">
      {lo != null && hi != null && <rect x={0} y={Math.min(lo, hi)} width={Math.max(120, width - 24)} height={Math.abs(hi - lo)} fill={withAlpha(palette.proof, 0.07)} />}
      {bx && bx[1] > bx[0] && <motion.rect x={bx[0]} y={0} width={bx[1] - bx[0]} height={h} fill={withAlpha(palette.judge, 0.14)} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + 0.9, duration: 0.5 }} />}
      <DrawLine d={pathOf(pts)} stroke={color} strokeWidth={1.8} delay={delay + 0.15} duration={0.9} />
      {pts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r={2} fill={color} opacity={0.6} />)}
      <motion.circle cx={x(peak.t)} cy={y(peak.v)} r={4} fill={color} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ delay: delay + 1.1, type: 'spring', stiffness: 400, damping: 14 }} style={{ transformOrigin: `${x(peak.t)}px ${y(peak.v)}px` }} />
    </svg>
    <div className="mt-1 flex justify-between font-mono text-xs text-fg-3"><span>{fmtClock(new Date(t0).toISOString())}</span><span className="text-fg-2">{dips ? 'low' : 'peak'} {fmt(peak.v)}</span><span>{fmtClock(new Date(t1).toISOString())}</span></div>
    {metric && baseline != null && <div className="mt-0.5 text-xs text-fg-3">usual {fmt(baseline)}</div>}
  </motion.div>
}
