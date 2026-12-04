'use client'
import { useEffect, useState } from 'react'
import { StaggerList } from '@/components/motion'
import { Button, Card, Chip, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { getCatalog, type Catalog, type CatalogEntry } from '@/lib/catalog'
const DATASET_ICON: Record<string, string> = { petshop: 'storefront', rcaeval: 'hub', loghub: 'dns', example: 'school' }
/** The six samples, grouped by the dataset they come from. Each dataset says what it is, what kind of data it holds, its licence and how many incidents it gives. */
export function SampleGroups({ onRun, busy, readOnly, selected }: { onRun: (e: CatalogEntry) => void; busy: boolean; readOnly: boolean; selected?: string }) {
  const [cat, setCat] = useState<Catalog | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { getCatalog().then(setCat).catch(() => setFailed(true)) }, [])
  if (failed) return <Card variant="outlined" className="text-body-m text-error"><span role="alert">The sample incidents could not be loaded. Try again in a moment.</span></Card>
  if (!cat) return <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2"><Skeleton className="h-48 w-full" /><Skeleton className="h-48 w-full" /></div>
  return <StaggerList className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2" gap={0.08}>
    {cat.datasets.filter(d => d.samples.length > 0).map(d => <Card key={d.id} variant="outlined" large className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name={DATASET_ICON[d.id] ?? 'dataset'} size={22} /></span>
        <div className="min-w-0 flex-1"><h3 className="m-0 text-title-m text-on-surface">{d.name}</h3>
          <p className="m-0 text-label-m text-on-surface-variant">{d.data} · {d.licence} · {d.incidents} incident{d.incidents === 1 ? '' : 's'} in IncidentIQ</p></div>
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">{d.samples.map(s => <li key={s.id} className="flex flex-col gap-1 border-t border-outline-variant pt-3 first:border-0 first:pt-0">
        <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 text-title-s text-on-surface">{s.title}</span>
          {s.answer === 'none' && <Chip>No answer key</Chip>}
          {s.available ? <Button variant={selected === s.id ? 'filled' : 'tonal'} icon={<Icon name={selected === s.id ? 'check' : 'arrow_upward'} size={18} />} disabled={busy || (readOnly && !s.last_run)} onClick={() => onRun(s)}>{selected === s.id ? 'Selected' : 'Run it'}</Button> : <Chip>Not imported yet</Chip>}</div>
        <p className="m-0 text-body-m text-on-surface-variant">{s.shows}</p>
      </li>)}</ul>
    </Card>)}
  </StaggerList>
}
