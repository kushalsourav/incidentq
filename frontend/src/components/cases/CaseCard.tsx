'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { motion } from '@/components/motion'
import { Button, Divider, Skeleton, Verdict, cx } from '@/components/ui'
import { Sparkline } from '@/components/ui/Sparkline'
import { caseKind, caseVariant, type CaseSummary } from '@/lib/cases'
import { fmtDate } from '@/lib/fmt'
import type { Incident } from '@/lib/api'

/**
 * Elevated case card. Anatomy, always in this order: overline, title (max 2 lines), meta, signal, divider, footer with the outcome on the
 * left and "Open" on the right. `featured` cards loop a replay of their signal.
 */
export function CaseCard({ incident, summary, featured }: { incident: Incident; summary?: CaseSummary; featured?: boolean }) {
  const [replay, setReplay] = useState(0)
  useEffect(() => { if (!featured) return; const t = window.setInterval(() => setReplay(r => r + 1), 6000); return () => window.clearInterval(t) }, [featured])
  const kind = caseKind(incident)
  const o = summary?.outcome
  const overline = kind === 'real' ? ['Real AWS data', caseVariant(incident).split(',')[0]].filter(Boolean).join(' · ') : kind === 'training' ? 'Training case' : incident.source_kind === 'public-report' ? 'Public outage' : 'Your own system'
  const meta = summary ? [fmtDate(summary.start), summary.componentCount != null ? `${summary.componentCount} components` : summary.services.length ? `${summary.services.length} services` : ''].filter(Boolean).join(' · ') : ''
  return <Link href={`/case/${encodeURIComponent(incident.id)}`} data-featured={featured || undefined} className="block h-full text-on-surface no-underline hover:no-underline">
    <motion.article whileHover={{ y: -2 }} transition={{ duration: 0.2 }} onHoverStart={() => !featured && setReplay(r => r + 1)}
      className={cx('state-layer flex h-full flex-col rounded-md bg-surface-container-low p-4 elev-1 transition-shadow duration-200 hover:elev-2')}>
      <div className="text-label-m text-on-surface-variant">{overline}</div>
      <motion.h3 layoutId={`case-title-${incident.id}`} className="m-0 mt-1 line-clamp-2 min-h-12 text-title-m text-on-surface">{summary?.symptom ?? incident.title}</motion.h3>
      <div className="mt-1 text-body-s text-on-surface-variant">{summary ? meta : <Skeleton className="h-4 w-40" />}</div>
      <div className="mt-4 h-14">{summary ? <Sparkline values={summary.signal.values} width={320} height={56} fluid replayKey={replay} loop={featured} ariaLabel={`Signal: ${summary.signal.label}`} /> : <Skeleton className="h-14 w-full" />}</div>
      <Divider className="my-4" />
      <div className="mt-auto flex min-h-8 items-center justify-between gap-2">
        {o ? (o.kind === 'pending' ? <span className="text-label-l text-on-surface-variant">Not investigated</span> : <Verdict kind={o.kind} delay={0.1}>{o.label}</Verdict>) : <Skeleton className="h-8 w-28" />}
        <span className="text-label-l text-primary" aria-hidden><Button variant="text" tabIndex={-1} className="pointer-events-none">Open</Button></span>
      </div>
    </motion.article>
  </Link>
}
