'use client'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { Grid12, PageHeader } from '@/components/shell'
import { Banner, Button, Card, Chip, EmptyState, Select, Skeleton, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type Incident } from '@/lib/api'
import { clearCaseCache } from '@/lib/cases'
import { fmtClock, fmtDate, plural } from '@/lib/fmt'
import { dur, ease } from '@/lib/theme'

type Preview = {
  ok: boolean; error: string | null; format: string; columns: string[]; detected: Record<string, string>; fields: string[]; total: number
  rows: { line: number; at: string | null; service: string; level: string; kind: string; text: string }[]; services: string[]; untimed: number
  from: string | null; to: string | null; needs_mapping: boolean
}
const FIELD_WORDS: Record<string, string> = { timestamp: 'Time', service: 'Service', level: 'Level', message: 'Message', metric: 'Metric name', value: 'Metric value', unit: 'Unit' }
const NONE = ''

async function post<T>(path: string, form: FormData): Promise<T> {
  return api<T>(path, { method: 'POST', body: form })
}

/** Your own system: drop logs or metrics, check the first rows, map columns if needed, open the case. */
export function UploadScreen() {
  const router = useRouter()
  const reduce = useReducedMotion()
  const { reload, health } = useApp()
  const readOnly = !!health?.read_only
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [over, setOver] = useState(false)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const seq = useRef(0)

  const load = useCallback(async (f: File, m: Record<string, string>) => {
    const mine = ++seq.current
    setLoading(true); setError('')
    const form = new FormData(); form.append('file', f); if (Object.keys(m).length) form.append('mapping', JSON.stringify(m))
    try {
      const p = await post<Preview>('/api/import/preview', form)
      if (mine !== seq.current) return
      setPreview(p)
      setMapping(prev => (Object.keys(prev).length ? prev : p.detected))
    } catch (e) { if (mine === seq.current) { setPreview(null); setError(e instanceof Error ? e.message : String(e)) } }
    finally { if (mine === seq.current) setLoading(false) }
  }, [])

  const pick = (f: File | undefined | null) => {
    if (!f) return
    setFile(f); setMapping({}); setPreview(null)
    setTitle(t => t || f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '))
    void load(f, {})
  }
  useEffect(() => { if (file && Object.keys(mapping).length) void load(file, mapping) }, [mapping]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!file) return
    setSaving(true); setError('')
    const form = new FormData(); form.append('file', file); form.append('title', title.trim() || 'Imported incident'); if (Object.keys(mapping).length) form.append('mapping', JSON.stringify(mapping))
    try {
      const made = await post<Incident>('/api/import/commit', form)
      clearCaseCache(); await reload()
      router.push(`/incidents/${encodeURIComponent(made.id)}`)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setSaving(false) }
  }
  const mapperShown = !!preview && (preview.format === 'csv' || preview.format === 'json') && preview.columns.length > 0 && (preview.needs_mapping || !preview.ok || Object.keys(mapping).length > 0)
  const canImport = !!preview?.ok && preview.total > 0 && !saving && !readOnly

  return <div className="space-y-6">
    <PageHeader title="Your own system" supporting="Drop the logs or metrics from the incident. You see how the first rows read before anything is imported." />
    {readOnly && <Banner icon={<Icon name="lock" />}>This is a read-only demo, so nothing can be imported here.</Banner>}
    <Grid12>
      <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-5">
        <div className="space-y-4">
          <div role="button" tabIndex={0} aria-label="Choose a file or drop it here" onClick={() => inputRef.current?.click()} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click() } }}
            onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]) }}
            className={'state-layer grid min-h-48 cursor-pointer place-items-center rounded-md border-2 border-dashed p-6 text-center transition-colors duration-200 ' + (over ? 'border-primary bg-primary-container text-on-primary-container' : 'border-outline-variant bg-surface-container-low text-on-surface')}>
            <motion.div animate={over && !reduce ? { scale: 1.04 } : { scale: 1 }} transition={{ duration: dur.short3, ease: ease.standard }} className="space-y-2">
              <Icon name={file ? 'description' : 'upload_file'} size={40} className="mx-auto text-primary" />
              <p className="m-0 text-title-m">{file ? file.name : 'Drop a file here, or choose one'}</p>
              <p className="m-0 text-body-s text-on-surface-variant">JSON lines, JSON, CSV or plain log files, up to 2 MB.</p>
            </motion.div>
            <input ref={inputRef} type="file" accept=".jsonl,.json,.csv,.log,.txt" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
          </div>
          <TextField label="Name for this case" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} />
          <AnimatePresence initial={false}>{mapperShown && preview && <motion.div key="mapper" initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: dur.medium3, ease: ease.emphasized }} className="overflow-hidden">
            <Card variant="outlined" className="space-y-3">
              <h2 className="m-0 text-title-m text-on-surface">Which column is which?</h2>
              <p className="m-0 text-body-s text-on-surface-variant">{preview.needs_mapping ? 'The file has no message or metric column that could be recognised by name. Choose them.' : 'Recognised by name. Change a choice if it is wrong.'}</p>
              <div className="grid grid-cols-1 gap-3 min-[600px]:grid-cols-2">
                {preview.fields.map(f => <div key={f}><div className="mb-1 text-label-m text-on-surface-variant">{FIELD_WORDS[f] ?? f}</div>
                  <Select aria-label={`Column for ${FIELD_WORDS[f] ?? f}`} value={mapping[f] ?? NONE} onChange={e => setMapping(m => { const n = { ...m }; if (e.target.value) n[f] = e.target.value; else delete n[f]; return n })}>
                    <option value={NONE}>Not in the file</option>{preview.columns.map(c => <option key={c} value={c}>{c}</option>)}</Select></div>)}
              </div>
            </Card></motion.div>}</AnimatePresence>
        </div>
      </div>
      <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-7">
        <div className="sticky top-20 space-y-4">
          <Card variant="outlined" large className="space-y-3">
            <h2 className="m-0 text-title-l text-on-surface">The first rows</h2>
            {!file ? <EmptyState icon={<Icon name="table_rows" size={28} />} title="Choose a file to see how it reads">The first 50 rows appear here, with their time, service and level.</EmptyState>
              : loading && !preview ? <div className="space-y-2"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-40 w-full" /></div>
              : error ? <EmptyState tone="danger" icon={<Icon name="error" size={28} />} title="This file could not be read" action={<Button variant="outlined" onClick={() => file && load(file, mapping)}>Try again</Button>}>{error}</EmptyState>
              : preview && (!preview.ok ? <EmptyState tone="danger" icon={<Icon name="rule" size={28} />} title="The file has a problem">{preview.error}{mapperShown ? ' If the columns are the problem, choose them on the left.' : ''}</EmptyState>
                : <>
                  <p className="m-0 text-body-m text-on-surface" aria-live="polite">{plural(preview.total, 'row')} read{preview.services.length ? ` from ${plural(preview.services.length, 'service')}` : ''}
                    {preview.from && preview.to ? `, ${fmtDate(preview.from)} ${fmtClock(preview.from)} to ${fmtClock(preview.to)} UTC` : ''}.
                    {preview.untimed > 0 ? ` ${plural(preview.untimed, 'row')} have no time and will not appear on the timeline.` : ''}</p>
                  <div className="max-h-[480px] overflow-auto rounded-md border border-outline-variant">
                    <table className="w-full min-w-[520px] border-collapse text-left text-body-s"><thead className="sticky top-0 bg-surface-container-high text-label-m text-on-surface-variant"><tr>
                      <th className="px-3 py-2">Line</th><th className="px-3 py-2">Time (UTC)</th><th className="px-3 py-2">Service</th><th className="px-3 py-2">Level</th><th className="px-3 py-2">Text</th></tr></thead>
                      <tbody>{preview.rows.map((r, i) => <motion.tr key={r.line} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: Math.min(i, 12) * 0.02, duration: dur.short4 }} className="border-t border-outline-variant">
                        <td className="px-3 py-1.5 font-mono text-on-surface-variant">{r.line}</td><td className="px-3 py-1.5 font-mono">{r.at ? fmtClock(r.at, true) : '—'}</td>
                        <td className="px-3 py-1.5">{r.service}</td><td className="px-3 py-1.5"><Chip>{r.level.toLowerCase()}</Chip></td><td className="px-3 py-1.5 text-on-surface">{r.text}</td></motion.tr>)}</tbody></table>
                  </div>
                  {preview.total > preview.rows.length && <p className="m-0 text-body-s text-on-surface-variant">Showing the first {preview.rows.length} rows.</p>}
                </>)}
          </Card>
          {error && preview && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="filled" disabled={!canImport} onClick={submit} icon={<Icon name={saving ? 'progress_activity' : 'folder_open'} size={18} className={saving ? 'animate-spin motion-reduce:animate-none' : ''} />}>{saving ? 'Opening the case…' : 'Open the case'}</Button>
          </div>
          <p className="m-0 text-body-s text-on-surface-variant">IncidentIQ never changes your systems. It reads this file and suggests; nothing is executed. Uploaded data is not sent to free hosted models.</p>
        </div>
      </div>
    </Grid12>
  </div>
}
