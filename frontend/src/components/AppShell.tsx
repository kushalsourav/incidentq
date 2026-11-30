'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { Activity, AlertTriangle, Bell, ClipboardCheck, Database, GitCompareArrows, Network, Radar, RefreshCw, ScanSearch, ShieldAlert } from 'lucide-react'
import { hrefFor, parsePath } from '@/lib/nav'
import { useApp } from './AppProvider'

export function AppShell({ children }: { children: ReactNode }) {
  const { incidents, health, connected, error, reliability, reload, refreshStats, unread, refreshNotifications } = useApp()
  const route = parsePath(usePathname() ?? '/')
  const routeIncident = 'incidentId' in route ? route.incidentId : undefined
  const activeId = (routeIncident && incidents.some(i => i.id === routeIncident) ? routeIncident : incidents[0]?.id) ?? ''
  const nav = [
    { screen: 'incidents', label: 'Incident Explorer', icon: <Activity size={17} />, href: hrefFor({ screen: 'incidents', incidentId: activeId || undefined }) },
    { screen: 'detection', label: 'Detection & Incident', icon: <Radar size={17} />, href: activeId ? hrefFor({ screen: 'detection', incidentId: activeId }) : '/incidents' },
    { screen: 'xray', label: 'Incident X-Ray', icon: <ScanSearch size={17} />, href: activeId ? hrefFor({ screen: 'xray', incidentId: activeId }) : '/incidents' },
    { screen: 'graph', label: 'Evidence Graph', icon: <Network size={17} />, href: activeId ? hrefFor({ screen: 'graph', incidentId: activeId }) : '/incidents' },
    { screen: 'investigate', label: 'AI Investigation', icon: <ShieldAlert size={17} />, href: activeId ? hrefFor({ screen: 'investigate', incidentId: activeId }) : '/incidents' },
    { screen: 'evaluation', label: 'Evaluation Lab', icon: <ClipboardCheck size={17} />, href: activeId ? hrefFor({ screen: 'evaluation', incidentId: activeId }) : '/incidents' },
    { screen: 'improvements', label: 'Improvement Loop', icon: <GitCompareArrows size={17} />, href: '/improvements' },
    { screen: 'sources', label: 'Data Sources', icon: <Database size={17} />, href: '/sources' },
  ]
  const compact = route.screen === 'xray'
  const stat = 'flex flex-col gap-1 rounded-xl border border-[#27384b] bg-[#141d2a] px-5 py-4'

  return <div className="flex min-h-screen max-[680px]:block">
    <aside className="flex w-[245px] shrink-0 flex-col border-r border-line bg-sidebar px-3.5 py-6 max-[1020px]:w-[195px] max-[680px]:w-auto max-[680px]:p-3">
      <div className="flex items-center gap-3 px-2.5 pb-10 max-[680px]:pb-3">
        <div className="grid size-[38px] place-items-center rounded-xl bg-[#204b58] text-[#93efcd]"><Activity size={19} /></div>
        <div><b className="font-display text-lg tracking-tight">IncidentIQ</b><small className="mt-1 block text-[9px] tracking-[.14em] text-[#94a8bc]">LOCAL M5 • NEXT.JS</small></div>
      </div>
      <div className="px-3 pb-3 text-[10px] tracking-[.16em] text-[#718ca5] max-[680px]:hidden">WORKSPACE</div>
      <nav aria-label="Primary" className="flex flex-col max-[680px]:hidden">
        {nav.map(n => <Link key={n.screen} href={n.href} aria-current={route.screen === n.screen ? 'page' : undefined}
          className={'flex items-center gap-3 rounded-lg p-3 text-[13px] no-underline hover:no-underline ' + (route.screen === n.screen ? 'bg-[#203c44] text-[#a6f3dc]' : 'text-[#b2c1d5] hover:bg-white/5')}>{n.icon} {n.label}</Link>)}
      </nav>
      <div className="mt-auto border-t border-[#29374a] px-2.5 pt-5 text-xs text-[#b8c8d5] max-[680px]:hidden">
        <span className={'mr-2 inline-block size-[7px] rounded-full ' + (connected ? 'bg-[#68dbab]' : 'bg-[#e89b68]')} />{connected ? 'Local API connected' : 'API disconnected'}
        <small className="mt-2.5 block leading-relaxed text-[#75889a]">{health ? (health.ai_investigator_available ? 'Model configured on the backend.' : health.ai_investigator_reason) : 'Unknown'}</small>
        {health && <small className="mt-1 block text-[#75889a]">Evaluator {health.evaluator_version}</small>}
      </div>
    </aside>
    <main className={'min-w-0 max-w-[1600px] flex-1 ' + (compact ? 'px-6 py-3 max-[680px]:px-3.5 max-[680px]:py-3' : 'px-12 py-10 max-[1020px]:px-6 max-[680px]:px-3.5 max-[680px]:py-6')}>
      {compact ? <>
        <header className="mb-2 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-base font-semibold leading-tight tracking-tight">Observe the evidence. <span className="text-mint">Test the diagnosis.</span></h1>
            {!health?.read_only && <p className="mt-0.5 text-[11px] text-[#8399ad]">Local development only; the API is unauthenticated.</p>}
          </div>
          <div className="flex shrink-0 gap-2">
            <Link href="/notifications" className="ghost no-underline hover:no-underline !px-2.5 !py-1.5 text-xs" aria-label={unread == null ? 'Notifications (count unavailable)' : `Notifications, ${unread} unread`}>
              <Bell size={14} />{unread == null ? '—' : unread}</Link>
            <button type="button" className="ghost !px-2.5 !py-1.5 text-xs" onClick={() => { void reload(); refreshStats(); refreshNotifications() }}><RefreshCw size={14} /> Refresh</button>
          </div>
        </header>
        {health?.read_only && <div className="warn-box mb-2 !px-3 !py-1 text-[11px]" role="note">Read-only demo: you can browse saved incidents, evidence, investigations, evaluations and benchmarks. Uploads, new runs and other changes are disabled.</div>}
        {error && <div className="error" role="alert"><AlertTriangle size={16} />{error}</div>}
      </> : <>
      <header className="mb-7 flex items-start justify-between gap-4">
        <div>
          <span className="eyebrow">INCIDENT COMMAND CENTER</span>
          <h1 className="my-4 font-display text-[clamp(30px,4vw,49px)] font-semibold leading-[1.09] tracking-tighter">Observe the evidence.<br /><em className="not-italic text-mint">Test the diagnosis.</em></h1>
          <p className="max-w-[650px] text-[13px] leading-relaxed text-[#9daebe]">Investigations call the configured model through read-only tools. Evaluations are computed separately from saved runs. Local development only; the API is unauthenticated.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/notifications" className="ghost no-underline hover:no-underline" aria-label={unread == null ? 'Notifications (count unavailable)' : `Notifications, ${unread} unread`}>
            <Bell size={15} />{unread == null ? '—' : unread}</Link>
          <button type="button" className="ghost" onClick={() => { void reload(); refreshStats(); refreshNotifications() }}><RefreshCw size={15} /> Refresh</button>
        </div>
      </header>
      {health?.read_only && <div className="warn-box mb-4" role="note">Read-only demo: you can browse saved incidents, evidence, investigations, evaluations and benchmarks. Uploads, new runs and other changes are disabled.</div>}
      {error && <div className="error" role="alert"><AlertTriangle size={16} />{error}</div>}
      <div className="mb-5 grid grid-cols-3 gap-3.5 max-[680px]:gap-2" aria-label="Summary">
        <div className={stat}><span className="text-xs text-[#9dafbf]">Incidents</span><strong className="font-display text-3xl tracking-tighter">{incidents.length}</strong><small className="text-[11px] text-[#70889d]">From local SQLite</small></div>
        <div className={stat}><span className="text-xs text-[#9dafbf]">Evidence events</span><strong className="font-display text-3xl tracking-tighter">{incidents.reduce((a, x) => a + x.event_count, 0)}</strong><small className="text-[11px] text-[#70889d]">Imported and indexed</small></div>
        <div className={stat}><span className="text-xs text-[#9dafbf]">Mean evaluation score</span><strong className="font-display text-3xl tracking-tighter">{reliability?.mean != null ? reliability.mean.toFixed(1) : '—'}</strong>
          <small className="text-[11px] text-[#70889d]">{reliability?.mean != null ? `${reliability.evaluated} scored run(s), ${reliability.verified} verified against controlled labels` : 'No saved evaluations yet'}</small></div>
      </div>
      </>}
      {children}
      <footer className="mt-6 text-center text-[11px] text-[#657e95]">Kiroween 2026 • Controlled samples are synthetic, not AWS or production telemetry. Scores come from stored evaluations only.</footer>
    </main>
  </div>
}
