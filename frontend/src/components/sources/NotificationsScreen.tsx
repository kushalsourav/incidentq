'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { api, type Notification } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { useApp } from '../AppProvider'
import { useReadOnly, writeGuard } from '../readOnly'

const SEV: Record<string, string> = { high: 'text-[#ef9c99]', medium: 'text-[#f3c682]', warning: 'text-[#f3c682]', info: 'text-[#9accda]' }

export function NotificationsScreen() {
  const { refreshNotifications } = useApp()
  const readOnly = useReadOnly()
  const [items, setItems] = useState<Notification[] | null>(null)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { setItems((await api<{ items: Notification[] }>(`/api/notifications${unreadOnly ? '?unread=true' : ''}`)).items); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [unreadOnly])
  useEffect(() => { void load() }, [load])
  const mark = async (path: string) => {
    try { await api(path, { method: 'POST' }); await load(); refreshNotifications() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  return <section className="panel">
    <div className="panel-title"><div><h2>Notifications</h2><small>Stored notifications from live sources and automatic investigations. Anomalies are rule hits, not confirmed incidents.</small></div>
      <div className="actions items-center text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={unreadOnly} onChange={e => setUnreadOnly(e.target.checked)} /> unread only</label>
        <button type="button" className="ghost" {...writeGuard(readOnly)} onClick={() => void mark('/api/notifications/read-all')}>Mark all read</button></div></div>
    {error && <div className="error mx-5 mt-3" role="alert">{error}</div>}
    {items === null ? <p className="empty" role="status">Loading notifications…</p> : items.length === 0 ? <p className="empty">No notifications.</p>
      : <ol className="px-5 py-3 text-xs" aria-label="Notifications">{items.map(n => <li key={n.id} className={'flex flex-wrap items-center gap-2 border-b border-[#223142] py-2 ' + (n.read_at ? 'opacity-60' : '')}>
        <span className={`w-16 uppercase ${SEV[n.severity] ?? ''}`}>{n.severity}</span>
        <b>{n.title}</b>
        <span className="muted">{n.kind.replace(/_/g, ' ')} · {new Date(n.created_at).toLocaleString()}</span>
        {typeof n.body.error === 'string' && <span className="text-[#ef9c99]">{n.body.error}</span>}
        {n.incident_id && <Link href={hrefFor({ screen: 'detection', incidentId: n.incident_id })}>incident</Link>}
        {n.run_id && n.incident_id && <Link href={hrefFor({ screen: 'investigate', incidentId: n.incident_id, runId: n.run_id })}>run</Link>}
        {!n.read_at && <button type="button" className="ghost !px-2 !py-0.5 ml-auto" {...writeGuard(readOnly)} onClick={() => void mark(`/api/notifications/${n.id}/read`)}>Mark read</button>}
      </li>)}</ol>}
  </section>
}
