'use client'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion, StaggerList } from '@/components/motion'
import { Button, Card, Divider, EmptyState, IconButton, LinkButton, MenuChip, SearchBar, SegmentedButton, Skeleton } from '@/components/ui'
import { AlertTriangle, Database, FolderSearch, Icon } from '@/components/ui/icons'
import { Grid12, PageHeader, SectionHeader } from '@/components/shell'
import { caseKind, clearCaseCache, OUTCOME_WORDS, PETSHOP_CITATION, type CaseKind, type OutcomeKind } from '@/lib/cases'
import { postJson, type Incident } from '@/lib/api'
import { FEATURED_CASES } from '@/config/featured'
import { dur, ease } from '@/lib/theme'
import { CaseCard } from './CaseCard'
import { useCaseSummaries } from './useCaseSummaries'

const OUTCOME_FILTERS: OutcomeKind[] = ['proven', 'declined', 'nocause', 'wrong', 'guessing', 'ranout', 'unscored', 'undetermined', 'pending']
const PAGE = 8
const SCENARIOS: { id: string; label: string }[] = [
  { id: 'low_traffic', label: 'Low traffic' }, { id: 'high_traffic', label: 'High traffic' },
  { id: 'temporal_traffic1', label: 'Temporal traffic 1' }, { id: 'temporal_traffic2', label: 'Temporal traffic 2' },
]
const scenarioOf = (i: Incident) => /^dataset\/([a-z0-9_]+)\//.exec(i.provenance?.path ?? '')?.[1] ?? 'other'
const CARD_GRID = 'grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[840px]:grid-cols-3 min-[1200px]:grid-cols-4'

/** One scenario of the real data: an outlined card with a list header, a one-line summary and "show more" after 8 cases. */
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
  return <Card variant="outlined" className="!p-0">
    <div className="flex items-center gap-2 px-4 py-2">
      <div className="min-w-0 flex-1"><div className="text-title-m text-on-surface">{title}</div><div className="truncate text-body-m text-on-surface-variant">{line}</div></div>
      <IconButton icon={<Icon name="expand_more" className={'transition-transform duration-200 ' + (open ? 'rotate-180' : '')} />} label={open ? `Collapse ${title}` : `Expand ${title}`} onClick={onToggle} aria-expanded={open} />
    </div>
    <AnimatePresence initial={false}>{open && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: dur.medium3, ease: ease.emphasized }} className="overflow-hidden">
      <Divider />
      <div className="p-4">
        <StaggerList className={CARD_GRID} gap={0.03}>{cases.slice(0, shown).map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} />)}</StaggerList>
        {cases.length > shown && <div className="mt-4 text-center"><Button variant="text" onClick={() => setShown(s => s + PAGE)}>Show {Math.min(PAGE, cases.length - shown)} more of {cases.length - shown}</Button></div>}
      </div>
    </motion.div>}</AnimatePresence>
  </Card>
}

