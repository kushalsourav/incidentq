'use client'
import { useEffect, useMemo, useState } from 'react'
import { Banner, Button, Card, Chip, LinkButton, ListItem, SearchBar, SegmentedButton, Skeleton, TextField, Tooltip } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { SectionHeader } from '@/components/shell'
import { API, api, type Evidence, type Incident } from '@/lib/api'
import { caseKind, kindLabel, listTitle, type CaseKind } from '@/lib/cases'
import { hrefFor } from '@/lib/nav'
import { ProvenanceDetails } from './Provenance'
import { useReadOnly, writeGuard } from './readOnly'
type Props = { incidents: Incident[]; activeId: string; onError: (message: string) => void; onUploaded: (id: string) => Promise<void>; /** When set, picking a case calls this instead of navigating (used inside the Lab sheet). */ onSelect?: (id: string) => void }
const LIST_PAGE = 10, EVIDENCE_PAGE = 20
export function IncidentExplorer({ incidents, activeId, onError, onUploaded, onSelect }: Props) {
  const readOnly = useReadOnly()
  const [evidence, setEvidence] = useState<Evidence[] | null>(null)
  const [query, setQuery] = useState('')
  const [find, setFind] = useState('')
  const [group, setGroup] = useState<CaseKind>('real')
  const [page, setPage] = useState(0)
  const [evPage, setEvPage] = useState(0)
  const [title, setTitle] = useState('My infrastructure incident')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const active = incidents.find(x => x.id === activeId)
  const kinds = useMemo(() => (['real', 'training', 'other'] as CaseKind[]).map(k => ({ k, n: incidents.filter(i => caseKind(i) === k).length })).filter(x => x.n > 0), [incidents])
  useEffect(() => { if (active) setGroup(caseKind(active)) }, [active?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => incidents.filter(i => caseKind(i) === group && (!find || listTitle(i).toLowerCase().includes(find.toLowerCase()))), [incidents, group, find])
  const pages = Math.max(1, Math.ceil(shown.length / LIST_PAGE))
  useEffect(() => { setPage(0) }, [group, find])
  useEffect(() => {
    if (!activeId) { setEvidence([]); return }
    setEvidence(null); setEvPage(0)
    const controller = new AbortController()
    const params = new URLSearchParams(); if (query) params.set('query', query)
    fetch(`${API}/api/incidents/${encodeURIComponent(activeId)}/evidence?${params}`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(`Evidence request failed (${r.status})`); return r.json() })
      .then(d => { setEvidence(d.items); onError('') })
      .catch(e => { if (e.name !== 'AbortError') onError(String(e)) })
    return () => controller.abort()
  }, [activeId, query]) // eslint-disable-line react-hooks/exhaustive-deps
  const upload = async (e: React.FormEvent) => {
    e.preventDefault(); if (!file) return
    setBusy(true); onError('')
    const form = new FormData(); form.append('file', file); form.append('title', title)
    try {
      const data = await api<{ id: string }>('/api/incidents/upload', { method: 'POST', body: form })
      await onUploaded(data.id); setFile(null)
      const element = document.getElementById('upload-file') as HTMLInputElement | null
      if (element) element.value = ''
    } catch (err) { onError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }
  const evShown = (evidence ?? []).slice(evPage * EVIDENCE_PAGE, evPage * EVIDENCE_PAGE + EVIDENCE_PAGE)
  const evPages = Math.max(1, Math.ceil((evidence?.length ?? 0) / EVIDENCE_PAGE))
  return <div className="space-y-8">
    <section aria-labelledby="ex-title"><SectionHeader id="ex-title" title="Incidents" supporting="Every saved case, with its original evidence." />
      <div className="grid gap-6 min-[840px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card className="space-y-3 !p-0">
          <div className="space-y-3 p-4 pb-0">
            <SegmentedButton ariaLabel="Kind of case" value={group} onChange={setGroup} options={kinds.map(x => ({ value: x.k, label: x.k === 'real' ? 'Real AWS data' : x.k === 'training' ? 'Training cases' : 'Imported', count: x.n }))} />
            <SearchBar value={find} onChange={setFind} placeholder="Find a case" label="Find a case" /></div>
          {incidents.length === 0 ? <p className="m-0 p-4 text-body-m text-on-surface-variant">No incidents yet. Start the backend to load the training cases, or import your own logs below.</p>
            : <ul className="m-0 list-none p-0" aria-label="Incident list">{shown.slice(page * LIST_PAGE, page * LIST_PAGE + LIST_PAGE).map(i => <li key={i.id} className="border-t border-outline-variant">
              <ListItem lines={2} {...(onSelect ? { onClick: () => onSelect(i.id) } : { href: hrefFor({ screen: 'incidents', incidentId: i.id }) })} selected={i.id === activeId} headline={listTitle(i)} supporting={i.severity && i.severity !== 'unknown' ? `${i.severity} · ${i.status}` : i.status} trailing={`${i.event_count} events`} /></li>)}
              {shown.length === 0 && <li className="border-t border-outline-variant p-4 text-body-m text-on-surface-variant">No case matches.</li>}</ul>}
          {pages > 1 && <div className="flex items-center justify-end gap-2 border-t border-outline-variant px-4 py-2 text-label-m text-on-surface-variant">
            <span>Page {page + 1} of {pages}</span>
            <Button variant="text" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Button><Button variant="text" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}>Next</Button></div>}
        </Card>
        <Card className="space-y-4">
          {!active ? <p className="m-0 text-body-m text-on-surface-variant">Select a case to read its original evidence.</p> : <>
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="m-0 text-title-l text-on-surface">{listTitle(active)}</h2><div className="mt-1"><Chip>{kindLabel(caseKind(active))}</Chip></div></div>
              <div className="flex flex-wrap gap-2"><LinkButton variant="outlined" href={hrefFor({ screen: 'xray', incidentId: active.id })} icon={<Icon name="grid_view" size={18} />}>X-Ray</LinkButton>
                <LinkButton variant="outlined" href={hrefFor({ screen: 'detection', incidentId: active.id })} icon={<Icon name="radar" size={18} />}>Detection</LinkButton>
                <LinkButton variant="filled" href={hrefFor({ screen: 'case', incidentId: active.id })} icon={<Icon name="folder_open" size={18} />}>Open case file</LinkButton></div></div>
            <ProvenanceDetails incident={active} />
            <SearchBar value={query} onChange={setQuery} placeholder="Filter by message or service" label="Filter evidence" />
            {evidence === null ? <Skeleton className="h-40 w-full" /> : evidence.length === 0 ? <p className="m-0 text-body-m text-on-surface-variant">No evidence matches the filter.</p>
              : <ul className="m-0 list-none space-y-2 p-0">{evShown.map(ev => <li key={ev.id} className="rounded-md bg-surface-container-low px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 text-label-m"><Chip>{ev.level}</Chip><b className="font-medium text-on-surface">{ev.service}</b><span className="font-mono text-on-surface-variant">{ev.timestamp || 'No timestamp'}</span>
                  <span className="ml-auto"><Tooltip content={`${ev.id} · ${ev.source_file}:${ev.source_line}`}><span className="text-on-surface-variant"><Icon name="info" size={16} /></span></Tooltip></span></div>
                <div className="mt-1 break-words font-mono text-body-s text-on-surface">{ev.message}</div></li>)}</ul>}
            {evPages > 1 && <div className="flex items-center justify-end gap-2 text-label-m text-on-surface-variant"><span>{evPage + 1} of {evPages}</span>
              <Button variant="text" disabled={evPage === 0} onClick={() => setEvPage(p => p - 1)}>Previous</Button><Button variant="text" disabled={evPage >= evPages - 1} onClick={() => setEvPage(p => p + 1)}>Next</Button></div>}</>}
        </Card>
      </div></section>
    <section aria-labelledby="up-title"><SectionHeader id="up-title" title="Import an incident" supporting="Your own logs and metrics. Detection runs automatically." />
      <Card large className="space-y-4">
        <form onSubmit={e => void upload(e)} className="flex flex-wrap items-center gap-4">
          <TextField label="Incident title" className="min-w-64 flex-1" {...writeGuard(readOnly)} value={title} onChange={e => setTitle(e.target.value)} maxLength={200} required />
          <input id="upload-file" {...writeGuard(readOnly)} type="file" aria-label="Evidence file" accept=".json,.jsonl,.log,.txt,.csv" onChange={e => setFile(e.target.files?.[0] || null)} required className="text-body-m text-on-surface" />
          <Button variant="filled" type="submit" icon={<Icon name="upload" size={18} />} {...writeGuard(readOnly, !file || busy)}>{busy ? 'Importing…' : 'Import evidence'}</Button></form>
        {readOnly && <Banner icon={<Icon name="lock" />}>Uploads are disabled in this read-only demo.</Banner>}
        <p className="m-0 text-label-m text-on-surface-variant">Accepts JSONL, JSON, LOG, TXT and CSV, up to 2 MiB. Redaction is basic and uploads have no known cause, so their evaluations stay unverified. Do not upload confidential production logs.</p>
      </Card></section>
  </div>
}
