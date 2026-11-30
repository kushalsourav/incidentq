'use client'

import Link from 'next/link'
import { useState } from 'react'
import { api, type Evidence } from '@/lib/api'
import { hrefFor } from '@/lib/nav'

/** A citation: shows the evidence id, and on click loads the stored evidence row from the API. */
export function EvidenceChip({ id, invalidReason }: { id: string; invalidReason?: string }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Evidence | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const toggle = async () => {
    const next = !open
    setOpen(next)
    if (next && !data && !loading) {
      setLoading(true)
      try { setData(await api<Evidence>(`/api/evidence/${encodeURIComponent(id)}`)); setError('') }
      catch (e) { setError(e instanceof Error ? e.message : String(e)) }
      finally { setLoading(false) }
    }
  }

  return <span className="chip-wrap">
    <button type="button" className={'chip' + (invalidReason ? ' bad' : '')} aria-expanded={open} onClick={() => void toggle()} title={invalidReason ? `Invalid citation: ${invalidReason}` : 'Open evidence'}>{id}</button>
    {invalidReason && <small className="chip-note">invalid: {invalidReason.replace(/_/g, ' ')}</small>}
    {open && <span className="chip-card" role="region" aria-label={`Evidence ${id}`}>
      {loading && <em>Loading evidence…</em>}
      {error && <span className="chip-error">Could not load evidence: {error}</span>}
      {data && <>
        <span className="chip-top"><span className={'level ' + data.level.toLowerCase()}>{data.level}</span><b>{data.service}</b><small>{data.ts_utc || data.timestamp || 'No timestamp'}</small></span>
        <span className="chip-msg">{data.message}</span>
        <span className="chip-meta">{data.source_file}:{data.source_line}</span>
        {data.incident_id && <Link href={hrefFor({ screen: 'xray', incidentId: data.incident_id, evidenceId: data.id })}>Show in X-Ray</Link>}
      </>}
    </span>}
  </span>
}

export function ChipList({ ids, invalid }: { ids: string[]; invalid?: Record<string, string> }) {
  if (!ids.length) return <small className="muted">no citations</small>
  return <span className="chips">{ids.map(id => <EvidenceChip key={id} id={id} invalidReason={invalid?.[id]} />)}</span>
}
