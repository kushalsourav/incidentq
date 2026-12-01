'use client'
import { AlertTriangle, ChevronDown, Database, FolderSearch, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion, StaggerList, WordReveal } from '@/components/motion'
import { Button, EmptyState, Input, Select, Skeleton } from '@/components/ui'
import { TourBanner } from '@/components/tour/TourBanner'
import { caseKind, clearCaseCache, OUTCOME_WORDS, PETSHOP_CITATION, type CaseKind, type OutcomeKind } from '@/lib/cases'
import { postJson, type Incident } from '@/lib/api'
import { FEATURED_CASES } from '@/config/featured'
import { easeOut } from '@/lib/theme'
import { CaseCard } from './CaseCard'
import { useCaseSummaries } from './useCaseSummaries'

const OUTCOME_FILTERS: OutcomeKind[] = ['proven', 'declined', 'nocause', 'wrong', 'guessing', 'ranout', 'unscored', 'undetermined', 'pending']
const TABS: { kind: CaseKind; label: string }[] = [{ kind: 'real', label: 'Real AWS data' }, { kind: 'training', label: 'Training cases' }]
const PAGE = 12
const SCENARIOS: { id: string; label: string }[] = [
  { id: 'low_traffic', label: 'Low traffic' }, { id: 'high_traffic', label: 'High traffic' },
  { id: 'temporal_traffic1', label: 'Temporal traffic 1' }, { id: 'temporal_traffic2', label: 'Temporal traffic 2' },
]
const scenarioOf = (i: Incident) => /^dataset\/([a-z0-9_]+)\//.exec(i.provenance?.path ?? '')?.[1] ?? 'other'

/** One scenario of the real data: a collapsible group with a one-line result summary and "show more" after 12 cards. */
function Group({ title, cases, summaries, open, onToggle }: { title: string; cases: Incident[]; summaries: ReturnType<typeof useCaseSummaries>['summaries']; open: boolean; onToggle: () => void }) {
  const [shown, setShown] = useState(PAGE)
  const line = useMemo(() => {
    const loaded = cases.map(c => summaries[c.id]).filter(Boolean)
    if (loaded.length < cases.length) return `${cases.length} cases`
    const n = (k: OutcomeKind) => loaded.filter(s => s.outcome.kind === k).length
    const parts = [`${cases.length} cases`, `${n('proven')} proven`]
    ;(['nocause', 'wrong', 'guessing', 'ranout'] as OutcomeKind[]).forEach(k => { if (n(k)) parts.push(`${n(k)} ${OUTCOME_WORDS[k].toLowerCase()}`) })
    if (n('pending')) parts.push(`${n('pending')} not investigated`)
    return parts.join(' · ')
  }, [cases, summaries])
  return <section className="rounded-2xl border border-hairline bg-surface-1/60">
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-5 py-4 text-left">
      <ChevronDown size={18} className={'shrink-0 text-fg-3 transition-transform ' + (open ? '' : '-rotate-90')} />
      <span className="font-display text-[26px] leading-none">{title}</span><span className="min-w-0 truncate text-[13px] text-fg-3">{line}</span>
    </button>
    <AnimatePresence initial={false}>{open && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease: easeOut }} className="overflow-hidden">
      <div className="px-5 pb-5">
        <StaggerList className="grid grid-cols-3 gap-5 max-[1020px]:grid-cols-2 max-[680px]:grid-cols-1" gap={0.05}>
          {cases.slice(0, shown).map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} />)}
        </StaggerList>
        {cases.length > shown && <div className="mt-5 text-center"><Button onClick={() => setShown(s => s + PAGE)}>Show {Math.min(PAGE, cases.length - shown)} more of {cases.length - shown}</Button></div>}
      </div>
    </motion.div>}</AnimatePresence>
  </section>
}

