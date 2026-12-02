'use client'
import { motion, useReducedMotion } from '@/components/motion'
import type { Point } from '@/lib/shift'
import { dur, ease } from '@/lib/theme'
const W = 520, H = 160, PL = 40, PR = 16, PT = 14, PB = 28
/** How many of the incidents so far were proven, as a running share. One dot per incident; a change of champion is marked on the line. */
export function SuccessLine({ points, total }: { points: Point[]; total: number }) {
  const reduce = useReducedMotion()
  const n = Math.max(total, points.length, 2)
  const x = (i: number) => PL + ((i - 1) / (n - 1)) * (W - PL - PR)
  const y = (v: number) => PT + (1 - v) * (H - PT - PB)
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.n).toFixed(1)},${y(p.cumulative).toFixed(1)}`).join(' ')
  const swaps = points.filter((p, i) => i > 0 && p.version && points[i - 1].version && p.version !== points[i - 1].version)
  return <figure className="m-0">
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={points.length ? `Share of incidents proven so far: ${Math.round(points[points.length - 1].cumulative * 100)} percent after ${points.length}` : 'No incident has finished yet'}>
      {[0, 0.5, 1].map(v => <g key={v}><line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} className="stroke-outline-variant" strokeDasharray={v === 0 ? undefined : '3 4'} />
        <text x={PL - 6} y={y(v) + 4} textAnchor="end" className="fill-on-surface-variant text-label-s">{Math.round(v * 100)}%</text></g>)}
      {Array.from({ length: n }, (_, i) => <text key={i} x={x(i + 1)} y={H - 8} textAnchor="middle" className="fill-on-surface-variant text-label-s">{i + 1}</text>)}
      {swaps.map(p => <g key={p.n}><line x1={(x(p.n - 1) + x(p.n)) / 2} x2={(x(p.n - 1) + x(p.n)) / 2} y1={PT} y2={H - PB} className="stroke-tertiary" strokeDasharray="2 3" />
        <text x={(x(p.n - 1) + x(p.n)) / 2 + 4} y={PT + 8} className="fill-tertiary text-label-s">{p.version}</text></g>)}
      {d && <motion.path d={d} fill="none" className="stroke-primary" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: dur.long2, ease: ease.emphasized }} key={d} />}
      {points.map(p => <motion.circle key={p.n} cx={x(p.n)} cy={y(p.cumulative)} r={5} className={p.proven ? 'fill-success stroke-surface' : 'fill-error stroke-surface'} strokeWidth={2}
        initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ duration: dur.medium2, ease: ease.emphasized }}><title>{`${p.title ?? 'Incident'}: ${p.proven ? 'proven' : 'not proven'}`}</title></motion.circle>)}
    </svg>
    <figcaption className="text-label-m text-on-surface-variant">Share of incidents proven so far. Green dots were proven by the referee; red ones were not.</figcaption>
  </figure>
}
