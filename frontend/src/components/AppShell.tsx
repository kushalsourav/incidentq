'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Activity, AlertTriangle, Bell, ChevronDown, ClipboardCheck, Database, FolderOpen, GitCompareArrows, Network, Radar, RefreshCw, ScanSearch, ShieldAlert } from 'lucide-react'
import { AnimatePresence, LayoutGroup, motion } from '@/components/motion'
import { hrefFor, parsePath } from '@/lib/nav'
import { useApp } from './AppProvider'
import { emitTour, GuidedTour } from './tour/GuidedTour'
import { easeOut } from '@/lib/theme'

/** Click-outside + Escape for popovers. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open, close])
  return ref
}

function Popover({ children }: { children: ReactNode }) {
  return <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease: easeOut }}
    className="absolute right-0 top-full z-50 mt-2 min-w-[260px] rounded-xl border border-hairline bg-surface-2 p-2 shadow-edge shadow-black/50">{children}</motion.div>
}

export function AppShell({ children }: { children: ReactNode }) {
  const { incidents, health, connected, error, reload, refreshStats, unread, refreshNotifications } = useApp()
  const pathname = usePathname() ?? '/'
  const route = parsePath(pathname)
  const routeIncident = 'incidentId' in route ? route.incidentId : undefined
  const activeId = (routeIncident && incidents.some(i => i.id === routeIncident) ? routeIncident : incidents[0]?.id) ?? ''
  const [labOpen, setLabOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)
  const labRef = useDismiss(labOpen, () => setLabOpen(false))
  const statusRef = useDismiss(statusOpen, () => setStatusOpen(false))
  useEffect(() => { setLabOpen(false); setStatusOpen(false) }, [pathname])

  const isStory = route.screen === 'cases' || route.screen === 'case' || route.screen === 'benchmarks'
  const lab = [
    { screen: 'incidents', label: 'Incident Explorer', icon: <Activity size={16} />, href: hrefFor({ screen: 'incidents', incidentId: activeId || undefined }) },
    { screen: 'detection', label: 'Detection & Incident', icon: <Radar size={16} />, href: activeId ? hrefFor({ screen: 'detection', incidentId: activeId }) : '/incidents' },
    { screen: 'xray', label: 'Incident X-Ray', icon: <ScanSearch size={16} />, href: activeId ? hrefFor({ screen: 'xray', incidentId: activeId }) : '/incidents' },
    { screen: 'graph', label: 'Evidence Graph', icon: <Network size={16} />, href: activeId ? hrefFor({ screen: 'graph', incidentId: activeId }) : '/incidents' },
    { screen: 'investigate', label: 'AI Investigation', icon: <ShieldAlert size={16} />, href: activeId ? hrefFor({ screen: 'investigate', incidentId: activeId }) : '/incidents' },
    { screen: 'evaluation', label: 'Evaluation Lab', icon: <ClipboardCheck size={16} />, href: activeId ? hrefFor({ screen: 'evaluation', incidentId: activeId }) : '/incidents' },
    { screen: 'improvements', label: 'Improvement Loop', icon: <GitCompareArrows size={16} />, href: '/improvements' },
    { screen: 'sources', label: 'Data Sources', icon: <Database size={16} />, href: '/sources' },
    { screen: 'notifications', label: 'Notifications', icon: <Bell size={16} />, href: '/notifications', badge: unread },
  ]
  const inLab = !isStory
  const compact = route.screen === 'xray'
  const navLink = (active: boolean) => 'relative rounded-lg px-3 py-1.5 text-[13px] no-underline transition-colors hover:no-underline ' + (active ? 'text-fg' : 'text-fg-2 hover:text-fg')
  const readOnly = !!health?.read_only
  const model = (health as (typeof health & { model?: { policy: string; model_id: string; verified: boolean } }) | null)?.model

  return <LayoutGroup>
    <header className="sticky top-0 z-30 border-b border-hairline bg-bg/75 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-2 px-5 max-[680px]:px-3">
        <Link href="/" className="mr-3 flex items-center gap-2.5 text-fg no-underline hover:no-underline" aria-label="IncidentIQ, all cases">
          <span className="grid size-8 place-items-center rounded-lg border border-proof/40 bg-proof-soft text-proof"><Activity size={17} /></span>
          <b className="font-display text-[22px] font-normal tracking-tight max-[420px]:hidden">IncidentIQ</b>
        </Link>
        <nav aria-label="Primary" className="flex items-center">
          <Link href="/" className={navLink(route.screen === 'cases' || route.screen === 'case')} aria-current={route.screen === 'cases' || route.screen === 'case' ? 'page' : undefined}>
            Cases{(route.screen === 'cases' || route.screen === 'case') && <motion.span layoutId="nav-underline" className="absolute inset-x-3 -bottom-[13px] h-px bg-proof" />}</Link>
          <Link href="/benchmarks" className={navLink(route.screen === 'benchmarks')} aria-current={route.screen === 'benchmarks' ? 'page' : undefined}>
            Benchmarks{route.screen === 'benchmarks' && <motion.span layoutId="nav-underline" className="absolute inset-x-3 -bottom-[13px] h-px bg-proof" />}</Link>
          <div ref={labRef} className="relative">
            <button type="button" aria-haspopup="menu" aria-expanded={labOpen} onClick={() => setLabOpen(o => !o)}
              className={navLink(inLab) + ' inline-flex items-center gap-1'}>Lab<ChevronDown size={14} className={'transition-transform ' + (labOpen ? 'rotate-180' : '')} />
              {inLab && <motion.span layoutId="nav-underline" className="absolute inset-x-3 -bottom-[13px] h-px bg-proof" />}</button>
            <AnimatePresence>{labOpen && <Popover>
              <div className="px-2.5 pb-1.5 pt-1 text-xs uppercase tracking-[.16em] text-fg-3">For engineers</div>
              <ul role="menu" className="m-0 list-none p-0">{lab.map(n => <li key={n.screen} role="none"><Link role="menuitem" href={n.href}
                className={'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] no-underline hover:bg-surface-3 hover:no-underline ' + (route.screen === n.screen ? 'text-proof' : 'text-fg')}>
                <span className="text-fg-3">{n.icon}</span>{n.label}{'badge' in n && n.badge ? <span className="ml-auto rounded-full bg-proof-soft px-1.5 text-xs text-proof">{n.badge}</span> : null}</Link></li>)}</ul>
            </Popover>}</AnimatePresence>
          </div>
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {readOnly && <span className="rounded-full border border-judge/40 bg-judge-soft px-3 py-1 text-xs text-judge max-[900px]:hidden">Read-only demo · replays of saved runs</span>}
          <div ref={statusRef} className="relative">
            <button type="button" onClick={() => setStatusOpen(o => !o)} aria-haspopup="dialog" aria-expanded={statusOpen} aria-label={connected ? 'System status: connected' : 'System status: disconnected'}
              className="grid size-9 place-items-center rounded-lg border border-hairline bg-surface-1 hover:border-proof/50">
              <span className={'size-2.5 rounded-full ' + (connected ? 'bg-success shadow-[0_0_10px_var(--color-success)]' : 'bg-judge')} /></button>
            <AnimatePresence>{statusOpen && <Popover>
              <div className="w-[300px] space-y-3 p-2.5 text-[13px]">
                <div className="flex items-center gap-2 font-medium"><span className={'size-2 rounded-full ' + (connected ? 'bg-success' : 'bg-judge')} />{connected ? 'Investigation service connected' : 'Investigation service not reachable'}</div>
                {health && <div className="space-y-1 text-fg-2">
                  <div>{health.ai_investigator_available ? <>Investigator model: <span className="font-mono text-xs text-fg">{model?.model_id ?? 'configured'}</span></> : (health.ai_investigator_reason ?? 'No investigator model configured.')}</div>
                  {model && <div>Model policy: {model.policy === 'free_only' ? 'free models only' : model.policy}{model.verified ? ', verified' : ', not verified'}</div>}
                  <div>Judge version {health.evaluator_version}</div></div>}
                <p className="m-0 text-xs leading-relaxed text-fg-3">{readOnly ? 'This is a read-only demo. Saved runs are replayed; nothing here calls a model or changes data.' : 'Local build. The service has no sign-in, so keep it on your own machine.'}</p>
                <div className="flex gap-2"><button type="button" className="ghost !px-2.5 !py-1.5 text-xs" onClick={() => { void reload(); refreshStats(); refreshNotifications() }}><RefreshCw size={13} /> Check again</button>
                  <button type="button" className="ghost !px-2.5 !py-1.5 text-xs" onClick={() => { setStatusOpen(false); emitTour({ action: 'start' }) }}>Take the tour</button></div>
              </div></Popover>}</AnimatePresence>
          </div>
        </div>
      </div>
    </header>
    <main className={'mx-auto min-w-0 ' + (isStory ? 'max-w-[1600px]' : compact ? 'max-w-[1600px] px-6 py-3 max-[680px]:px-3.5' : 'max-w-[1600px] px-12 py-8 max-[1020px]:px-6 max-[680px]:px-3.5 max-[680px]:py-5')}>
      {inLab && <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div><span className="eyebrow">Lab · for engineers</span>
          {readOnly && <p className="mt-1 text-[13px] text-fg-3">You can browse saved incidents, evidence, investigations, evaluations and benchmarks. Uploads and new runs are switched off.</p>}</div>
        <div className="flex gap-2">
          {activeId && <Link href={hrefFor({ screen: 'case', incidentId: activeId })} className="ghost no-underline hover:no-underline"><FolderOpen size={14} /> Open case file</Link>}
          <button type="button" className="ghost" onClick={() => { void reload(); refreshStats(); refreshNotifications() }}><RefreshCw size={14} /> Refresh</button>
        </div>
      </div>}
      {error && <div className="error" role="alert"><AlertTriangle size={16} />{error}</div>}
      <motion.div key={pathname} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: easeOut }}>{children}</motion.div>
    </main>
    <GuidedTour />
  </LayoutGroup>
}
