'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { Grid12, PageHeader } from '@/components/shell'
import { Banner, Button, Card, Checkbox, Chip, EmptyState, Skeleton, TextField } from '@/components/ui'
import { TextArea } from '@/components/ui/area'
import { Icon } from '@/components/ui/icons'
import { clearCaseCache } from '@/lib/cases'
import { fmtClock, fmtDate, plural } from '@/lib/fmt'
import { createOutage, lines, previewOutage, type OutageInput, type OutagePreview } from '@/lib/outage'
import { dur, ease } from '@/lib/theme'

const EXAMPLE = `Nov 12, 2026 18:05 UTC
We are investigating an issue where some users cannot send or receive email.
Nov 12, 2026 18:40 UTC - Update text from the provider, copied as written.`

/** Public outage: paste a provider's status updates, check how each line reads, then open the case. */
export function OutageScreen() {
  const router = useRouter()
  const reduce = useReducedMotion()
  const { reload, health } = useApp()
  const readOnly = !!health?.read_only
  const [source, setSource] = useState('')
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')
  const [services, setServices] = useState('')
  const [text, setText] = useState('')
  const [links, setLinks] = useState('')
  const [reports, setReports] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<OutagePreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const seq = useRef(0)

  const input = useMemo<OutageInput>(() => ({
    title: title.trim(), source_name: source.trim(), text, links: lines(links), reports: lines(reports),
    services: services.split(',').map(s => s.trim()).filter(Boolean), date: date || null, public_confirmed: confirmed,
  }), [title, source, text, links, reports, services, date, confirmed])

  // The preview follows the form, a moment after typing stops. Nothing is stored by it.
  useEffect(() => {
    if (!text.trim() || !source.trim()) { setPreview(null); setError(''); return }
    const mine = ++seq.current
    setPreviewing(true)
    const t = window.setTimeout(() => {
      previewOutage({ ...input, public_confirmed: false })
        .then(p => { if (mine === seq.current) { setPreview(p); setError('') } })
        .catch(e => { if (mine === seq.current) { setPreview(null); setError(e instanceof Error ? e.message : String(e)) } })
        .finally(() => { if (mine === seq.current) setPreviewing(false) })
    }, 450)
    return () => window.clearTimeout(t)
  }, [text, source, links, reports, services, date]) // eslint-disable-line react-hooks/exhaustive-deps

  const canImport = !!preview && preview.valid > 0 && confirmed && !saving && !readOnly
  const submit = async () => {
    setSaving(true); setError('')
    try {
      const made = await createOutage(input)
      clearCaseCache(); await reload()
      router.push(`/incidents/${encodeURIComponent(made.id)}`)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setSaving(false) }
  }

  return <div className="space-y-6">
    <PageHeader title="A public outage" supporting="Paste the provider&rsquo;s status updates. Each line becomes a dated piece of evidence you can check before anything is imported." />
    {readOnly && <Banner icon={<Icon name="lock" />}>This is a read-only demo, so nothing can be imported here.</Banner>}
    <Grid12>
      <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-6">
        <Card variant="outlined" className="space-y-4" large>
          <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2">
            <TextField label="Source of the updates" value={source} onChange={e => setSource(e.target.value)} helper="For example the provider&rsquo;s status page" maxLength={100} />
            <TextField label="Name for this case (optional)" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} />
          </div>
          <TextArea label="Status updates, one per line, each starting with its time" value={text} onChange={e => setText(e.target.value)} rows={9} mono maxLength={100000}
            helper="A line with no time continues the update above it." />
          {!text && <button type="button" className="state-layer -mt-2 rounded-sm px-2 py-1 text-label-l text-primary" onClick={() => setText(EXAMPLE)}>Show the expected shape</button>}
          <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2">
            <TextField label="Date of the outage (optional)" type="date" value={date} onChange={e => setDate(e.target.value)} helper="Only needed when a line gives a time without a date" />
            <TextField label="Services named (optional)" value={services} onChange={e => setServices(e.target.value)} helper="Separated by commas, for example Exchange Online, Teams" />
          </div>
          <TextArea label="Links to the updates (optional)" value={links} onChange={e => setLinks(e.target.value)} rows={3} mono helper="One per line. They are kept as references and never opened." />
          <TextArea label="Outage-tracker counts (optional)" value={reports} onChange={e => setReports(e.target.value)} rows={3} mono helper="A time and a count on each line, for example 18:10 UTC 12,400" />
          <Checkbox checked={confirmed} onChange={() => setConfirmed(c => !c)} label="These updates are public. They can be sent to a free hosted model, which may keep what it receives." />
        </Card>
      </div>
      <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-6">
        <div className="sticky top-20 space-y-4">
          <Card variant="outlined" className="space-y-3" large>
            <h2 className="m-0 text-title-l text-on-surface">How the lines read</h2>
            {!text.trim() || !source.trim() ? <EmptyState icon={<Icon name="edit_note" size={28} />} title="Paste the updates to see how they read">Name the source and paste the lines. Each one appears here as a dated row.</EmptyState>
              : previewing && !preview ? <div className="space-y-2"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
              : error && !preview ? <EmptyState tone="danger" icon={<Icon name="error" size={28} />} title="These lines could not be read" action={<Button variant="outlined" onClick={() => setText(t => t + ' ')}>Try again</Button>}>{error}</EmptyState>
              : preview && <>
                <p className="m-0 text-body-m text-on-surface" aria-live="polite">
                  {preview.valid === 0 ? 'None of the lines can be imported yet.' : `${plural(preview.valid, 'line')} will become evidence`}{preview.skipped > 0 ? `; ${plural(preview.skipped, 'line')} with a problem will be skipped.` : preview.valid ? '.' : ''}
                  {preview.from && preview.to ? ` They span ${fmtDate(preview.from)}, ${fmtClock(preview.from)} to ${fmtClock(preview.to)} UTC.` : ''}</p>
                <ul className="m-0 flex max-h-[520px] list-none flex-col gap-2 overflow-y-auto p-0">
                  <AnimatePresence initial={false}>{preview.rows.map(r => <motion.li key={`${r.line}-${r.at}`} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    transition={{ duration: dur.medium1, ease: ease.decelerate }}
                    className={'rounded-md p-3 ' + (r.problems.length ? 'bg-error-container text-on-error-container' : 'bg-surface-container-low text-on-surface')}>
                    <div className="flex flex-wrap items-center gap-2 text-label-m">
                      <span className="font-mono">{r.at ? `${fmtDate(r.at)} ${fmtClock(r.at)} UTC` : 'No time'}</span>
                      <Chip>{r.services.length ? r.services.join(', ') : r.service}</Chip>
                      <span className="text-on-surface-variant">Line {r.line}</span>
                    </div>
                    <p className="m-0 mt-1 text-body-m">{r.message || '(no text)'}</p>
                    {r.problems.map(p => <p key={p} className="m-0 mt-1 flex items-center gap-1 text-label-m"><Icon name="error" size={16} />{p}</p>)}
                    {r.warnings.map(w => <p key={w} className="m-0 mt-1 flex items-center gap-1 text-label-m text-on-surface-variant"><Icon name="info" size={16} />{w}</p>)}
                  </motion.li>)}</AnimatePresence>
                </ul>
                {preview.reports.length > 0 && <p className="m-0 text-body-m text-on-surface-variant">{plural(preview.reports_valid, 'tracker count')} read{preview.reports.length > preview.reports_valid ? `; ${plural(preview.reports.length - preview.reports_valid, 'line')} could not be read` : ''}.</p>}
                {preview.bad_links.length > 0 && <p className="m-0 text-body-m text-error">Not a web link, so left out: {preview.bad_links.join(', ')}</p>}
              </>}
          </Card>
          {error && preview && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="filled" disabled={!canImport} onClick={submit} icon={<Icon name={saving ? 'progress_activity' : 'folder_open'} size={18} className={saving ? 'animate-spin motion-reduce:animate-none' : ''} />}>{saving ? 'Opening the case…' : 'Open the case'}</Button>
            {!confirmed && !!preview?.valid && <span className="text-body-s text-on-surface-variant">Confirm that the updates are public to continue.</span>}
          </div>
          <p className="m-0 text-body-s text-on-surface-variant">This can only prove what the provider and its sources said. It cannot see inside their systems.</p>
        </div>
      </div>
    </Grid12>
  </div>
}
