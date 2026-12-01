'use client'
import { useEffect, useState } from 'react'
import { Footnote, Quote, RichTooltip } from '@/components/ui'
import { fmtClock } from '@/lib/fmt'
import { useCase } from './CaseContext'

/** A footnote token for one evidence row. A rich tooltip shows the original log line; a click jumps to the replay stage and pulses it. */
export function EvidenceNote({ id }: { id: string; delay?: number }) {
  const { replay, run, evidence, ensureEvidence, focusEvidence } = useCase()
  const [open, setOpen] = useState(false)
  const n = replay.footnoteOf.get(id)
  useEffect(() => { if (open) ensureEvidence([id]) }, [open, id, ensureEvidence])
  if (n == null) return null
  const row = evidence[id] ?? replay.stageRows.find(r => r.id === id)
  const rejected = run?.citation_errors?.find(e => e.evidence_id === id)
  const unread = replay.citedUnread.includes(id)
  return <RichTooltip open={open} onOpenChange={setOpen} title={row ? `${row.service} · ${fmtClock(row.ts_utc ?? row.timestamp, true)} UTC` : 'Evidence'}
    trigger={<Footnote n={n} tone={rejected ? 'error' : 'primary'} active={open} onClick={() => focusEvidence(id)} label={`Evidence ${n}: show on the investigation stage`} />}>
    {row ? <Quote>{row.message}</Quote> : <span>This evidence row could not be found in the case.</span>}
    {rejected && <span className="mt-2 block text-body-s text-error">The citation check rejected this reference: {rejected.reason}</span>}
    {unread && !rejected && <span className="mt-2 block text-body-s text-warning">The investigator cited this without opening it in this run.</span>}
    <span className="mt-2 block text-body-s">Click to see where it was found.</span>
  </RichTooltip>
}
