'use client'
import { useMemo } from 'react'
import { AnimatePresence, DrawLine, motion, useReducedMotion } from '@/components/motion'
import { useElementWidth } from '@/components/ui/Chart'
import { prettyComponent } from '@/lib/cases'
import { fmtClock } from '@/lib/fmt'
import type { Story } from '@/lib/investigation'
import { dur, ease, palette } from '@/lib/theme'
import type { G } from './ComponentGraph'
const NODE_W = 150, NODE_H = 42, ROW_H = 58, PAD_X = 16, PAD_TOP = 18
/** Splits a name into at most two lines on word breaks; a single very long word keeps both ends. The full name is always in the tooltip. */
export function wrapName(text: string, per = 17): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if (!cur) cur = w
    else if ((cur + ' ' + w).length <= per) cur += ' ' + w
    else { lines.push(cur); cur = w }
  }
  if (cur) lines.push(cur)
  const fit = (l: string) => (l.length > per ? `${l.slice(0, Math.ceil((per - 1) * 0.6))}…${l.slice(l.length - Math.floor((per - 1) * 0.4))}` : l)
  if (lines.length <= 2) return lines.map(fit)
  return [fit(lines[0]), fit(lines.slice(1).join(' '))]
}
/** Hops from the symptom service along every known connection (either direction). Components with no known path get the largest distance, so they sit in the last column. */
function hops(nodes: string[], edges: [string, string][], symptom: string | null): Map<string, number> {
  const adj = new Map<string, string[]>()
  edges.forEach(([a, b]) => { (adj.get(a) ?? adj.set(a, []).get(a)!).push(b); (adj.get(b) ?? adj.set(b, []).get(b)!).push(a) })
  const dist = new Map<string, number>()
  if (symptom) { dist.set(symptom, 0); const q = [symptom]; while (q.length) { const n = q.shift()!; for (const m of adj.get(n) ?? []) if (!dist.has(m)) { dist.set(m, (dist.get(n) ?? 0) + 1); q.push(m) } } }
  const reached = nodes.filter(n => dist.has(n))
  const levels = [...new Set(reached.map(n => dist.get(n)!))].sort((x, y) => x - y)
  const column = new Map(levels.map((d, i) => [d, i]))
  const out = new Map<string, number>()
  nodes.forEach(n => out.set(n, dist.has(n) ? column.get(dist.get(n)!)! : levels.length))
  return out
}
/** Where each component goes on the map: the symptom service on the left, then columns by distance from it, spread across the whole width. Fixed for the whole run, so a component appears where it will stay. */
export function layoutMap(nodes: string[], edges: [string, string][], width: number, symptom: string | null, allEdges: [string, string][] = edges): { pos: Map<string, { x: number; y: number }>; height: number } {
  const pos = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return { pos, height: 120 }
  const connected = allEdges.length > 0 && width >= 520
  if (!connected) {
    const per = Math.max(1, Math.floor((width - PAD_X * 2) / (NODE_W + 14)))
    nodes.forEach((n, i) => pos.set(n, { x: PAD_X + NODE_W / 2 + (i % per) * (NODE_W + 14), y: PAD_TOP + NODE_H / 2 + Math.floor(i / per) * ROW_H }))
    return { pos, height: PAD_TOP * 2 + Math.ceil(nodes.length / per) * ROW_H }
  }
  const col = hops(nodes, allEdges, symptom)
  const maxC = Math.max(0, ...col.values())
  const cols: string[][] = Array.from({ length: maxC + 1 }, () => [])
  nodes.forEach(n => cols[col.get(n) ?? 0].push(n))
  const tallest = Math.max(...cols.map(c => c.length), 1)
  const span = Math.max(0, width - PAD_X * 2 - NODE_W)
  cols.forEach((c, ci) => c.forEach((n, ri) => pos.set(n, { x: PAD_X + NODE_W / 2 + (maxC === 0 ? 0 : (ci * span) / maxC), y: PAD_TOP + NODE_H / 2 + ri * ROW_H + ((tallest - c.length) * ROW_H) / 2 })))
  return { pos, height: PAD_TOP * 2 + tallest * ROW_H }
}
const STYLE = {
  changed: { box: 'fill-warning-container stroke-warning', text: 'fill-on-warning-container' },
  normal: { box: 'fill-success-container stroke-success', text: 'fill-on-success-container' },
  opened: { box: 'fill-surface-container-high stroke-outline', text: 'fill-on-surface' },
} as const
/** The service map: the symptom service and only the components the agent has opened so far. Pulsing is where it is looking now. */
export function InvestigationMap({ nodes, graphEdges, layoutFollowed, story, symptom, looking, highlight, hidden, unopened = [] }: {
  nodes: string[]; graphEdges: G['edges']; /** every connection the whole run followed: the layout uses it, so nothing moves while the run plays */ layoutFollowed: [string, string][]; story: Story; symptom: string | null; looking: Set<string>; highlight: string | null; hidden: number; unopened?: string[]
}) {
  const reduce = useReducedMotion()
  const { ref, width } = useElementWidth<HTMLDivElement>(640)
  const wraps = useMemo(() => new Map(nodes.map(n => [n, wrapName(prettyComponent(n))])), [nodes])
  const edges = useMemo(() => {
    const set = new Set(nodes)
    const seen = new Set<string>()
    const out: [string, string][] = []
    ;[...graphEdges, ...layoutFollowed].forEach(([a, b]) => { const k = `${a}>${b}`; if (set.has(a) && set.has(b) && a !== b && !seen.has(k)) { seen.add(k); out.push([a, b]) } })
    return out
  }, [nodes, graphEdges, layoutFollowed])
  const { pos: at, height } = useMemo(() => layoutMap(nodes, edges, width, symptom, [...graphEdges, ...layoutFollowed]), [nodes, edges, width, symptom, graphEdges, layoutFollowed])
  const followed = useMemo(() => new Set(story.followed.map(([a, b]) => `${a}>${b}`)), [story.followed])
  const open = (n: string) => story.opened.has(n)
  // the picture is as tall as the components opened so far, so there is no empty space below a map that has only just begun; it grows as the run opens more
  const used = Math.max(96, ...nodes.filter(open).map(n => (at.get(n)?.y ?? 0) + NODE_H / 2 + PAD_TOP + 6))
  return <div ref={ref} className="w-full">
    <div style={{ height: Math.min(height, used), transition: reduce ? undefined : `height ${dur.medium3}s cubic-bezier(0.05, 0.7, 0.1, 1)` }} className="overflow-hidden">
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Map of the components the agent has opened so far">
      {edges.map(([a, b]) => {
        const p = at.get(a), q = at.get(b)
        if (!p || !q || !open(a) || !open(b)) return null
        const hot = followed.has(`${a}>${b}`)
        const same = Math.abs(p.x - q.x) < 4
        const d = same ? `M${p.x + NODE_W / 2},${p.y} C${p.x + NODE_W / 2 + 36},${p.y} ${q.x + NODE_W / 2 + 36},${q.y} ${q.x + NODE_W / 2},${q.y}`
          : `M${p.x + NODE_W / 2},${p.y} C${(p.x + q.x) / 2},${p.y} ${(p.x + q.x) / 2},${q.y} ${q.x - NODE_W / 2},${q.y}`
        return <DrawLine key={`${a}>${b}>${hot ? 'f' : 'g'}`} d={d} stroke={hot ? palette.proof : palette.hairline} strokeWidth={hot ? 2.4 : 1.2} opacity={hot ? 1 : 0.6} duration={reduce ? 0 : 0.7} />
      })}
      <AnimatePresence>
        {nodes.filter(open).map(n => {
          const p = at.get(n); if (!p) return null
          const o = story.opened.get(n)!
          const st = STYLE[o.status]
          const now = looking.has(n)
          const top = highlight === n
          return <motion.g key={n} initial={reduce ? false : { opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
            <title>{prettyComponent(n)}{n === symptom ? ' (where the alert fired)' : ''}</title>
            {now && !reduce && <motion.rect x={p.x - NODE_W / 2} y={p.y - NODE_H / 2} width={NODE_W} height={NODE_H} rx={NODE_H / 2} className="fill-none stroke-primary" strokeWidth={2.5}
              animate={{ opacity: [0.9, 0], scale: [1, 1.22] }} transition={{ duration: 1.3, repeat: Infinity, ease: 'easeOut' }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />}
            <rect x={p.x - NODE_W / 2} y={p.y - NODE_H / 2} width={NODE_W} height={NODE_H} rx={NODE_H / 2} className={`${st.box} ${top ? '!stroke-error' : n === symptom ? '!stroke-primary' : ''}`} strokeWidth={top ? 3.5 : n === symptom || now ? 2.5 : 1.5} />
            {(wraps.get(n) ?? []).map((line, li, arr) => <text key={li} x={p.x} y={p.y + 4 + (li - (arr.length - 1) / 2) * 14} textAnchor="middle" className={`${st.text} text-label-m`}>{line}</text>)}
            {n === symptom && <text x={p.x} y={p.y - NODE_H / 2 - 4} textAnchor="middle" className="fill-primary text-label-s">alert here</text>}
          </motion.g>
        })}
      </AnimatePresence>
    </svg>
    </div>
    {hidden > 0 && <details className="mt-2 text-label-m text-on-surface-variant">
      <summary className="inline-flex h-8 cursor-pointer items-center rounded-full border border-dashed border-outline-variant px-4" aria-label={`${hidden} components not opened`}>+{hidden} not opened</summary>
      <p className="m-0 mt-2 max-w-[60ch]">The agent has a fixed number of lookups and chooses what to read. It never looked at {unopened.length > 0 ? 'these' : 'these components'}, so nothing is claimed about them{unopened.length > 0 ? ':' : '.'}</p>
      {unopened.length > 0 && <ul className="m-0 mt-1 flex list-none flex-wrap gap-1 p-0">{unopened.map(n => <li key={n} className="rounded-sm border border-outline-variant px-2 py-0.5 text-label-s" title={n}>{prettyComponent(n)}</li>)}</ul>}</details>}
  </div>
}
// ---------------------------------------------------------------- the timeline strip
/** The incident window with the alert marked and a dot for every moment the agent has read from. The playhead sits on what it read in the current step. */
export function TimelineStrip({ times, readTimes, nowTimes, alertMs }: { times: number[]; readTimes: number[]; nowTimes: number[]; alertMs: number | null }) {
  const reduce = useReducedMotion()
  const { ref, width } = useElementWidth<HTMLDivElement>(640)
  const all = [...times, ...(alertMs != null ? [alertMs] : [])]
  if (all.length === 0) return null
  const lo = Math.min(...all), hi = Math.max(...all)
  const span = Math.max(hi - lo, 60_000), pad = span * 0.04
  const x = (t: number) => 12 + ((t - (lo - pad)) / (span + pad * 2)) * (width - 24)
  const iso = (t: number) => new Date(t).toISOString()
  const head = nowTimes.length ? nowTimes.reduce((a, b) => a + b, 0) / nowTimes.length : null
  const uniq = (l: number[]) => [...new Set(l)]
  return <div ref={ref} className="w-full">
    <svg width={width} height={58} viewBox={`0 0 ${width} 58`} role="img" aria-label="Timeline of the incident with the moments the agent has read from">
      <line x1={12} x2={width - 12} y1={30} y2={30} className="stroke-outline-variant" strokeWidth={2} />
      {uniq(readTimes).map(t => <circle key={t} cx={x(t)} cy={30} r={4} className="fill-primary" opacity={0.55} />)}
      {uniq(nowTimes).map(t => <motion.circle key={`n${t}`} cx={x(t)} cy={30} r={6.5} className="fill-primary" initial={reduce ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />)}
      {alertMs != null && <g><line x1={x(alertMs)} x2={x(alertMs)} y1={8} y2={44} className="stroke-error" strokeWidth={2} /><text x={x(alertMs)} y={56} textAnchor="middle" className="fill-error text-label-s">alert {fmtClock(iso(alertMs))}</text></g>}
      {head != null && <motion.path d={`M0,0 L-6,-9 L6,-9 Z`} className="fill-tertiary" initial={false} animate={{ x: x(head), y: 22 }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 140, damping: 20 }} />}
      <text x={12} y={14} className="fill-on-surface-variant text-label-s">{fmtClock(iso(lo))}</text>
      <text x={width - 12} y={14} textAnchor="end" className="fill-on-surface-variant text-label-s">{fmtClock(iso(hi))} UTC</text>
    </svg>
  </div>
}
export function MapLegend() {
  const dot = (cls: string) => <i className={`inline-block size-3 rounded-full border ${cls}`} />
  return <ul className="m-0 mt-auto flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 pt-2 text-label-m text-on-surface-variant" aria-label="How to read the map">
    <li className="flex items-center gap-1.5"><i className="inline-block size-3 animate-pulse rounded-full border-2 border-primary motion-reduce:animate-none" />Pulsing = looking now</li>
    <li className="flex items-center gap-1.5">{dot('border-warning bg-warning-container')}Amber = changed a lot</li>
    <li className="flex items-center gap-1.5">{dot('border-success bg-success-container')}Green = looks normal</li>
    <li className="flex items-center gap-1.5">{dot('border-outline bg-surface-container-high')}Grey = opened, not measured</li>
    <li className="flex items-center gap-1.5"><i className="inline-block h-0.5 w-4 bg-primary" />Line = connection followed</li>
  </ul>
}
