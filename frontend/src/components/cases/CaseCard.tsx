'use client'
import Link from 'next/link'
import { useState } from 'react'
import { motion } from '@/components/motion'
import { Badge, Skeleton, Stamp } from '@/components/ui'
import { Sparkline } from '@/components/ui/Sparkline'
import { caseKind, caseVariant, type CaseSummary } from '@/lib/cases'
import { fmtWhen } from '@/lib/fmt'
import type { Incident } from '@/lib/api'
import { palette } from '@/lib/theme'

const MAX_CHIPS = 4
/** Story card for one case: symptom as title, affected services, when, a sparkline and the latest outcome stamp. */
export function CaseCard({ incident, summary, featured }: { incident: Incident; summary?: CaseSummary; featured?: boolean }) {
  const [replay, setReplay] = useState(0)
  const kind = caseKind(incident)
  const o = summary?.outcome
  const chips = summary?.services ?? []
  return <motion.div whileHover={{ y: -4 }} transition={{ duration: 0.25 }} onHoverStart={() => setReplay(r => r + 1)} className="h-full">
    <Link href={`/case/${encodeURIComponent(incident.id)}`} data-featured={featured || undefined}
      className={'group relative flex h-full flex-col gap-4 overflow-hidden rounded-2xl border bg-surface-1 p-5 text-fg no-underline shadow-edge transition-colors hover:border-proof/50 hover:no-underline ' + (featured ? 'border-proof/40' : 'border-hairline')}>
      {featured && <motion.span aria-hidden className="pointer-events-none absolute inset-0 rounded-2xl" style={{ boxShadow: `inset 0 0 0 1px ${palette.proof}` }}
        animate={{ opacity: [0.25, 0.75, 0.25] }} transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }} />}
      <div className="flex items-start justify-between gap-3">
        <Badge tone={kind === 'real' ? 'proof' : 'neutral'}>{kind === 'real' ? 'Real AWS data' : kind === 'training' ? 'Training case' : 'Imported data'}</Badge>
        {featured && <span className="text-xs uppercase tracking-[.16em] text-proof">Featured</span>}
      </div>
      <motion.h3 layoutId={`case-title-${incident.id}`} className="font-display text-[28px] leading-[1.1] text-fg">{summary?.symptom ?? incident.title}</motion.h3>
      {kind === 'real' && caseVariant(incident) && <div className="-mt-2 text-[13px] text-fg-3">{caseVariant(incident)}</div>}
      {summary ? <div className="flex flex-wrap gap-1.5">
        {chips.slice(0, MAX_CHIPS).map(s => <span key={s} className="max-w-full truncate rounded-md border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-xs text-fg-2">{s}</span>)}
        {chips.length > MAX_CHIPS && <span className="px-1 py-0.5 text-xs text-fg-3">and {chips.length - MAX_CHIPS} more</span>}
        {summary.componentCount != null && summary.componentCount > chips.length && <span className="px-1 py-0.5 text-xs text-fg-3">among {summary.componentCount} components</span>}
      </div> : <Skeleton className="h-6 w-2/3" />}
      <div className="mt-auto flex items-end justify-between gap-3 pt-2">
        <div className="min-w-0">
          <div className="text-[13px] text-fg-2">{summary ? fmtWhen(summary.start) : <Skeleton className="h-4 w-36" />}</div>
          <div className="mt-2">{summary ? <Sparkline values={summary.signal.values} replayKey={replay} ariaLabel={`Signal: ${summary.signal.label}`} /> : <Skeleton className="h-10 w-40" />}</div>
        </div>
        <div className="shrink-0 pb-1">{o ? (o.kind === 'pending'
          ? <span className="text-[13px] text-fg-3">Not yet investigated</span>
          : <Stamp kind={o.kind} size="sm">{o.label}</Stamp>) : <Skeleton className="h-7 w-24" />}</div>
      </div>
    </Link>
  </motion.div>
}
