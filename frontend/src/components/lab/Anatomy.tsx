'use client'
import { useRef } from 'react'
import { motion, useInView, useReducedMotion } from '@/components/motion'
import { Chip, cx } from '@/components/ui'
import { useElementWidth } from '@/components/ui/Chart'
import { Icon } from '@/components/ui/icons'
import { FAMILY_WORDS, type Family } from '@/lib/machine'
import { dur, ease, palette } from '@/lib/theme'

type Part = { id: string; title: string; tech: string; icon: string; family: Family; x: number; y: number }
type Seam = { from: string; to: string; label: string; curve?: number }
const VW = 1200, VH = 500, CW = 172, CH = 96
/** The parts of the product, each a different kind of technology. Positions are on a 1200 by 470 canvas. */
export const PARTS: Part[] = [
  { id: 'petshop', title: 'PetShop dataset', tech: 'Public research data, real AWS metrics', icon: 'dataset', family: 'data', x: 100, y: 60 },
  { id: 'training', title: 'Training cases', tech: 'Synthetic, with known causes', icon: 'school', family: 'data', x: 100, y: 200 },
  { id: 'imports', title: 'Your own logs', tech: 'Imported files, no known cause', icon: 'upload_file', family: 'data', x: 100, y: 340 },
  { id: 'store', title: 'Evidence store', tech: 'SQLite, redacted at import', icon: 'database', family: 'data', x: 400, y: 80 },
  { id: 'detector', title: 'Detector', tech: 'Fixed rules, no AI', icon: 'radar', family: 'rules', x: 400, y: 230 },
  { id: 'graph', title: 'Component graph', tech: 'Recorded dependencies', icon: 'account_tree', family: 'data', x: 400, y: 380 },
  { id: 'llm', title: 'Investigator agent', tech: 'Language model with read-only tools', icon: 'psychology', family: 'ai', x: 700, y: 55 },
  { id: 'judge', title: 'Referee', tech: 'Plain code, no AI', icon: 'gavel', family: 'rules', x: 700, y: 175 },
  { id: 'repair', title: 'Repair', tech: 'Rules pick the action, an agent explains it. Simulated', icon: 'build', family: 'rules', x: 700, y: 295 },
  { id: 'improver', title: 'Improver agent', tech: 'Language model; writes only JSON and text drafts', icon: 'build_circle', family: 'ai', x: 700, y: 415 },
  { id: 'validator', title: 'Validator', tech: 'Plain code: shape, safe tools, no labels', icon: 'rule', family: 'rules', x: 1000, y: 415 },
  { id: 'gate', title: 'Gate', tech: 'Rules over benchmark results', icon: 'shield_lock', family: 'rules', x: 1000, y: 175 },
  { id: 'approval', title: 'Human approval', tech: 'A person approves or rejects', icon: 'how_to_reg', family: 'human', x: 1000, y: 55 },
]
export const SEAMS: Seam[] = [
  { from: 'petshop', to: 'store', label: 'Evidence rows' },
  { from: 'training', to: 'store', label: 'Rows. Causes stay hidden' },
  { from: 'imports', to: 'store', label: 'Rows, unlabelled' },
  { from: 'store', to: 'detector', label: 'Anomalies' },
  { from: 'store', to: 'llm', label: 'Tool results, read-only' },
  { from: 'graph', to: 'llm', label: 'Recorded dependencies' },
  { from: 'llm', to: 'judge', label: 'Run record: steps, citations, answer' },
  { from: 'judge', to: 'repair', label: 'Proven cause only' },
  { from: 'repair', to: 'approval', label: 'Risky repairs ask a person' },
  { from: 'judge', to: 'improver', label: 'Failures, development cases only', curve: 120 },
  { from: 'improver', to: 'validator', label: 'Draft files' },
  { from: 'validator', to: 'gate', label: 'Valid version, benchmarked' },
  { from: 'judge', to: 'gate', label: 'Benchmark results' },
  { from: 'gate', to: 'approval', label: 'Asks for approval' },
  { from: 'approval', to: 'llm', label: 'Active version', curve: 0 },
]
const byId = Object.fromEntries(PARTS.map(p => [p.id, p])) as Record<string, Part>

