'use client'
import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, DrawLine, motion, useInView, useReducedMotion } from '@/components/motion'
import { Button, Chip, Select, Tooltip, cx } from '@/components/ui'
import { useElementWidth } from '@/components/ui/Chart'
import { Icon } from '@/components/ui/icons'
import type { Incident } from '@/lib/api'
import { listTitle } from '@/lib/cases'
import { EDGES, FAMILY_WORDS, NODES, NODE_BY_ID, type Family, type MachineNode, type NodeId } from '@/lib/machine'
import { dur, ease, palette } from '@/lib/theme'
import type { CaseFlow } from './useMachine'

const VW = 1200, VH = 450, CARD_W = 164, CARD_H = 112
const cx_ = (n: MachineNode) => 100 + n.col * 200
const cy_ = (n: MachineNode) => (n.row === 0 ? 85 : 365)
const STAGE_MS = 650
const ORDER: NodeId[] = NODES.map(n => n.id)

function edgePath(from: MachineNode, to: MachineNode, loop?: boolean): string {
  const ax = cx_(from), ay = cy_(from), bx = cx_(to), by = cy_(to), hw = CARD_W / 2, hh = CARD_H / 2
  if (loop) return `M${ax},${ay - hh} C${ax},${(ay + by) / 2 - 20} ${bx},${(ay + by) / 2 - 20} ${bx},${by + hh}`
  if (ay === by) return bx > ax ? `M${ax + hw},${ay} L${bx - hw},${by}` : `M${ax - hw},${ay} L${bx + hw},${by}`
  return `M${ax},${ay + hh} L${bx},${by - hh}`
}

/** Small triangle at the end of an edge, pointing along its last direction. */
function arrowAt(from: MachineNode, to: MachineNode, loop?: boolean): string {
  const hw = CARD_W / 2, hh = CARD_H / 2, bx = cx_(to), by = cy_(to), ax = cx_(from), ay = cy_(from)
  let ex: number, ey: number, dx: number, dy: number
  if (loop) { ex = bx; ey = by + hh; dx = 0; dy = -1 }
  else if (ay === by) { dx = bx > ax ? 1 : -1; dy = 0; ex = bx - dx * hw; ey = by }
  else { dx = 0; dy = 1; ex = bx; ey = by - hh }
  const px = -dy, py = dx, L = 11, W = 6
  return `M${ex},${ey} L${ex - dx * L + px * W},${ey - dy * L + py * W} L${ex - dx * L - px * W},${ey - dy * L - py * W} Z`
}
function NodeBody({ node, stat, lit, wide }: { node: MachineNode; stat: string; lit: boolean; wide: boolean }) {
  const reduce = useReducedMotion()
  return <>
    <span className="flex items-center gap-2"><Icon name={node.icon} size={20} fill={lit} /><span className="text-title-s">{node.title}</span></span>
    <span className={cx('relative block text-label-m', wide ? 'min-h-8' : '', lit ? 'text-current' : 'text-on-surface-variant')}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={stat} className="block" initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, y: -6 }} transition={{ duration: dur.short4, ease: ease.standard }}>{stat}</motion.span>
      </AnimatePresence></span>
    {!wide && <span className="block text-body-s opacity-80">{node.what}</span>}
  </>
}
const nodeTone = (family: Family, lit: boolean, current: boolean) => cx(
  'state-layer flex w-full flex-col gap-1 rounded-md border p-3 text-left transition-colors duration-300',
  lit ? cx(FAMILY_WORDS[family].container, 'border-transparent') : 'border-outline-variant bg-surface text-on-surface',
  current && 'ring-2 ring-primary')