export function CasesHome() {
  const { incidents, loaded, connected, health, reload } = useApp()
  const { summaries, failed } = useCaseSummaries(incidents)
  const [tabPick, setTab] = useState<CaseKind | null>(null)
  const [q, setQ] = useState('')
  const [outcome, setOutcome] = useState<'' | OutcomeKind>('')
  const [service, setService] = useState('')
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  const [openGroups, setOpenGroups] = useState<Record<string, boolean> | null>(null)
  const [moreTraining, setMoreTraining] = useState(PAGE)

  const byKind = useMemo(() => {
    const m: Record<CaseKind, Incident[]> = { real: [], training: [], other: [] }
    incidents.forEach(i => m[caseKind(i)].push(i))
    return m
  }, [incidents])
  const tabs = byKind.other.length ? [...TABS, { kind: 'other' as CaseKind, label: 'Imported data' }] : TABS
  const tab: CaseKind = tabPick ?? (byKind.real.length || !byKind.training.length ? 'real' : 'training')

  // First group open on large screens, everything collapsed on phones. Searching or filtering opens the groups so matches are visible.
  useEffect(() => { if (openGroups == null) setOpenGroups(window.matchMedia('(max-width: 680px)').matches ? {} : { [SCENARIOS[0].id]: true }) }, [openGroups])
  const filtering = !!(q.trim() || outcome || service)

  const services = useMemo(() => {
    const s = new Set<string>()
    byKind[tab].forEach(i => summaries[i.id]?.services.forEach(x => s.add(x)))
    return [...s].sort()
  }, [byKind, tab, summaries])

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return byKind[tab].filter(i => {
      const s = summaries[i.id]
      if (needle && !(`${s?.symptom ?? ''} ${i.title} ${s?.services.join(' ') ?? ''}`.toLowerCase().includes(needle))) return false
      if (outcome && (!s || s.outcome.kind !== outcome)) return false
      if (service && (!s || !s.services.includes(service))) return false
      return true
    })
  }, [byKind, tab, summaries, q, outcome, service])

  const featured = useMemo(() => (tab === 'real' ? FEATURED_CASES.map(id => visible.find(i => i.id === id)).filter((i): i is Incident => !!i) : []), [tab, visible])
  const rest = useMemo(() => visible.filter(i => !featured.includes(i)), [visible, featured])
  const groups = useMemo(() => {
    if (tab !== 'real') return []
    const known = SCENARIOS.map(s => ({ ...s, cases: rest.filter(i => scenarioOf(i) === s.id) }))
    const other = rest.filter(i => !SCENARIOS.some(s => s.id === scenarioOf(i)))
    return [...known, ...(other.length ? [{ id: 'other', label: 'Other cases', cases: other }] : [])].filter(g => g.cases.length)
  }, [tab, rest])

  const importPetshop = async () => {
    setImporting(true); setImportMsg('')
    try { await postJson('/api/datasets/petshop/import', {}); clearCaseCache(); await reload(); setTab('real') }
    catch (e) { setImportMsg(e instanceof Error ? e.message : String(e)) } finally { setImporting(false) }
  }

  return <div className="mx-auto w-full max-w-[1280px] px-6 pb-24 pt-10 max-[680px]:px-4 max-[680px]:pt-6">
    <h1 className="max-w-[900px] font-display text-[clamp(40px,6vw,64px)] leading-[1.04]">
      <WordReveal text="AI that investigates incidents and proves every claim." />
    </h1>
    <TourBanner />
    <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
      <div role="tablist" aria-label="Case source" className="relative inline-flex rounded-xl border border-hairline bg-surface-1 p-1">
        {tabs.map(t => <button key={t.kind} role="tab" aria-selected={tab === t.kind} type="button" onClick={() => { setTab(t.kind); setService('') }}
          className={'relative z-10 rounded-lg px-4 py-1.5 text-[13px] transition-colors ' + (tab === t.kind ? 'text-fg' : 'text-fg-3 hover:text-fg-2')}>
          {tab === t.kind && <motion.span layoutId="cases-tab" className="absolute inset-0 -z-10 rounded-lg border border-hairline bg-surface-3 shadow-edge" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />}
          {t.label}<span className="ml-2 text-fg-3">{byKind[t.kind].length || ''}</span>
        </button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
          <Input aria-label="Search cases" placeholder="Search cases" value={q} onChange={e => setQ(e.target.value)} className="!w-[220px] pl-8" /></div>
        <Select aria-label="Filter by outcome" value={outcome} onChange={e => setOutcome(e.target.value as '' | OutcomeKind)} className="!w-[200px]">
          <option value="">Any outcome</option>{OUTCOME_FILTERS.map(k => <option key={k} value={k}>{OUTCOME_WORDS[k]}</option>)}</Select>
        <Select aria-label="Filter by service" value={service} onChange={e => setService(e.target.value)} className="!w-[190px]">
          <option value="">Any service</option>{services.map(s => <option key={s} value={s}>{s}</option>)}</Select>
      </div>
    </div>

    <div className="mt-8 space-y-8">
      {!loaded ? <div className="grid grid-cols-3 gap-5 max-[1020px]:grid-cols-2 max-[680px]:grid-cols-1">{[0, 1, 2].map(i => <Skeleton key={i} className="h-[280px] rounded-2xl" />)}</div>
        : !connected ? <EmptyState tone="danger" icon={<AlertTriangle size={22} />} title="The case archive is not reachable">The investigation service did not answer. Cases will appear as soon as it is back.</EmptyState>
        : byKind[tab].length === 0 ? (tab === 'real'
          ? <EmptyState icon={<Database size={22} />} title="No real AWS cases loaded yet" action={!health?.read_only ? <Button variant="primary" onClick={importPetshop} disabled={importing}>{importing ? 'Loading cases…' : 'Load the public PetShop cases'}</Button> : undefined}>
              Real cases come from the public PetShop dataset of AWS microservice metrics.{importMsg && <span className="mt-2 block text-danger">{importMsg}</span>}</EmptyState>
          : <EmptyState icon={<FolderSearch size={22} />} title="No cases here yet">Cases show up here as soon as incidents are imported.</EmptyState>)
        : visible.length === 0 ? <EmptyState icon={<FolderSearch size={22} />} title="No case matches those filters" action={<Button onClick={() => { setQ(''); setOutcome(''); setService('') }}>Clear filters</Button>} />
        : <>
          {featured.length > 0 && <div>
            <h2 className="mb-3 text-xs font-normal uppercase tracking-[.18em] text-fg-3">Featured</h2>
            <StaggerList className="grid grid-cols-2 gap-5 max-[680px]:grid-cols-1" gap={0.08}>
              {featured.map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} featured hero />)}</StaggerList></div>}
          {tab === 'real' ? <div className="space-y-4">{groups.map(g => <Group key={g.id} title={g.label} cases={g.cases} summaries={summaries}
              open={filtering || !!openGroups?.[g.id]} onToggle={() => setOpenGroups(o => ({ ...(o ?? {}), [g.id]: !(o ?? {})[g.id] }))} />)}</div>
            : <div><StaggerList className="grid grid-cols-3 gap-5 max-[1020px]:grid-cols-2 max-[680px]:grid-cols-1" gap={0.06}>
                {rest.slice(0, moreTraining).map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} />)}</StaggerList>
              {rest.length > moreTraining && <div className="mt-5 text-center"><Button onClick={() => setMoreTraining(n => n + PAGE)}>Show more</Button></div>}</div>}
        </>}
      {Object.keys(failed).length > 0 && <p className="text-[13px] text-fg-3">{Object.keys(failed).length === 1 ? 'One case' : 'Some cases'} could not be summarised and show only their title.</p>}
      {tab === 'real' && byKind.real.length > 0 && <p className="text-[13px] text-fg-3">Source: {PETSHOP_CITATION}</p>}
    </div>
  </div>
}