/** Point where the line from a rectangle's centre toward (tx, ty) leaves the rectangle. */
function edgePoint(p: Part, tx: number, ty: number, pad = 4): [number, number] {
  const dx = tx - p.x, dy = ty - p.y
  const k = Math.min((CW / 2 + pad) / Math.max(1e-6, Math.abs(dx)), (CH / 2 + pad) / Math.max(1e-6, Math.abs(dy)))
  return [p.x + dx * k, p.y + dy * k]
}
function seamPath(s: Seam) {
  const a = byId[s.from], b = byId[s.to]
  const [x0, y0] = edgePoint(a, b.x, b.y), [x1, y1] = edgePoint(b, a.x, a.y)
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2
  const nx = -(y1 - y0), ny = x1 - x0, len = Math.hypot(nx, ny) || 1
  const off = s.curve ?? 0
  const cx_ = mx + (nx / len) * off, cy_ = my + (ny / len) * off
  return { d: off ? `M${x0},${y0} Q${cx_},${cy_} ${x1},${y1}` : `M${x0},${y0} L${x1},${y1}`, lx: off ? (mx + cx_) / 2 : mx, ly: off ? (my + cy_) / 2 : my }
}

/** The product as a body of stitched parts: each part is a different technology, each seam is a saved record that crosses between two of them. */
export function Anatomy({ compact = false }: { compact?: boolean }) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const { ref: wref, width } = useElementWidth<HTMLDivElement>(1100)
  const inView = useInView(ref, { once: true, amount: 0.25 })
  const wide = width >= 900
  const scale = width / VW
  return <div ref={ref} className="space-y-3">
    <div ref={wref} className="w-full">
      {wide ? <div className="relative w-full" style={{ height: VH * scale }}>
        <svg viewBox={`0 0 ${VW} ${VH}`} className="absolute inset-0 size-full overflow-visible" aria-hidden>
          {SEAMS.map((s, i) => { const { d } = seamPath(s)
            return <motion.path key={s.from + s.to} d={d} fill="none" stroke={palette.outline} strokeWidth={2} strokeDasharray="9 6" strokeLinecap="round" initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1 } : { opacity: 0 }} transition={{ delay: 0.9 + i * 0.08, duration: dur.long2 }} /> })}
        </svg>
        {SEAMS.map((s, i) => { const { lx, ly } = seamPath(s)
          return <motion.span key={s.from + s.to} className="absolute max-w-[118px] -translate-x-1/2 -translate-y-1/2 rounded-sm bg-surface px-1.5 py-0.5 text-center text-label-s text-on-surface-variant" style={{ left: `${(lx / VW) * 100}%`, top: `${(ly / VH) * 100}%` }}
            initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1 } : { opacity: 0 }} transition={{ delay: 1.2 + i * 0.08, duration: dur.medium2 }}>{s.label}</motion.span> })}
        {PARTS.map((p, i) => <motion.div key={p.id} className="absolute" style={{ left: `${(p.x / VW) * 100}%`, top: `${(p.y / VH) * 100}%`, width: `${(CW / VW) * 100}%`, x: '-50%', y: '-50%' }}
          initial={reduce ? false : { opacity: 0, scale: 0.8, y: '-30%' }} animate={inView || reduce ? { opacity: 1, scale: 1, y: '-50%' } : { opacity: 0 }} transition={{ delay: i * 0.09, duration: dur.long1, ease: ease.emphasized }}>
          <div className={cx('flex flex-col gap-0.5 rounded-md p-3', FAMILY_WORDS[p.family].container)}>
            <span className="flex items-center gap-2 text-title-s"><Icon name={p.icon} size={20} fill />{p.title}</span>
            <span className="text-label-m opacity-90">{p.tech}</span></div></motion.div>)}
      </div> : <div className="space-y-2">
        <ul className="m-0 grid list-none gap-2 p-0 min-[600px]:grid-cols-2">{PARTS.map(p => <li key={p.id} className={cx('rounded-md p-3', FAMILY_WORDS[p.family].container)}>
          <span className="flex items-center gap-2 text-title-s"><Icon name={p.icon} size={20} fill />{p.title}</span><span className="text-label-m opacity-90">{p.tech}</span></li>)}</ul>
        <ul className="m-0 list-none space-y-1 p-0 text-body-s text-on-surface-variant" aria-label="What passes between the parts">{SEAMS.map(s => <li key={s.from + s.to} className="flex items-start gap-2"><Icon name="more_horiz" size={16} className="mt-0.5" /><span><b className="font-medium text-on-surface">{byId[s.from].title}</b> to <b className="font-medium text-on-surface">{byId[s.to].title}</b>: {s.label}</span></li>)}</ul></div>}
    </div>
    <div className="flex flex-wrap items-center gap-2">{(Object.keys(FAMILY_WORDS) as Family[]).map(f => <Chip key={f} icon={<i className={cx('inline-block size-3 rounded-full', FAMILY_WORDS[f].dot)} />}>{FAMILY_WORDS[f].label}</Chip>)}
      <span className="text-body-m text-on-surface">Each part checks or feeds another. None of them is trusted alone.</span></div>
    {!compact && <p className="m-0 text-label-m text-on-surface-variant">Dashed lines are the seams. Each one is a saved record, so any hand-over can be inspected afterwards.</p>}
  </div>
}
