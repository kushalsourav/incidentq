'use client'
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from '@/components/motion'
import { Footnote, Highlighter } from '@/components/ui'
import { fmtClock } from '@/lib/fmt'
import { useCase } from './CaseContext'

/** A numbered footnote for one evidence row. Hover shows the original log line; click jumps back to the replay stage and pulses it. */
export function EvidenceNote({ id, delay = 0 }: { id: string; delay?: number }) {
  const { replay, run, evidence, ensureEvidence, focusEvidence } = useCase()
  const [open, setOpen] = useState(false)
  const n = replay.footnoteOf.get(id)
  useEffect(() => { if (open) ensureEvidence([id]) }, [open, id, ensureEvidence])
  if (n == null) return null
  const row = evidence[id] ?? replay.stageRows.find(r => r.id === id)
  const rejected = run?.citation_errors?.find(e => e.evidence_id === id)
  const unread = replay.citedUnread.includes(id)
  return <span className="relative inline-block" onMouseLeave={() => setOpen(false)}>
    <Footnote n={n} delay={delay} tone={rejected ? 'danger' : 'proof'} active={open} onHover={on => on && setOpen(true)} onClick={() => focusEvidence(id)} label={`Evidence ${n}: show on the investigation stage`} />
    <AnimatePresence>{open && <motion.span role="tooltip" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.18 }}
      className="absolute left-1/2 top-full z-40 mt-1 block w-[340px] max-w-[80vw] -translate-x-1/2 rounded-xl border border-proof/40 bg-surface-2 p-3 text-left font-sans text-[13px] not-italic shadow-glow-proof">
      {row ? <>
        <span className="mb-1 block font-mono text-xs text-fg-3">{row.service} · {fmtClock(row.ts_utc ?? row.timestamp, true)} UTC</span>
        <Highlighter active className="font-mono text-xs leading-relaxed text-fg">{row.message}</Highlighter></>
        : <span className="text-fg-2">This evidence row could not be found in the case.</span>}
      {rejected && <span className="mt-2 block text-xs text-danger">The citation check rejected this reference: {rejected.reason}</span>}
      {unread && !rejected && <span className="mt-2 block text-xs text-judge">The investigator cited this without opening it in this run.</span>}
      <span className="mt-2 block text-xs text-fg-3">Click to see where it was found.</span>
    </motion.span>}</AnimatePresence>
  </span>
}
