'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { api, postJson, type Dataset, type Source, type SyncRow } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { useApp } from '../AppProvider'
import { useReadOnly, WriteOnly, writeGuard } from '../readOnly'

const FRESH: Record<Source['freshness'], { label: string; cls: string }> = {
  never_synced: { label: 'never synced (status unknown)', cls: 'bg-[#35343f] text-[#b4b0c6]' },
  fresh: { label: 'fresh', cls: 'bg-[#1f4235] text-[#8fe0bb]' },
  stale: { label: 'stale', cls: 'bg-[#433a27] text-[#f3c682]' },
  failing: { label: 'failing', cls: 'bg-[#422b31] text-[#ef9c99]' },
}

export function DatasetsPanel({ onImported }: { onImported: () => void }) {
  const readOnly = useReadOnly()
  const [items, setItems] = useState<Dataset[] | null>(null)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    try { setItems((await api<{ items: Dataset[] }>('/api/datasets')).items); setError('') } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  const doImport = async (id: string) => {
    setBusy(id); setError(''); setResult('')
    try {
      const r = await postJson<{ created: string[]; skipped: string[]; errors: { error: string }[] }>(`/api/datasets/${id}/import`, {})
      setResult(`${id}: ${r.created.length} incident(s) created, ${r.skipped.length} already present, ${r.errors.length} error(s)${r.errors[0] ? ` (${r.errors[0].error})` : ''}.`)
      await load(); onImported()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy('') }
  }
  return <div className="panel">
    <div className="panel-title"><div><h2>Public datasets</h2><small>Authentic third-party data, imported with provenance. Kept separate from controlled synthetic cases.</small></div></div>
    {error && <div className="error mx-5 mt-3" role="alert">{error}</div>}
    {result && <p className="mx-5 mt-3 text-xs text-[#8fe0bb]" role="status">{result}</p>}
    {!items ? <p className="empty">Loading datasets…</p> : <div className="grid gap-3 p-5 md:grid-cols-2">{items.map(d => <section key={d.id} aria-label={`Dataset ${d.id}`} className="rounded-xl border border-[#27384b] p-4 text-xs">
      <b className="font-display text-sm">{d.name}</b>
      <p className="mt-1 text-[#9daebe]">{d.content}</p>
      <p className="mt-1">{d.labels}</p>
      <p className="muted mt-1">License: {d.license}</p>
      <p className="muted">Cite: {d.citation}</p>
      <p className="muted"><a href={d.upstream} target="_blank" rel="noreferrer noopener">upstream</a> · pinned commit <code>{d.commit.slice(0, 10)}</code></p>
      {d.fetched ? <p className="mt-2">Fetched {d.fetched.files} file(s) on {new Date(d.fetched.fetched_at).toLocaleString()} · {d.available_issues} case(s) available · {d.imported} imported</p>
        : <p className="warn-box mt-2">Not fetched on this machine. Run <code>{d.fetch_command}</code>, then import.</p>}
      <button type="button" className="ghost mt-2" {...writeGuard(readOnly, !d.fetched || busy !== '')} onClick={() => void doImport(d.id)}>{busy === d.id ? 'Importing…' : 'Import'}</button>
    </section>)}</div>}
  </div>
}

function SyncHistory({ sourceId }: { sourceId: string }) {
  const [rows, setRows] = useState<SyncRow[] | null>(null)
  useEffect(() => { api<{ items: SyncRow[] }>(`/api/sources/${sourceId}/syncs`).then(r => setRows(r.items)).catch(() => setRows([])) }, [sourceId])
  if (!rows) return <p className="muted">Loading history…</p>
  if (!rows.length) return <p className="muted">No syncs yet.</p>
  return <ol aria-label="Sync history" className="mt-1">{rows.map(r => <li key={r.id} className="border-b border-[#223142] py-1">
    <span className="muted mr-2">{new Date(r.started_at).toLocaleString()}</span><b>{r.status}</b> · fetched {r.fetched}, stored {r.inserted}, duplicates {r.duplicates}
    {r.error_code && <span className="ml-1 text-[#ef9c99]">[{r.error_code}]</span>}{r.error && <span className="ml-1 text-[#c9b98f]">{r.error}</span>}</li>)}</ol>
}

