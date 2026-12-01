'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Activity, AlertTriangle, Bell, ClipboardCheck, Database, FlaskConical, FolderOpen, GitCompareArrows, Icon, Network, Radar, RefreshCw, ScanSearch, ShieldAlert } from '@/components/ui/icons'
import { LayoutGroup, motion } from '@/components/motion'
import { Button, Chip, CountBadge, Dialog, IconButton, Tabs, cx } from '@/components/ui'
import { listTitle } from '@/lib/cases'
import { hrefFor, parsePath } from '@/lib/nav'
import { dur, ease } from '@/lib/theme'
import { useApp } from './AppProvider'
import { PageContainer, useWindowClass } from './shell'
import { emitTour, GuidedTour } from './tour/GuidedTour'

type ThemeMode = 'light' | 'dark' | 'system'
function useTheme(): [ThemeMode, () => void] {
  const [mode, setMode] = useState<ThemeMode>('light')
  useEffect(() => { try { const t = localStorage.getItem('incidentiq-theme'); if (t === 'dark' || t === 'light' || t === 'system') setMode(t) } catch { /* default light */ } }, [])
  const cycle = useCallback(() => setMode(m => {
    const next: ThemeMode = m === 'light' ? 'dark' : m === 'dark' ? 'system' : 'light'
    try { localStorage.setItem('incidentiq-theme', next) } catch { /* not persisted */ }
    if (next === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', next)
    return next
  }), [])
  return [mode, cycle]
}

type Dest = { id: 'cases' | 'benchmarks' | 'lab'; label: string; icon: string; href: string }

function NavItem({ d, active, variant, onClick, badge }: { d: Dest; active: boolean; variant: 'rail' | 'drawer' | 'bar'; onClick?: () => void; badge?: number | null }) {
  const common = 'state-layer relative no-underline hover:no-underline'
  const icon = <span className={cx('relative grid place-items-center rounded-full transition-colors duration-200', variant === 'drawer' ? 'size-6' : 'h-8 w-16', active && variant !== 'drawer' && 'bg-secondary-container text-on-secondary-container')}><Icon name={d.icon} fill={active} />{!!badge && <CountBadge count={badge} className="absolute -right-0 -top-0" />}</span>
  if (variant === 'drawer') return <Link href={d.href} onClick={onClick} aria-current={active ? 'page' : undefined} className={cx(common, 'flex h-14 items-center gap-3 rounded-full px-4 text-label-l', active ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant')}>{icon}{d.label}</Link>
  return <Link href={d.href} onClick={onClick} aria-current={active ? 'page' : undefined} className={cx(common, 'flex flex-1 flex-col items-center gap-1 rounded-md py-1 text-label-m', active ? 'text-on-surface' : 'text-on-surface-variant')}>{icon}{d.label}</Link>
}

export function AppShell({ children }: { children: ReactNode }) {
  const { incidents, health, connected, error, reload, refreshStats, unread, refreshNotifications } = useApp()
  const pathname = usePathname() ?? '/'
  const router = useRouter()
  const route = parsePath(pathname)
  const wc = useWindowClass()
  const [theme, cycleTheme] = useTheme()
  const [statusOpen, setStatusOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState<boolean | null>(null)
  const routeIncident = 'incidentId' in route ? route.incidentId : undefined
  const activeId = (routeIncident && incidents.some(i => i.id === routeIncident) ? routeIncident : incidents[0]?.id) ?? ''
  const incident = incidents.find(i => i.id === routeIncident)
  const readOnly = !!health?.read_only
  const model = (health as (typeof health & { model?: { policy: string; model_id: string | null; verified: boolean } }) | null)?.model

  const inCases = route.screen === 'cases' || route.screen === 'case'
  const inBench = route.screen === 'benchmarks'
  const inLab = !inCases && !inBench
  const dests: Dest[] = [
    { id: 'cases', label: 'Cases', icon: 'folder_open', href: '/' },
    { id: 'benchmarks', label: 'Benchmarks', icon: 'leaderboard', href: '/benchmarks' },
    { id: 'lab', label: 'Lab', icon: 'science', href: hrefFor({ screen: 'incidents', incidentId: activeId || undefined }) },
  ]
  const activeDest = inCases ? 'cases' : inBench ? 'benchmarks' : 'lab'
  const lab = [
    { screen: 'incidents', label: 'Incident Explorer', icon: <Activity size={20} />, href: hrefFor({ screen: 'incidents', incidentId: activeId || undefined }) },
    { screen: 'detection', label: 'Detection & Incident', icon: <Radar size={20} />, href: activeId ? hrefFor({ screen: 'detection', incidentId: activeId }) : '/incidents' },
    { screen: 'xray', label: 'Incident X-Ray', icon: <ScanSearch size={20} />, href: activeId ? hrefFor({ screen: 'xray', incidentId: activeId }) : '/incidents' },
    { screen: 'graph', label: 'Evidence Graph', icon: <Network size={20} />, href: activeId ? hrefFor({ screen: 'graph', incidentId: activeId }) : '/incidents' },
    { screen: 'investigate', label: 'AI Investigation', icon: <ShieldAlert size={20} />, href: activeId ? hrefFor({ screen: 'investigate', incidentId: activeId }) : '/incidents' },
    { screen: 'evaluation', label: 'Evaluation Lab', icon: <ClipboardCheck size={20} />, href: activeId ? hrefFor({ screen: 'evaluation', incidentId: activeId }) : '/incidents' },
    { screen: 'improvements', label: 'Improvement Loop', icon: <GitCompareArrows size={20} />, href: '/improvements' },
    { screen: 'sources', label: 'Data Sources', icon: <Database size={20} />, href: '/sources' },
    { screen: 'notifications', label: 'Notifications', icon: <Bell size={20} />, href: '/notifications' },
  ]
  const labHere = lab.find(l => l.screen === route.screen)
  const pageTitle = inCases ? (route.screen === 'case' ? 'Case file' : 'Cases') : inBench ? 'Benchmarks' : labHere?.label ?? 'Lab'
  const compact = route.screen === 'xray'

  // navigation by window size: bar (compact), rail (medium, expanded), drawer (large, extra-large; collapsible to a rail)
  const nav: 'bar' | 'rail' | 'drawer' = wc === 'compact' ? 'bar' : wc === 'medium' || wc === 'expanded' ? 'rail' : drawerOpen === false ? 'rail' : drawerOpen === true || wc === 'xlarge' ? 'drawer' : 'rail'
  const canToggleDrawer = wc === 'large' || wc === 'xlarge'
  const toggleDrawer = () => setDrawerOpen(o => { const cur = o ?? (wc === 'xlarge'); return !cur })
  const refresh = () => { void reload(); refreshStats(); refreshNotifications() }
  const axis = route.screen === 'case' ? 'z' : 'x'

  const statusIcon = <span className={cx('size-3 rounded-full', connected ? 'bg-success' : 'bg-warning')} />
  const themeIcon = theme === 'light' ? 'light_mode' : theme === 'dark' ? 'dark_mode' : 'brightness_auto'

  return <LayoutGroup>
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-sm focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary">Skip to content</a>
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 bg-surface px-4 min-[600px]:px-6">
      {nav !== 'bar' && (canToggleDrawer ? <IconButton icon={<Icon name="menu" />} label={nav === 'drawer' ? 'Collapse navigation' : 'Expand navigation'} onClick={toggleDrawer} /> : null)}
      <Link href="/" aria-label="IncidentIQ, all cases" className="flex items-center gap-2 text-on-surface no-underline hover:no-underline"><span className="grid size-8 place-items-center rounded-sm bg-primary text-on-primary"><Icon name="monitor_heart" size={20} /></span>
        <span className="text-title-l max-[420px]:hidden">IncidentIQ</span></Link>
      <nav aria-label="Breadcrumb" className="ml-2 flex min-w-0 items-center gap-1 text-body-m text-on-surface-variant">
        <span className="text-outline-variant">/</span>
        {route.screen === 'case' ? <><Link href="/" className="text-on-surface-variant hover:text-on-surface">Cases</Link><Icon name="chevron_right" size={18} /><span className="truncate text-on-surface">{incident ? listTitle(incident) : 'Case'}</span></>
          : inLab ? <><span>Lab</span><Icon name="chevron_right" size={18} /><span className="truncate text-on-surface">{pageTitle}</span></> : <span className="truncate text-on-surface">{pageTitle}</span>}
      </nav>
      <div className="ml-auto flex items-center gap-1">
        {readOnly && <Chip variant="assist" icon={<Icon name="visibility" size={18} />} className="mr-2 max-[900px]:hidden">Read-only demo · replays of saved runs</Chip>}
        <IconButton icon={<Icon name="search" />} label="Search cases" onClick={() => { if (pathname !== '/') router.push('/#search'); else window.dispatchEvent(new Event('iiq:search')) }} />
        <IconButton icon={<Icon name={themeIcon} />} label={`Theme: ${theme}. Switch`} onClick={cycleTheme} />
        <IconButton icon={statusIcon} label={connected ? 'System status: connected' : 'System status: disconnected'} onClick={() => setStatusOpen(true)} />
      </div>
    </header>

    <div className="flex">
      {nav !== 'bar' && <aside aria-label="Primary" className={cx('sticky top-16 hidden h-[calc(100vh-4rem)] shrink-0 flex-col gap-1 overflow-y-auto bg-surface px-3 pb-4 transition-[width] duration-300 min-[600px]:flex', nav === 'drawer' ? 'w-[280px]' : 'w-20 items-center pt-2')} style={{ transitionTimingFunction: 'var(--md-ease-emphasized)' }}>
        {dests.map(d => <div key={d.id} className={nav === 'rail' ? 'w-full' : ''}>
          <NavItem d={d} active={activeDest === d.id} variant={nav === 'drawer' ? 'drawer' : 'rail'} badge={d.id === 'lab' ? unread : undefined} />
          {nav === 'drawer' && d.id === 'lab' && activeDest === 'lab' && <ul className="m-0 ml-4 mt-1 list-none space-y-0.5 p-0">{lab.map(l => <li key={l.screen}><Link href={l.href} aria-current={route.screen === l.screen ? 'page' : undefined}
            className={cx('state-layer flex h-10 items-center gap-3 rounded-full px-4 text-label-l no-underline hover:no-underline', route.screen === l.screen ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant')}>{l.icon}{l.label}</Link></li>)}</ul>}
        </div>)}
      </aside>}

      <main id="main" className="min-w-0 flex-1 pb-20 min-[600px]:pb-0">
        <PageContainer className={cx(compact && 'max-w-none')}>
          {inLab && nav !== 'drawer' && <div className="-mt-2 mb-4"><Tabs ariaLabel="Lab" variant="secondary" value={route.screen} onChange={v => { const l = lab.find(x => x.screen === v); if (l) router.push(l.href) }} items={lab.map(l => ({ value: l.screen, label: l.label }))} /></div>}
          {inLab && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 max-w-[72ch] text-body-m text-on-surface-variant">{readOnly ? 'Browse saved incidents, evidence, investigations, evaluations and benchmarks. Uploads and new runs are switched off.' : 'Engineer tools: raw evidence, detection, the graph and every saved run.'}</p>
            <div className="flex gap-2">{activeId && <Button variant="outlined" icon={<FolderOpen size={18} />} onClick={() => router.push(hrefFor({ screen: 'case', incidentId: activeId }))}>Open case file</Button>}
              <Button variant="text" icon={<RefreshCw size={18} />} onClick={refresh}>Refresh</Button></div></div>}
          {error && <div className="error" role="alert"><AlertTriangle size={20} />{error}</div>}
          <motion.div key={pathname} initial={{ opacity: 0, ...(axis === 'z' ? { scale: 0.96 } : { x: 24 }) }} animate={{ opacity: 1, scale: 1, x: 0 }} transition={{ duration: dur.medium3, ease: ease.decelerate }}>{children}</motion.div>
        </PageContainer>
      </main>
    </div>

    {nav === 'bar' && <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-30 flex h-20 items-start gap-2 bg-surface-container px-2 pt-3">
      {dests.map(d => <NavItem key={d.id} d={d} active={activeDest === d.id} variant="bar" badge={d.id === 'lab' ? unread : undefined} />)}</nav>}

    <Dialog open={statusOpen} onClose={() => setStatusOpen(false)} title="System status" icon={<FlaskConical size={24} />}
      actions={<><Button variant="text" onClick={() => { setStatusOpen(false); emitTour({ action: 'start' }) }}>Take the tour</Button><Button variant="text" onClick={refresh} icon={<RefreshCw size={18} />}>Check again</Button><Button variant="filled" onClick={() => setStatusOpen(false)}>Close</Button></>}>
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-title-s text-on-surface">{statusIcon}{connected ? 'Investigation service connected' : 'Investigation service not reachable'}</div>
        {health && <ul className="m-0 list-none space-y-1 p-0">
          <li>{health.ai_investigator_available ? <>Investigator model: <span className="font-mono text-body-s text-on-surface">{model?.model_id ?? 'configured'}</span></> : (health.ai_investigator_reason ?? 'No investigator model configured.')}</li>
          {model && <li>Model policy: {model.policy === 'free_only' ? 'free models only' : model.policy}{model.verified ? ', verified' : ', not verified'}</li>}
          <li>Judge version {health.evaluator_version}</li></ul>}
        <p className="m-0 text-body-s">{readOnly ? 'This is a read-only demo. Saved runs are replayed; nothing here calls a model or changes data.' : 'Local build. The service has no sign-in, so keep it on your own machine. Model settings are read by the backend from its own configuration.'}</p>
      </div>
    </Dialog>
    <GuidedTour />
  </LayoutGroup>
}
