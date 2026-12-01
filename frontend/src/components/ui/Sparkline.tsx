'use client'
import { useId } from 'react'
import { DrawLine, motion, useReducedMotion } from '@/components/motion'
import { palette, withAlpha } from '@/lib/theme'

/** Build a smooth-ish SVG path for `values` inside a w x h box. */
export function sparkPath(values: number[], w: number, h: number, pad = 2): { line: string; area: string; last: [number, number]; pts: [number, number][] } | null {
  if (values.length < 2) return null
  const mn = Math.min(...values), mx = Math.max(...values), span = mx - mn || 1
  const pts = values.map((v, i) => [pad + (i / (values.length - 1)) * (w - pad * 2), h - pad - ((v - mn) / span) * (h - pad * 2)] as [number, number])
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return { line, area: `${line} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z`, last: pts[pts.length - 1], pts }
}
/** Tiny animated chart. Changing `replayKey` redraws it (cards replay on hover). */
export function Sparkline({ values, width = 160, height = 40, color = palette.proof, replayKey = 0, ariaLabel, loop = false, fluid = false }:
  { values: number[]; width?: number; height?: number; color?: string; replayKey?: number; ariaLabel?: string; /** Keep replaying with a moving cursor, for hero previews. */ loop?: boolean; /** Stretch to the width of the container. */ fluid?: boolean }) {
  const gid = useId().replace(/:/g, '')
  const reduce = useReducedMotion()
  const p = sparkPath(values, width, height)
  if (!p) return <div style={{ width, height }} className="grid place-items-center text-xs text-fg-3">no signal</div>
  return <svg width={fluid ? '100%' : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={ariaLabel ?? 'Signal over time'} className="overflow-visible">
    <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={withAlpha(color, 0.35)} /><stop offset="1" stopColor={withAlpha(color, 0)} /></linearGradient></defs>
    <motion.path key={'a' + replayKey} d={p.area} fill={`url(#${gid})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5, duration: 0.6 }} />
    <DrawLine key={'l' + replayKey} d={p.line} stroke={color} strokeWidth={1.6} duration={0.9} />
    {loop && <motion.circle key="cursor" r={4.5} fill={palette.claim} style={{ filter: 'drop-shadow(0 0 6px rgba(167,139,250,.9))' }} initial={false} animate={{ cx: p.pts.map(q => q[0]), cy: p.pts.map(q => q[1]) }} transition={{ duration: 4.2, repeat: Infinity, repeatDelay: 1.2, ease: 'linear' }} />}
    <motion.circle key={'c' + replayKey} cx={p.last[0]} cy={p.last[1]} r={2.6} fill={color} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.9, type: 'spring', stiffness: 400, damping: 15 }} />
  </svg>
}
