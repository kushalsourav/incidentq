'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { motion } from '@/components/motion'
import { Badge, Skeleton, Stamp } from '@/components/ui'
import { Sparkline } from '@/components/ui/Sparkline'
import { caseKind, caseVariant, type CaseSummary } from '@/lib/cases'
import { fmtWhen } from '@/lib/fmt'
import type { Incident } from '@/lib/api'
import { palette } from '@/lib/theme'

const MAX_CHIPS = 4
/**
 * Story card for one case. Layout, top to bottom: kind badge, symptom title, the signal, then a footer with the date on the left and the
 * outcome stamp in its own area on the right, so the stamp never sits on the signal. `hero` makes it larger, with a looping replay preview.
 */
export function CaseCard({ incident, summary, featured, hero }: { incident: Incident; summary?: CaseSummary; featured?: boolean; hero?: boolean }) {
  const [replay, setReplay] = useState(0)
  useEffect(() => { if (!hero) return; const t = window.setInterval(() => setReplay(r => r + 1), 6000); return () => window.clearInterval(t) }, [hero])
  const kind = caseKind(incident)
  const o = summary?.outcome
  const chips = summary?.services ?? []
  return <motion.div whileHover={{ y: -4 }} transition={{ duration: 0.25 }} onHoverStart={() => !hero && setReplay(r => r + 1)} className="h-full">
    <Link href={`/case/${encodeURIComponent(incident.id)}`} data-featured={featured || undefined}
      className={'group relative flex h-full flex-col gap-3 overflow-hidden rounded-2xl border bg-surface-1 text-fg no-underline shadow-edge transition-colors hover:border-proof/50 hover:no-underline ' + (hero ? 'p-6' : 'p-5') + (featured ? ' border-proof/40' : ' border-hairline')}>
      {featured && <motion.span aria-hidden className="pointer-events-none absolute inset-0 rounded-2xl" style={{ boxShadow: `inset 0 0 0 1px ${palette.proof}` }}
        animate={{ opacity: [0.25, 0.75, 0.25] }} transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }} />}
      <div className="flex items-start justify-between gap-3">
        <Badge tone={kind === 'real' ? 'proof' : 'neutral'}>{kind === 'real' ? 'Real AWS data' : kind === 'training' ? 'Training case' : 'Imported data'}</Badge>
        {featured && <span className="text-xs uppercase tracking-[.16em] text-proof">Featured</span>}
      </div>
      <motion.h3 layoutId={`case-title-${incident.id}`} className={'font-display leading-[1.12] text-fg ' + (hero ? 'text-[32px]' : 'text-[26px]')}>{summary?.symptom ?? incident.title}</motion.h3>
      {kind === 'real' && caseVariant(incident) && <div className="-mt-1 text-[13px] text-fg-3">{caseVariant(incident)}</div>}
      {summary ? <div className="flex flex-wrap gap-1.5">
        {chips.slice(0, MAX_CHIPS).map(s => <span key={s} className="max-w-full truncate rounded-md border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-xs text-fg-2">{s}</span>)}
        {chips.length > MAX_CHIPS && <span className="px-1 py-0.5 text-xs text-fg-3">and {chips.length - MAX_CHIPS} more</span>}
        {summary.componentCount != null && summary.componentCount > chips.length && <span className="px-1 py-0.5 text-xs text-fg-3">among {summary.componentCount} components</span>}
      </div> : <Skeleton className="h-6 w-2/3" />}
      <div className="mt-auto pt-1">
        {summary ? <Sparkline values={summary.signal.values} width={hero ? 520 : 320} height={hero ? 72 : 44} fluid replayKey={replay} loop={hero} ariaLabel={`Signal: ${summary.signal.label}`} /> : <Skeleton className="h-11 w-full" />}
      </div>
      <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-hairline pt-3">
        <span className="text-[13px] text-fg-2">{summary ? fmtWhen(summary.start) : <Skeleton className="h-4 w-36" />}</span>
        <span className="pr-1">{o ? (o.kind === 'pending' ? <span className="text-[13px] text-fg-3">Not investigated</span> : <Stamp kind={o.kind} size="sm">{o.label}</Stamp>) : <Skeleton className="h-7 w-24" />}</span>
      </div>
    </Link>
  </motion.div>
}
