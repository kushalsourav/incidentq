'use client'
import { useEffect, useState } from 'react'
import { Button, Chip, Dialog, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api } from '@/lib/api'
export type Sample = { key: string; id: string; dataset: string; title: string; source: string; shows: string; answer: 'known' | 'none'; available: boolean; reason: string | null; last_run: { run_id: string; at: string; version: string | null; incident_id: string; outcome: string | null } | null }
export const loadSamples = () => api<{ items: Sample[] }>('/api/samples').then(r => r.items)
/** Six sample incidents from different sources. Each one shows a different part of the product. */
export function SamplePicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (s: Sample) => void }) {
  const [items, setItems] = useState<Sample[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { if (open && !items) loadSamples().then(setItems).catch(() => setFailed(true)) }, [open, items])
  return <Dialog open={open} onClose={onClose} title="Pick a sample incident" icon={<Icon name="smart_display" size={24} />} actions={<Button variant="text" onClick={onClose}>Close</Button>}>
    <div className="flex flex-col gap-3">
      <p className="m-0 text-body-m text-on-surface-variant">Each one is a real or published incident. The agent investigates it as it streams in, and the referee checks the answer. It takes a minute or two.</p>
      {failed && <p className="m-0 text-body-m text-error" role="alert">The samples could not be loaded. Try again in a moment.</p>}
      {!items && !failed && <Skeleton className="h-40 w-full" />}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">{(items ?? []).map(s => <li key={s.key}>
        <button type="button" disabled={!s.available} onClick={() => onPick(s)} className="state-layer flex w-full flex-col gap-1 rounded-md border border-outline-variant bg-surface p-3 text-left disabled:cursor-not-allowed disabled:opacity-50">
          <span className="text-title-s text-on-surface">{s.title}</span>
          <span className="flex flex-wrap items-center gap-2"><Chip>{s.source}</Chip>{s.answer === 'none' && <Chip>No answer key</Chip>}{!s.available && <Chip>{s.reason ?? 'Not available'}</Chip>}</span>
          <span className="text-body-m text-on-surface-variant">{s.shows}</span>
        </button></li>)}</ul>
    </div>
  </Dialog>
}