export function SourcesScreen() {
  const { reload, refreshNotifications } = useApp()
  const readOnly = useReadOnly()
  const [sources, setSources] = useState<Source[] | null>(null)
  const [scheduler, setScheduler] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [kind, setKind] = useState<'cloudwatch_logs' | 'opensearch'>('cloudwatch_logs')
  const [form, setForm] = useState<Record<string, string>>({ name: '', region: '', log_group_name: '', filter_pattern: '', url: '', index: '', time_field: '@timestamp', tiebreaker_field: '', service_field: '', level_field: '', username: '', password_env: '', poll: '300' })
  const [auto, setAuto] = useState(false)
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [k]: e.target.value }))
  const load = useCallback(async () => {
    try { const r = await api<{ items: Source[]; scheduler: boolean }>('/api/sources'); setSources(r.items); setScheduler(r.scheduler); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setNotice('')
    const config = kind === 'cloudwatch_logs'
      ? { region: form.region, log_group_name: form.log_group_name, filter_pattern: form.filter_pattern }
      : { url: form.url, index: form.index, time_field: form.time_field, tiebreaker_field: form.tiebreaker_field || undefined, service_field: form.service_field || undefined, level_field: form.level_field || undefined, username: form.username || undefined, password_env: form.password_env || undefined }
    try { await postJson('/api/sources', { kind, name: form.name, config, poll_interval_s: Number(form.poll), auto_investigate: auto }); setNotice('Source added. It has not synced yet.'); await load() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }
  const sync = async (id: string) => {
    setBusy(id); setError(''); setNotice('')
    try {
      const r = await api<SyncRow & { new_anomalies: number }>(`/api/sources/${id}/sync`, { method: 'POST' })
      setNotice(r.status === 'error' ? `Sync failed [${r.error_code}]: ${r.error}` : `Sync ${r.status}: fetched ${r.fetched}, stored ${r.inserted}, ${r.new_anomalies} new anomal${r.new_anomalies === 1 ? 'y' : 'ies'}.`)
      await load(); await reload(); refreshNotifications()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy('') }
  }
  const toggle = async (s: Source) => { try { await postJson(`/api/sources/${s.id}/enabled`, { enabled: !s.enabled }); await load() } catch (err) { setError(err instanceof Error ? err.message : String(err)) } }
  const input = 'rounded-lg border border-[#34495d] bg-[#0f1824] p-2 text-[#d6e6f2]'

  return <section className="studio">
    <DatasetsPanel onImported={() => void reload()} />
    <div className="panel">
      <div className="panel-title"><div><h2>Live sources (read-only)</h2><small>CloudWatch Logs (FilterLogEvents) and OpenSearch (_search). Credentials stay in the backend environment.</small></div>
        <span className="pill">{scheduler ? 'SCHEDULER ON' : 'SCHEDULER OFF · SYNC MANUALLY'}</span></div>
      {error && <div className="error mx-5 mt-3" role="alert">{error}</div>}
      {notice && <p className="mx-5 mt-3 text-xs text-[#8fe0bb]" role="status">{notice}</p>}
      {!sources ? <p className="empty">Loading sources…</p> : sources.length === 0 ? <p className="empty">No live sources configured.</p>
        : <ul className="px-5 py-3 text-xs" aria-label="Sources">{sources.map(s => <li key={s.id} aria-label={`Source ${s.name}`} className="mb-3 rounded-xl border border-[#27384b] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <b className="font-display text-sm">{s.name}</b><span className="muted">{s.kind === 'cloudwatch_logs' ? 'CloudWatch Logs' : 'OpenSearch'} · every {s.poll_interval_s}s{s.auto_investigate ? ' · auto-investigate' : ''}{!s.enabled ? ' · disabled' : ''}</span>
            <span className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${FRESH[s.freshness].cls}`}>{FRESH[s.freshness].label}</span>
            {s.last_success_at && <span className="muted">last success {new Date(s.last_success_at).toLocaleString()}</span>}
            <span className="ml-auto flex gap-2">
              <button type="button" className="ghost !py-1" {...writeGuard(readOnly, busy !== '' || s.syncing)} onClick={() => void sync(s.id)}>{busy === s.id ? 'Syncing…' : 'Sync now'}</button>
              <button type="button" className="ghost !py-1" {...writeGuard(readOnly)} onClick={() => void toggle(s)}>{s.enabled ? 'Disable' : 'Enable'}</button></span>
          </div>
          <code className="mt-1 block text-[10.5px] text-[#8ea2b4]">{s.kind === 'cloudwatch_logs' ? `${s.config.region} ${s.config.log_group_name}` : `${s.config.url}/${s.config.index}`}
            {s.config.password_env ? ` · ${s.config.password_env} ${s.config.password_env_set ? 'set' : 'NOT set'}` : ''}</code>
          {s.current_incident_id && <Link className="mt-1 inline-block" href={hrefFor({ screen: 'detection', incidentId: s.current_incident_id })}>Open monitoring incident</Link>}
          <details className="mt-1"><summary className="cursor-pointer text-[#8ea5b8]">Sync history</summary><SyncHistory key={`${s.id}-${s.last_sync?.id ?? ''}`} sourceId={s.id} /></details>
        </li>)}</ul>}
      <WriteOnly fallback={<p className="hint border-t border-[#27384b]" role="note">Adding sources is disabled in this read-only demo.</p>}>
      <form onSubmit={e => void create(e)} className="flex flex-wrap items-end gap-2 border-t border-[#27384b] p-5 text-xs" aria-label="Add source">
        <label className="flex flex-col gap-1">Kind<select aria-label="Source kind" value={kind} onChange={e => setKind(e.target.value as typeof kind)} className={input}>
          <option value="cloudwatch_logs">CloudWatch Logs</option><option value="opensearch">OpenSearch</option></select></label>
        <label className="flex flex-col gap-1">Name<input aria-label="Source name" className={input} value={form.name} onChange={set('name')} required maxLength={100} /></label>
        {kind === 'cloudwatch_logs' ? <>
          <label className="flex flex-col gap-1">Region<input aria-label="AWS region" className={input} value={form.region} onChange={set('region')} placeholder="eu-west-1" required /></label>
          <label className="flex flex-col gap-1">Log group<input aria-label="Log group name" className={input} value={form.log_group_name} onChange={set('log_group_name')} placeholder="/aws/ecs/service" required /></label>
          <label className="flex flex-col gap-1">Filter pattern<input aria-label="Filter pattern" className={input} value={form.filter_pattern} onChange={set('filter_pattern')} placeholder="?ERROR ?WARN" /></label>
        </> : <>
          <label className="flex flex-col gap-1">URL<input aria-label="OpenSearch URL" className={input} value={form.url} onChange={set('url')} placeholder="https://search.internal:9200" required /></label>
          <label className="flex flex-col gap-1">Index<input aria-label="Index" className={input} value={form.index} onChange={set('index')} placeholder="logs-*" required /></label>
          <label className="flex flex-col gap-1">Time field<input aria-label="Time field" className={input} value={form.time_field} onChange={set('time_field')} /></label>
          <label className="flex flex-col gap-1">Tiebreaker field<input aria-label="Tiebreaker field" className={input} value={form.tiebreaker_field} onChange={set('tiebreaker_field')} placeholder="event.id" /></label>
          <label className="flex flex-col gap-1">Service field<input aria-label="Service field" className={input} value={form.service_field} onChange={set('service_field')} placeholder="service.name" /></label>
          <label className="flex flex-col gap-1">Level field<input aria-label="Level field" className={input} value={form.level_field} onChange={set('level_field')} placeholder="log.level" /></label>
          <label className="flex flex-col gap-1">Username<input aria-label="Username" className={input} value={form.username} onChange={set('username')} /></label>
          <label className="flex flex-col gap-1">Password env var<input aria-label="Password environment variable" className={input} value={form.password_env} onChange={set('password_env')} placeholder="INCIDENTIQ_OPENSEARCH_PASSWORD" /></label>
        </>}
        <label className="flex flex-col gap-1">Poll (s)<input aria-label="Poll interval" type="number" min={60} className={input + ' w-24'} value={form.poll} onChange={set('poll')} /></label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> auto-investigate new anomalies (bounded daily)</label>
        <button className="primary" type="submit">Add source</button>
      </form>
      </WriteOnly>
      <p className="hint">Without a level field, levels are read from JSON messages or a level word in the text; otherwise events are stored as INFO, which detection does not treat as errors.</p>
      <p className="hint">Credentials are never entered here: CloudWatch uses the backend&apos;s AWS credential chain (needs logs:FilterLogEvents); OpenSearch reads the password from the named backend environment variable, and its host must be in INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS.</p>
    </div>
  </section>
}
