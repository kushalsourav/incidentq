'use client'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { StaggerList, motion } from '@/components/motion'
import { PageHeader } from '@/components/shell'
import { Button, Chip, EmptyState, LinkButton, SearchBar, Skeleton, Verdict, cx } from '@/components/ui'
import { AlertTriangle, FolderSearch, Icon } from '@/components/ui/icons'
import type { Incident } from '@/lib/api'
import { caseVariant, listTitle, type CaseSummary } from '@/lib/cases'
import { fmtDate } from '@/lib/fmt'
import { prettyComponent } from '@/lib/cases'
import { useCaseSummaries } from './useCaseSummaries'
const PAGE = 12
export type SourceId = 'petshop' | 'training' | 'loghub' | 'upload' | 'outage'
export const SOURCE_LABEL: Record<SourceId, string> = { petshop: 'Real AWS metrics', training: 'Example logs', loghub: 'Real server logs', upload: 'Your files', outage: 'Public outage' }
/** Where an incident's evidence came from, in the words a visitor knows. */
export function sourceOf(i: Pick<Incident, 'source_kind' | 'provenance'>): SourceId {
  const ds = (i.provenance?.dataset ?? '').toLowerCase()
  if (i.source_kind === 'controlled-synthetic') return 'training'
  if (i.source_kind === 'public-dataset') return ds.includes('loghub') ? 'loghub' : 'petshop'
  if (i.source_kind === 'public-report') return 'outage'
  return 'upload'
}
/** A title that tells incidents apart: for real AWS metrics "<service> slowed down <n>× (<scenario>, <date>)", for the rest the incident's own title. */
export function incidentTitle(i: Incident, s?: CaseSummary): string {
  if (i.provenance?.sample?.title) return i.provenance.sample.title
  if (sourceOf(i) !== 'petshop') return listTitle(i)
  const m = /^(.+?) (?:latency|duration|errors?|availability|[a-z.]+) (?:rose|fell|dropped|went)\b.*?(\d+(?:\.\d+)?)\u00d7/i.exec(s?.symptom ?? '')
  const page = i.provenance?.page
  const scenario = caseVariant(i).split(',')[0]
  const when = s ? fmtDate(s.start) : fmtDate(i.created_at)
  if (m) return `${m[1]} slowed down ${m[2]}\u00d7 (${[scenario, when].filter(Boolean).join(', ')})`
  return page ? `${prettyComponent(page.service)} went abnormal (${[scenario, when].filter(Boolean).join(', ')})` : listTitle(i)
}
function Card({ incident, summary }: { incident: Incident; summary?: CaseSummary }) {
  const o = summary?.outcome
  return <Link href={`/incidents/${encodeURIComponent(incident.id)}`} className="block h-full text-on-surface no-underline hover:no-underline">
    <motion.article whileHover={{ y: -2 }} transition={{ duration: 0.2 }} className={cx('state-layer flex h-full flex-col gap-3 rounded-md bg-surface-container-low p-4 elev-1 transition-shadow duration-200 hover:elev-2')}>
      <div className="flex flex-wrap items-center gap-2 text-label-m text-on-surface-variant"><Icon name={sourceOf(incident) === 'upload' ? 'upload_file' : sourceOf(incident) === 'outage' ? 'campaign' : 'dataset'} size={16} />{SOURCE_LABEL[sourceOf(incident)]}<span aria-hidden>·</span>{fmtDate(incident.created_at)}</div>
      <h3 className="m-0 line-clamp-2 min-h-12 text-title-m text-on-surface">{incidentTitle(incident, summary)}</h3>
      <div className="mt-auto flex min-h-8 items-center justify-between gap-2">
        {o ? (o.kind === 'pending' ? <span className="text-label-l text-on-surface-variant">Not investigated</span> : <Verdict kind={o.kind} delay={0.1}>{o.label}</Verdict>) : <Skeleton className="h-8 w-28 rounded-sm" />}
        <span className="text-label-l text-primary">Open</span>
      </div>
    </motion.article>
  </Link>
}
/** Incidents: the history. Only incidents that were investigated (a sample run, an upload, a pasted outage, a training batch), newest first. */
export function CasesHome() {
  const { incidents, loaded, connected } = useApp()
  const [q, setQ] = useState('')
  const [source, setSource] = useState<SourceId | ''>('')
  const [shown, setShown] = useState(PAGE)
  const searchRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const focus = () => searchRef.current?.querySelector('input')?.focus()
    if (typeof window !== 'undefined' && window.location.hash === '#search') focus()
    window.addEventListener('iiq:search', focus)
    return () => window.removeEventListener('iiq:search', focus)
  }, [])
  const investigated = useMemo(() => incidents.filter(i => (i.run_count ?? 0) > 0).sort((a, b) => b.created_at.localeCompare(a.created_at)), [incidents])
  const { summaries, failed } = useCaseSummaries(investigated)
  const sources = useMemo(() => (Object.keys(SOURCE_LABEL) as SourceId[]).filter(s => investigated.some(i => sourceOf(i) === s)), [investigated])
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return investigated.filter(i => (!source || sourceOf(i) === source) && (!needle || `${incidentTitle(i, summaries[i.id])} ${i.title}`.toLowerCase().includes(needle)))
  }, [investigated, summaries, q, source])
  return <div className="flex flex-col gap-6">
    <PageHeader title="Incidents" supporting="Every incident that was investigated, newest first. Open one for its verdict, its fix, and to confirm what really caused it."
      actions={<><LinkButton variant="tonal" href="/new/outage" icon={<Icon name="campaign" size={18} />}>Paste a public outage</LinkButton><LinkButton variant="tonal" href="/new/system" icon={<Icon name="upload" size={18} />}>Upload files</LinkButton></>} />
    <div className="flex min-h-12 flex-wrap items-center gap-3">
      <div ref={searchRef} className="min-w-[240px] max-w-[420px] flex-1"><SearchBar label="Search incidents" placeholder="Search incidents" value={q} onChange={setQ} /></div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Where the evidence came from">
        <Chip variant="filter" selected={!source} onClick={() => setSource('')}>All</Chip>
        {sources.map(s => <Chip key={s} variant="filter" selected={source === s} onClick={() => setSource(source === s ? '' : s)}>{SOURCE_LABEL[s]}</Chip>)}
      </div>
    </div>
    {!loaded ? <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-[160px] rounded-md" />)}</div>
      : !connected ? <EmptyState tone="danger" icon={<AlertTriangle size={28} />} title="The incidents are not reachable">The investigation service did not answer. Incidents will appear as soon as it is back.</EmptyState>
      : investigated.length === 0 ? <EmptyState icon={<FolderSearch size={28} />} title="Nothing investigated yet" action={<LinkButton variant="filled" href="/" icon={<Icon name="play_arrow" size={18} />}>Try a sample incident</LinkButton>}>Incidents you investigate show up here, with their verdict and fix.</EmptyState>
        : visible.length === 0 ? <EmptyState icon={<FolderSearch size={28} />} title="No incident matches those filters" action={<Button variant="outlined" onClick={() => { setQ(''); setSource('') }}>Clear filters</Button>} />
          : <section aria-label="Investigated incidents"><StaggerList className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3" gap={0.03}>{visible.slice(0, shown).map(i => <Card key={i.id} incident={i} summary={summaries[i.id]} />)}</StaggerList>
            {visible.length > shown && <div className="mt-4 text-center"><Button variant="text" onClick={() => setShown(n => n + PAGE)}>Show more</Button></div>}</section>}
    {Object.keys(failed).length > 0 && <p className="m-0 text-body-m text-on-surface-variant">{Object.keys(failed).length === 1 ? 'One incident' : 'Some incidents'} could not be summarised and show only {Object.keys(failed).length === 1 ? 'its' : 'their'} title.</p>}
  </div>
}