export function CasesHome() {
  const { incidents, loaded, connected, health, reload } = useApp()
  const { summaries, failed } = useCaseSummaries(incidents)
  const [tabPick, setTab] = useState<CaseKind | null>(null)
  useEffect(() => { const t = new URLSearchParams(window.location.search).get('tab'); if (t === 'real' || t === 'training') setTab(t) }, [])  // the Start page links here with ?tab=real or ?tab=training
  const [q, setQ] = useState('')
  const [outcome, setOutcome] = useState('')
  const [service, setService] = useState('')
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  const [openGroups, setOpenGroups] = useState<Record<string, boolean> | null>(null)
  const [moreTraining, setMoreTraining] = useState(PAGE)

  const byKind = useMemo(() => {
    const m: Record<CaseKind, Incident[]> = { real: [], training: [], other: [] }
    incidents.filter(i => !i.id.startsWith('live_')).forEach(i => m[caseKind(i)].push(i))  // streamed copies of a dataset issue belong to the Live screen
    return m
  }, [incidents])
  const tabs = [{ value: 'real' as CaseKind, label: 'Real AWS data', count: byKind.real.length }, { value: 'training' as CaseKind, label: 'Training cases', count: byKind.training.length },
    ...(byKind.other.length ? [{ value: 'other' as CaseKind, label: 'Your cases', count: byKind.other.length }] : [])]
  const tab: CaseKind = tabPick ?? (byKind.real.length || !byKind.training.length ? 'real' : 'training')

  // First group open on large screens, everything collapsed on phones. Searching or filtering opens the groups so matches are visible.
  useEffect(() => { if (openGroups == null) setOpenGroups(window.matchMedia('(max-width: 599px)').matches ? {} : { [SCENARIOS[0].id]: true }) }, [openGroups])
  const filtering = !!(q.trim() || outcome || service)
  useEffect(() => {
    const focus = () => document.querySelector<HTMLInputElement>('input[aria-label="Search cases"]')?.focus()
    if (window.location.hash === '#search') window.setTimeout(focus, 300)
    window.addEventListener('iiq:search', focus)
    return () => window.removeEventListener('iiq:search', focus)
  }, [])

  const services = useMemo(() => {
    const s = new Set<string>()
    byKind[tab].forEach(i => summaries[i.id]?.services.forEach(x => s.add(x)))
    return [...s].sort().map(v => ({ value: v, label: v }))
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

  return <div>
    <PageHeader title="All cases" supporting="Every case file, by where its evidence came from." actions={<><LinkButton variant="tonal" href="/new/outage" icon={<Icon name="campaign" size={18} />}>A public outage</LinkButton><LinkButton variant="tonal" href="/new/system" icon={<Icon name="upload_file" size={18} />}>Your own system</LinkButton></>} />
    <div className="mb-6 flex min-h-12 flex-wrap items-center gap-4">
      <SegmentedButton ariaLabel="Case source" value={tab} onChange={v => { setTab(v); setService('') }} options={tabs.map(t => ({ value: t.value, label: t.label, count: t.count || '' }))} />
      <SearchBar className="min-w-[240px] flex-1 max-w-[420px]" label="Search cases" placeholder="Search cases" value={q} onChange={setQ} />
      <div className="flex flex-wrap items-center gap-2">
        <MenuChip label="Outcome" value={outcome} onChange={setOutcome} options={OUTCOME_FILTERS.map(k => ({ value: k, label: OUTCOME_WORDS[k] }))} icon={<Icon name="filter_list" size={18} />} />
        <MenuChip label="Service" value={service} onChange={setService} options={services} icon={<Icon name="dns" size={18} />} />
      </div>
    </div>

    <div className="space-y-8">
      {!loaded ? <div className={CARD_GRID}>{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[240px] rounded-md" />)}</div>
        : !connected ? <EmptyState tone="danger" icon={<AlertTriangle size={28} />} title="The case archive is not reachable">The investigation service did not answer. Cases will appear as soon as it is back.</EmptyState>
        : byKind[tab].length === 0 ? (tab === 'real'
          ? <EmptyState icon={<Database size={28} />} title="No real AWS cases loaded yet" action={!health?.read_only ? <Button variant="filled" onClick={importPetshop} disabled={importing}>{importing ? 'Loading cases…' : 'Load the public PetShop cases'}</Button> : undefined}>
              Real cases come from the public PetShop dataset of AWS microservice metrics.{importMsg && <span className="mt-2 block text-error">{importMsg}</span>}</EmptyState>
          : <EmptyState icon={<FolderSearch size={28} />} title="No cases here yet">Cases show up here as soon as incidents are imported.</EmptyState>)
        : visible.length === 0 ? <EmptyState icon={<FolderSearch size={28} />} title="No case matches those filters" action={<Button variant="outlined" onClick={() => { setQ(''); setOutcome(''); setService('') }}>Clear filters</Button>} />
        : <>
          {featured.length > 0 && <section aria-label="Featured cases"><SectionHeader title="Featured" supporting="Cases with a clear signal, and the one the product solved." />
            <Grid12 className="items-stretch">{featured.map(i => <div key={i.id} className="col-span-4 min-[840px]:col-span-6 min-[1200px]:col-span-3"><CaseCard incident={i} summary={summaries[i.id]} featured /></div>)}</Grid12></section>}
          {tab === 'real' ? <section aria-label="All real cases"><SectionHeader title="All real cases" supporting="By test scenario" /><div className="space-y-4">{groups.map(g => <Group key={g.id} title={g.label} cases={g.cases} summaries={summaries}
              open={filtering || !!openGroups?.[g.id]} onToggle={() => setOpenGroups(o => ({ ...(o ?? {}), [g.id]: !(o ?? {})[g.id] }))} />)}</div></section>
            : <section><StaggerList className={CARD_GRID} gap={0.03}>{rest.slice(0, moreTraining).map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} />)}</StaggerList>
              {rest.length > moreTraining && <div className="mt-4 text-center"><Button variant="text" onClick={() => setMoreTraining(n => n + PAGE)}>Show more</Button></div>}</section>}
        </>}
      {Object.keys(failed).length > 0 && <p className="text-body-m text-on-surface-variant">{Object.keys(failed).length === 1 ? 'One case' : 'Some cases'} could not be summarised and show only their title.</p>}
      {tab === 'real' && byKind.real.length > 0 && <p className="text-body-s text-on-surface-variant">Source: {PETSHOP_CITATION}</p>}
    </div>
  </div>
}