export function Machine({ incidents, caseId, onCase, idle, flow, onOpen }: {
  incidents: Incident[]; caseId: string; onCase: (id: string) => void; idle: Record<NodeId, string>; flow: CaseFlow; onOpen: (id: NodeId) => void
}) {
  const reduce = useReducedMotion()
  const { ref, width } = useElementWidth<HTMLDivElement>(1200)
  const wide = width >= 960
  const scale = width / VW
  const stage = useStageRunner(flow, caseId, reduce ?? false)
  const inView = useInView(ref, { once: true, amount: 0.2 })
  const options = useMemo(() => incidents.map(i => <option key={i.id} value={i.id}>{listTitle(i)}</option>), [incidents])
  const litAt = (id: NodeId) => stage.index >= ORDER.indexOf(id) && flow.status === 'ready' && stage.index >= 0
  const statOf = (id: NodeId) => (litAt(id) ? flow.values[id] ?? idle[id] : idle[id])
  const tokenNode = stage.index >= 0 && stage.index < ORDER.length ? NODE_BY_ID[ORDER[stage.index]] : stage.index === ORDER.length ? NODE_BY_ID.investigator : null
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Select label="Case" aria-label="Case to send through the machine" value={caseId} onChange={e => onCase(e.target.value)} className="w-full max-w-md min-[600px]:w-96">{options}</Select>
      <Button variant="tonal" icon={<Icon name="play_arrow" size={18} />} disabled={flow.status !== 'ready'} onClick={stage.restart}>{stage.index < 0 ? 'Send it through' : 'Send it through again'}</Button>
      <span className="text-label-m text-on-surface-variant" aria-live="polite">{flow.status === 'loading' ? 'Reading the saved records…' : flow.status === 'error' ? 'This case could not be read.' : flow.summary?.symptom}</span>
    </div>
    <div className="flex flex-wrap gap-2" aria-label="Legend">{(Object.keys(FAMILY_WORDS) as Family[]).map(f => <Chip key={f} icon={<i className={cx('inline-block size-3 rounded-full', FAMILY_WORDS[f].dot)} />}>{FAMILY_WORDS[f].label}</Chip>)}</div>
    <div ref={ref} className="w-full">
      {wide ? <div className="relative w-full" style={{ height: VH * scale }}>
        <svg viewBox={`0 0 ${VW} ${VH}`} className="absolute inset-0 size-full overflow-visible" aria-hidden>
          {EDGES.map((e, i) => { const f = NODE_BY_ID[e.from], t = NODE_BY_ID[e.to], d = edgePath(f, t, e.loop); const on = stage.index > ORDER.indexOf(e.from) && flow.status === 'ready'
            const colour = on ? palette.proof : e.loop ? palette.secondary : palette.outline
            return <g key={e.from + e.to}>
              {inView && (e.loop
                ? <motion.path d={d} fill="none" stroke={colour} strokeWidth={2} strokeDasharray="7 7" strokeLinecap="round" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 + i * 0.07, duration: dur.long2 }} />
                : <DrawLine d={d} stroke={colour} strokeWidth={on ? 3 : 2} delay={0.1 + i * 0.07} duration={dur.long2} />)}
              {inView && <motion.path d={arrowAt(f, t, e.loop)} fill={colour} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 + i * 0.07 }} />}
              {!reduce && inView && [0, 1].map(k => <circle key={k} r={3.5} fill={colour} opacity={0.75}><animateMotion dur={e.loop ? '5s' : '3.4s'} begin={`${k * 1.7 + i * 0.25}s`} repeatCount="indefinite" path={d} /></circle>)}
            </g> })}
          {tokenNode && <motion.g initial={false} animate={{ x: cx_(tokenNode), y: cy_(tokenNode) - CARD_H / 2 - 14 }} transition={{ duration: reduce ? 0 : STAGE_MS / 1000 * 0.85, ease: ease.emphasized }}>
            <circle r={13} fill={palette.claim} opacity={0.25} /><circle r={7} fill={palette.claim} /><circle r={2.5} fill={palette.bg} /></motion.g>}
        </svg>
        <div className="pointer-events-none absolute text-label-m text-on-surface-variant" style={{ left: (300 / VW) * width, top: ((225 - 10) / VH) * (VH * scale), transform: 'translateX(-100%)' }}>The better version goes back to work</div>
        {NODES.map((n, i) => <motion.div key={n.id} className="absolute" style={{ left: `${(cx_(n) / VW) * 100}%`, top: `${(cy_(n) / VH) * 100}%`, width: `${(CARD_W / VW) * 100}%`, x: '-50%', y: '-50%' }}
          initial={reduce ? false : { opacity: 0, scale: 0.9 }} animate={inView || reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.9 }} transition={{ delay: i * 0.05, duration: dur.medium3, ease: ease.decelerate }}>
          <Tooltip content={`${n.what} (${FAMILY_WORDS[n.family].label})`} className="block w-full">
            <button type="button" aria-label={`${n.title}: ${statOf(n.id)}. Open details`} onClick={() => onOpen(n.id)} className={nodeTone(n.family, litAt(n.id), tokenNode?.id === n.id)}>
              <NodeBody node={n} stat={statOf(n.id)} lit={litAt(n.id)} wide /></button></Tooltip>
        </motion.div>)}
        <div className="absolute flex items-center gap-2 rounded-md bg-surface-container-low px-3 py-2 text-label-m text-on-surface-variant" style={{ left: `${(100 / VW) * 100}%`, top: `${(365 / VH) * 100}%`, transform: 'translate(-50%,-50%)', width: `${(CARD_W / VW) * 100}%` }}>
          <Icon name="touch_app" size={18} />Select any part to open it</div>
      </div> : <ol className="m-0 list-none p-0" aria-label="The machine, step by step">
        {NODES.map((n, i) => <li key={n.id}>
          {i > 0 && <div className="ml-6 h-6 w-0.5 overflow-hidden bg-outline-variant" aria-hidden>{!reduce && <motion.div className="h-3 w-full bg-primary" animate={{ y: [-12, 24] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'linear', delay: i * 0.12 }} />}</div>}
          <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.3 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}>
            <button type="button" onClick={() => onOpen(n.id)} className={nodeTone(n.family, litAt(n.id), tokenNode?.id === n.id)} aria-label={`${n.title}: ${statOf(n.id)}. Open details`}>
              <NodeBody node={n} stat={statOf(n.id)} lit={litAt(n.id)} wide={false} /></button></motion.div>
        </li>)}
        <li className="mt-3"><Chip icon={<Icon name="replay" size={18} />}>The better version goes back to the Investigator</Chip></li>
      </ol>}
    </div>
  </div>
}

/** Steps a token through the parts, one per STAGE_MS. It restarts when the case changes and the records are ready. */
function useStageRunner(flow: CaseFlow, caseId: string, reduce: boolean) {
  const [index, setIndex] = useState(-1)
  const [run, setRun] = useState(0)
  useEffect(() => { setIndex(-1) }, [caseId])
  useEffect(() => {
    if (flow.status !== 'ready') return
    if (reduce) { setIndex(ORDER.length); return }
    setIndex(0)
    let i = 0
    const t = window.setInterval(() => { i += 1; setIndex(i); if (i >= ORDER.length) window.clearInterval(t) }, STAGE_MS)
    return () => window.clearInterval(t)
  }, [flow.status, caseId, run, reduce])
  return { index, restart: () => setRun(r => r + 1) }
}
