'use client'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { StaggerList, motion } from '@/components/motion'
import { PageHeader } from '@/components/shell'
import { Button, Chip, EmptyState, LinkButton, SearchBar, Skeleton, Verdict, cx } from '@/components/ui'
import { AlertTriangle, FolderSearch, Icon } from '@/components/ui/icons'
import type { Incident } from '@/lib/api'
import { getCatalog, type Catalog, type CatalogEntry } from '@/lib/catalog'
import { listTitle, type CaseSummary } from '@/lib/cases'
import { fmtDate } from '@/lib/fmt'
import { useCaseSummaries } from './useCaseSummaries'
export type SourceId = 'petshop' | 'rcaeval' | 'loghub' | 'example' | 'upload' | 'outage'
export const SOURCE_LABEL: Record<SourceId, string> = { petshop: 'Amazon PetShop', rcaeval: 'RCAEval', loghub: 'LogHub', example: 'Example cases', upload: 'Your files', outage: 'Public outage' }
/** Where an incident's evidence came from, in the words a visitor knows. */
export function sourceOf(i: Pick<Incident, 'source_kind' | 'provenance'>): SourceId {
  const ds = (i.provenance?.dataset ?? '').toLowerCase()
  if (i.source_kind === 'controlled-synthetic') return 'example'
  if (i.source_kind === 'public-dataset') return ds.includes('loghub') ? 'loghub' : ds.includes('rcaeval') ? 'rcaeval' : 'petshop'
  if (i.source_kind === 'public-report') return 'outage'
  return 'upload'
}
/** The human title of an incident: a catalog incident keeps its own, the rest use what the detector or the person named. */
export function incidentTitle(i: Incident, _s?: CaseSummary): string {
  return i.provenance?.sample?.title ?? listTitle(i)
}
type Row = { key: string; title: string; source: SourceId; linkId: string; at: string | null; n: number; answer: boolean; dataAt: string | null; replayed: boolean }
function Card({ row, summary }: { row: Row; summary?: CaseSummary }) {
  const o = summary?.outcome
  const investigated = !!row.at
  return <Link href={`/incidents/${encodeURIComponent(row.linkId)}`} className="block h-full text-on-surface no-underline hover:no-underline">
    <motion.article whileHover={{ y: -2 }} transition={{ duration: 0.2 }} className={cx('state-layer flex h-full flex-col gap-3 rounded-md bg-surface-container-low p-4 elev-1 transition-shadow duration-200 hover:elev-2')}>
      <div className="flex flex-wrap items-center gap-2 text-label-m text-on-surface-variant"><Icon name={row.source === 'upload' ? 'upload_file' : row.source === 'outage' ? 'campaign' : 'dataset'} size={16} />{SOURCE_LABEL[row.source]}{row.dataAt && <><span aria-hidden>·</span>{fmtDate(row.dataAt)}</>}</div>
      <h3 className="m-0 line-clamp-2 min-h-12 text-title-m text-on-surface">{row.title}</h3>
      <div className="mt-auto flex min-h-8 flex-wrap items-center justify-between gap-2">
        {!investigated ? <span className="text-label-l text-on-surface-variant">Not investigated yet</span>
          : o && o.kind !== 'pending' ? <Verdict kind={o.kind} delay={0.1} className="!h-auto !whitespace-normal py-1 text-left">{o.label}</Verdict> : o ? <span className="text-label-l text-on-surface-variant">Not investigated yet</span> : <Skeleton className="h-8 w-28 rounded-sm" />}
        <span className="text-label-l text-primary">Open</span>
      </div>
      {row.at && <div className="-mt-1 text-label-s text-on-surface-variant">{row.replayed ? 'Replayed' : 'Investigated'} on {fmtDate(row.at)}</div>}
    </motion.article>
  </Link>
}
/** Incidents: the ten that ship with IncidentIQ and the ones you brought, the investigated ones first. */
export function CasesHome() {
  const { incidents, loaded, connected } = useApp()
  const [cat, setCat] = useState<Catalog | null>(null)
  const [q, setQ] = useState('')
  const [source, setSource] = useState<SourceId | ''>('')
  const searchRef = useRef<HTMLDivElement>(null)
  useEffect(() => { getCatalog().then(setCat).catch(() => setCat({ datasets: [], incidents: [] })) }, [])
  useEffect(() => {
    const focus = () => searchRef.current?.querySelector('input')?.focus()
    if (typeof window !== 'undefined' && window.location.hash === '#search') focus()
    window.addEventListener('iiq:search', focus)
    return () => window.removeEventListener('iiq:search', focus)
  }, [])
  const byId = useMemo(() => new Map(incidents.map(i => [i.id, i])), [incidents])
  const rows = useMemo<Row[]>(() => {
    if (!cat) return []
    const fixed = cat.incidents.filter((e: CatalogEntry) => e.available).map((e): Row => ({ key: e.id, title: e.title, source: e.dataset, linkId: e.latest?.incident_id ?? e.id, at: e.latest?.at ?? null, n: e.n, answer: e.answer === 'known', dataAt: e.data_at, replayed: !!e.latest && e.latest.incident_id !== e.id }))
    const own = incidents.filter(i => (i.run_count ?? 0) > 0 && (sourceOf(i) === 'upload' || sourceOf(i) === 'outage')).map((i): Row => ({ key: i.id, title: listTitle(i), source: sourceOf(i), linkId: i.id, at: i.created_at, n: 99, answer: false, dataAt: null, replayed: false }))
    return [...fixed, ...own].sort((a, b) => (b.at ? 1 : 0) - (a.at ? 1 : 0) || (b.at ?? '').localeCompare(a.at ?? '') || a.n - b.n)
  }, [cat, incidents])
  const targets = useMemo(() => rows.map(r => byId.get(r.linkId)).filter((i): i is Incident => !!i), [rows, byId])
  const { summaries, failed } = useCaseSummaries(targets)
  const sources = useMemo(() => (Object.keys(SOURCE_LABEL) as SourceId[]).filter(s => rows.some(r => r.source === s)), [rows])
  const visible = useMemo(() => { const needle = q.trim().toLowerCase(); return rows.filter(r => (!source || r.source === source) && (!needle || r.title.toLowerCase().includes(needle))) }, [rows, q, source])
  return <div className="flex flex-col gap-6">
    <PageHeader title="Incidents" supporting="The ten incidents IncidentIQ ships with, and the ones you bring. Open one for its verdict, its fix, and to confirm what really caused it."
      actions={<><LinkButton variant="tonal" href="/new/outage" icon={<Icon name="campaign" size={18} />}>Paste a public outage</LinkButton><LinkButton variant="tonal" href="/new/system" icon={<Icon name="upload" size={18} />}>Upload files</LinkButton></>} />
    <div className="flex min-h-12 flex-wrap items-center gap-3">
      <div ref={searchRef} className="min-w-[240px] max-w-[420px] flex-1"><SearchBar label="Search incidents" placeholder="Search incidents" value={q} onChange={setQ} /></div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Where the evidence came from">
        <Chip variant="filter" selected={!source} onClick={() => setSource('')}>All</Chip>
        {sources.map(s => <Chip key={s} variant="filter" selected={source === s} onClick={() => setSource(source === s ? '' : s)}>{SOURCE_LABEL[s]}</Chip>)}
      </div>
    </div>
    {!loaded || !cat ? <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-[160px] rounded-md" />)}</div>
      : !connected ? <EmptyState tone="danger" icon={<AlertTriangle size={28} />} title="The incidents are not reachable">The investigation service did not answer. Incidents will appear as soon as it is back.</EmptyState>
      : rows.length === 0 ? <EmptyState icon={<FolderSearch size={28} />} title="No incidents are imported yet" action={<LinkButton variant="filled" href="/" icon={<Icon name="play_arrow" size={18} />}>Go to Investigate</LinkButton>}>The ten incidents appear here once their datasets are imported.</EmptyState>
        : visible.length === 0 ? <EmptyState icon={<FolderSearch size={28} />} title="No incident matches those filters" action={<Button variant="outlined" onClick={() => { setQ(''); setSource('') }}>Clear filters</Button>} />
          : <section aria-label="Incidents"><StaggerList className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3" gap={0.03}>{visible.map(r => <Card key={r.key} row={r} summary={r.at ? summaries[r.linkId] : undefined} />)}</StaggerList></section>}
    {Object.keys(failed).length > 0 && <p className="m-0 text-body-m text-on-surface-variant">Some incidents could not be summarised and show only their title.</p>}
  </div>
}
