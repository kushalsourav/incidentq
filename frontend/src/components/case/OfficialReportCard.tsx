'use client'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Banner, Button, Card, CardHeader, TextField } from '@/components/ui'
import { TextArea } from '@/components/ui/area'
import { Icon } from '@/components/ui/icons'
import { fmtDate } from '@/lib/fmt'
import { addOfficialReport, getOfficialReport, isPublicOutage, type Graded, type OfficialReport } from '@/lib/outage'
import { useCase } from './CaseContext'

/** Adds the report written afterwards by the people who ran the system. It becomes the known cause the referee grades the saved answers against. */
export function OfficialReportCard() {
  const { incident, run, refresh } = useCase()
  const { health } = useApp()
  const outage = isPublicOutage(incident)
  const [report, setReport] = useState<OfficialReport | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [component, setComponent] = useState('')
  const [ideas, setIdeas] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [graded, setGraded] = useState<Graded[] | null>(null)
  useEffect(() => { getOfficialReport(incident.id).then(setReport).catch(() => setReport(null)) }, [incident.id])
  const readOnly = !!health?.read_only
  const noun = outage ? 'official report' : 'post-incident review'

  const submit = async () => {
    setBusy(true); setError('')
    try {
      const r = await addOfficialReport(incident.id, { text, url: url.trim() || undefined, component: component.trim() || undefined, mechanism: ideas.split(/\r?\n/).map(l => l.trim()).filter(Boolean) })
      setReport(r.report); setGraded(r.graded); setOpen(false)
      refresh(); window.dispatchEvent(new Event('iiq:case-changed'))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return <Card variant="outlined" className="space-y-3">
    <CardHeader title={report ? `Graded against the ${noun}` : `Grade this answer later`} leading={<Icon name="fact_check" className="text-primary" />}
      supporting={report ? `Added ${fmtDate(report.added_at)}. The investigator never sees it.` : `When the ${outage ? 'provider publishes its official report' : 'review of this incident is written'}, add it here. The referee then checks the earlier answer against it.`} />
    {report && <div className="space-y-2">
      <p className="m-0 text-body-m text-on-surface-variant">{report.component ? <>It blames <b className="font-medium text-on-surface">{report.component}</b>. </> : ''}{report.mechanism.length > 0 && <>The answer has to express: {report.mechanism.map(g => g.join(' or ')).join('; ')}.</>}</p>
      {report.url && <a href={report.url} target="_blank" rel="noopener noreferrer" className="text-label-l">Open the {noun}</a>}
      {graded && <p className="m-0 text-body-m text-on-surface" role="status">{graded.length === 0 ? 'There is no saved answer to grade yet. The next investigation is graded against this report.' : graded.map(g => g.error ? `One answer could not be graded: ${g.error}` : g.accuracy === 'pass' ? 'The answer matches the report.' : 'The answer does not match the report.').join(' ')}</p>}
      {!graded && run && <p className="m-0 text-body-s text-on-surface-variant">The match is checked by key words and the service name, not by meaning.</p>}
    </div>}
    {readOnly ? <Banner icon={<Icon name="lock" />}>This is a read-only demo, so a report cannot be added.</Banner>
      : !open ? <div><Button variant={report ? 'text' : 'tonal'} icon={<Icon name="add" size={18} />} onClick={() => setOpen(true)}>{report ? 'Replace the report' : `Add the ${noun}`}</Button></div>
      : <div className="space-y-3">
        <TextArea label={`Text of the ${noun}`} value={text} onChange={e => setText(e.target.value)} rows={7} maxLength={20000} />
        <TextField label="Link to it (optional)" value={url} onChange={e => setUrl(e.target.value)} maxLength={300} />
        <TextField label="Which service does it blame?" value={component} onChange={e => setComponent(e.target.value)} maxLength={100} helper="Written as the report writes it" />
        <TextArea label="Key words for what went wrong" value={ideas} onChange={e => setIdeas(e.target.value)} rows={3} helper="One idea per line. Alternatives with a bar: health check | health probe. Use words the report itself uses." />
        {error && <p className="m-0 text-body-m text-error" role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2"><Button variant="filled" disabled={busy || text.trim().length < 20} onClick={submit} icon={<Icon name={busy ? 'progress_activity' : 'rule'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{busy ? 'Grading\u2026' : 'Add and grade'}</Button>
          <Button variant="text" onClick={() => { setOpen(false); setError('') }}>Cancel</Button></div>
      </div>}
  </Card>
}
