'use client'
import { AlertTriangle, Database, FolderSearch, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion, StaggerList, WordReveal } from '@/components/motion'
import { Button, EmptyState, Input, Select, Skeleton } from '@/components/ui'
import { caseKind, clearCaseCache, PETSHOP_CITATION, type CaseKind, type OutcomeKind } from '@/lib/cases'
import { postJson } from '@/lib/api'
import { FEATURED_CASES } from '@/config/featured'
import { CaseCard } from './CaseCard'
import { useCaseSummaries } from './useCaseSummaries'

const OUTCOME_FILTERS: { value: '' | OutcomeKind; label: string }[] = [
  { value: '', label: 'Any outcome' }, { value: 'proven', label: 'Proven' }, { value: 'partly', label: 'Partly proven' },
  { value: 'guessing', label: 'Caught guessing' }, { value: 'insufficient', label: 'Not enough evidence' },
  { value: 'unscored', label: 'Not scored' }, { value: 'pending', label: 'Not yet investigated' },
]
const TABS: { kind: CaseKind; label: string }[] = [{ kind: 'real', label: 'Real AWS data' }, { kind: 'training', label: 'Training cases' }]

export function CasesHome() {
  const { incidents, loaded, connected, health, reload } = useApp()
  const { summaries, failed } = useCaseSummaries(incidents)
  const [tabPick, setTab] = useState<CaseKind | null>(null)
  const [q, setQ] = useState('')
  const [outcome, setOutcome] = useState<'' | OutcomeKind>('')
  const [service, setService] = useState('')
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState('')

  const byKind = useMemo(() => {
    const m: Record<CaseKind, typeof incidents> = { real: [], training: [], other: [] }
    incidents.forEach(i => m[caseKind(i)].push(i))
    return m
  }, [incidents])
  const tabs = byKind.other.length ? [...TABS, { kind: 'other' as CaseKind, label: 'Imported data' }] : TABS
  const tab: CaseKind = tabPick ?? (byKind.real.length || !byKind.training.length ? 'real' : 'training')

  const services = useMemo(() => {
    const s = new Set<string>()
    byKind[tab].forEach(i => summaries[i.id]?.services.forEach(x => s.add(x)))
    return [...s].sort()
  }, [byKind, tab, summaries])

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = byKind[tab].filter(i => {
      const s = summaries[i.id]
      if (needle && !(`${s?.symptom ?? ''} ${i.title} ${s?.services.join(' ') ?? ''}`.toLowerCase().includes(needle))) return false
      if (outcome && (!s || s.outcome.kind !== outcome)) return false
      if (service && (!s || !s.services.includes(service))) return false
      return true
    })
    const pinned = tab === 'real' ? FEATURED_CASES : []
    return list.sort((a, b) => (pinned.includes(b.id) ? 1 : 0) - (pinned.includes(a.id) ? 1 : 0) || (pinned.indexOf(a.id) - pinned.indexOf(b.id)))
  }, [byKind, tab, summaries, q, outcome, service])

  const importPetshop = async () => {
    setImporting(true); setImportMsg('')
    try {
      await postJson('/api/datasets/petshop/import', {})
      clearCaseCache(); await reload(); setTab('real')
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : String(e))
    } finally { setImporting(false) }
  }

  return <div className="mx-auto w-full max-w-[1280px] px-6 pb-24 pt-10 max-[680px]:px-4 max-[680px]:pt-6">
    <h1 className="max-w-[900px] font-display text-[clamp(40px,6vw,64px)] leading-[1.04]">
      <WordReveal text="AI that investigates incidents and proves every claim." />
    </h1>
    <div className="mt-10 flex flex-wrap items-center justify-between gap-4">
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
        <Select aria-label="Filter by outcome" value={outcome} onChange={e => setOutcome(e.target.value as '' | OutcomeKind)} className="!w-[190px]">
          {OUTCOME_FILTERS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
        <Select aria-label="Filter by service" value={service} onChange={e => setService(e.target.value)} className="!w-[190px]">
          <option value="">Any service</option>{services.map(s => <option key={s} value={s}>{s}</option>)}</Select>
      </div>
    </div>

    <div className="mt-8">
      {!loaded ? <div className="grid grid-cols-3 gap-5 max-[1020px]:grid-cols-2 max-[680px]:grid-cols-1">{[0, 1, 2].map(i => <Skeleton key={i} className="h-[280px] rounded-2xl" />)}</div>
        : !connected ? <EmptyState tone="danger" icon={<AlertTriangle size={22} />} title="The case archive is not reachable">The investigation service did not answer. Cases will appear as soon as it is back.</EmptyState>
        : byKind[tab].length === 0 ? (tab === 'real'
          ? <EmptyState icon={<Database size={22} />} title="No real AWS cases loaded yet" action={!health?.read_only ? <Button variant="primary" onClick={importPetshop} disabled={importing}>{importing ? 'Loading cases…' : 'Load the public PetShop cases'}</Button> : undefined}>
              Real cases come from the public PetShop dataset of AWS microservice metrics.{importMsg && <span className="mt-2 block text-danger">{importMsg}</span>}</EmptyState>
          : <EmptyState icon={<FolderSearch size={22} />} title="No cases here yet">Cases show up here as soon as incidents are imported.</EmptyState>)
        : visible.length === 0 ? <EmptyState icon={<FolderSearch size={22} />} title="No case matches those filters" action={<Button onClick={() => { setQ(''); setOutcome(''); setService('') }}>Clear filters</Button>} />
        : <AnimatePresence mode="wait"><motion.div key={tab + q + outcome + service} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <StaggerList className="grid grid-cols-3 gap-5 max-[1020px]:grid-cols-2 max-[680px]:grid-cols-1" gap={0.06}>
            {visible.map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} featured={tab === 'real' && FEATURED_CASES.includes(i.id)} />)}
          </StaggerList></motion.div></AnimatePresence>}
      {Object.keys(failed).length > 0 && <p className="mt-4 text-[13px] text-fg-3">{Object.keys(failed).length === 1 ? 'One case' : 'Some cases'} could not be summarised and show only their title.</p>}
      {tab === 'real' && byKind.real.length > 0 && <p className="mt-8 text-[13px] text-fg-3">Source: {PETSHOP_CITATION}</p>}
    </div>
  </div>
}
