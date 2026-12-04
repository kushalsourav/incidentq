'use client'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { BenchmarkBoard } from '@/components/benchmarks/BenchmarkBoard'
import { MakeActive } from '@/components/live/MakeActive'
import { VersionTree } from '@/components/live/VersionTree'
import { ModelPicker } from '@/components/ModelPicker'
import { FadeUp, Reveal } from '@/components/motion'
import { incidentTitle, sourceOf, type SourceId } from '@/components/cases/CasesHome'
import { TrainPanel } from './TrainPanel'
import { PageHeader, SectionHeader } from '@/components/shell'
import { Banner, Button, Card, Chip, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type AgentVersions, type Benchmark } from '@/lib/api'
import { latestByVersion, rightCount, totalCount } from '@/lib/benchmarks'
import { getCatalog, type DatasetCard } from '@/lib/datasets'
import { getBudget, type Budget } from '@/lib/live'
import { listShifts, versionWord, type Shift } from '@/lib/shift'
import { useModels } from '@/lib/models'
type Confirmed = { incident_id: string; title: string | null; kind: string; confirmed_at: string }
const TOOL_NAMES: Record<string, string> = { search_evidence: 'search the evidence', get_evidence: 'open one row', list_services: 'list the components', service_summary: 'summarise a component', rank_metric_changes: 'rank metric changes', compare_windows: 'compare before and after', component_neighbors: 'follow connections' }
const when = (iso: string) => new Date(iso).toLocaleDateString([], { dateStyle: 'medium' })
/** How a version did on a set of cases, in plain words, from the server's own counts. */
function resultOf(list: Benchmark[], version: string, suite: string, split: string): { right: number; total: number } | null {
  const b = latestByVersion(list, suite, split).get(version)
  return b && totalCount(b) ? { right: rightCount(b), total: totalCount(b) } : null
}
function trackRecord(list: Benchmark[], version: string, mine: number): string[] {
  const out: string[] = []
  const real = resultOf(list, version, 'petshop', 'heldout'); out.push(`Real AWS incidents it has never seen: ${real ? `${real.right} of ${real.total} proven` : 'not measured yet'}.`)
  const train = resultOf(list, version, 'controlled', 'heldout'); out.push(`Example incidents it has never seen: ${train ? `${train.right} of ${train.total} proven` : 'not measured yet'}.`)
  const own = resultOf(list, version, 'confirmed', 'dev'); out.push(`Your confirmed incidents: ${own ? `${own.right} of ${own.total} proven` : mine > 0 ? `${mine} not measured yet` : '0 of 0'}.`)
  return out
}
/** One test set: what it is, how the current version did on it, and (collapsed) every incident in it. */
function TestSet({ title, icon, line, items, browse = false }: { title: string; icon: string; line: string; items: { id: string; title: string }[]; browse?: boolean }) {
  const [open, setOpen] = useState(false)
  return <div className="flex flex-col gap-1 border-t border-outline-variant pt-3 first:border-0 first:pt-0">
    <div className="flex items-center gap-2 text-title-s text-on-surface"><Icon name={icon} size={20} />{title}</div>
    <p className="m-0 text-body-m text-on-surface-variant">{line}</p>
    {items.length > 0 && <details onToggle={e => setOpen((e.target as HTMLDetailsElement).open)} className="text-body-m">
      <summary className="cursor-pointer text-label-l text-primary">{browse ? `Browse all ${items.length} incidents` : `Show the ${items.length} incident${items.length === 1 ? '' : 's'}`}</summary>
      {open && <ul className="m-0 mt-2 grid list-none grid-cols-1 gap-x-6 gap-y-1 p-0 min-[840px]:grid-cols-2">{items.map(i => <li key={i.id} className="truncate"><Link href={`/incidents/${encodeURIComponent(i.id)}`} title={i.title}>{i.title}</Link></li>)}</ul>}
    </details>}
  </div>
}
/** Your agent: the version in use and how it has done, the upgrade waiting for you, where each version came from, the cases it is tested on, and which model answers. */
export function AgentScreen() {
  const { health, incidents } = useApp()
  const readOnly = !!health?.read_only
  const { choice: model } = useModels()
  const [versions, setVersions] = useState<AgentVersions | null | undefined>(undefined)
  const [bench, setBench] = useState<Benchmark[]>([])
  const [mine, setMine] = useState<Confirmed[]>([])
  const [catalog, setCatalog] = useState<DatasetCard[] | null>(null)
  const [budget, setBudget] = useState<Budget | null>(null)
  const [waiting, setWaiting] = useState<Shift | null>(null)
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  const load = useCallback(() => {
    api<AgentVersions>('/api/agent-versions').then(setVersions).catch(() => setVersions(null))
    api<{ items: Benchmark[] }>('/api/benchmarks').then(r => setBench(r.items.filter(b => b.status === 'completed'))).catch(() => setBench([]))
    api<{ items: Confirmed[] }>('/api/confirmed-incidents').then(r => setMine(r.items)).catch(() => setMine([]))
    getCatalog().then(setCatalog).catch(() => setCatalog([]))
    listShifts().then(s => setWaiting(s.find(x => x.status === 'awaiting_decision') ?? null)).catch(() => setWaiting(null))
  }, [])
  useEffect(load, [load])
  useEffect(() => { getBudget(undefined, model).then(setBudget).catch(() => setBudget(null)) }, [model])
  if (versions === undefined) return <div className="flex flex-col gap-6"><PageHeader title="Your agent" supporting="The investigator in use, how it has done, and the upgrades it has earned." /><Skeleton className="h-48 w-full" /></div>
  if (versions === null) return <div className="flex flex-col gap-6"><PageHeader title="Your agent" supporting="The investigator in use, how it has done, and the upgrades it has earned." /><Banner icon={<Icon name="cloud_off" />}>The versions could not be loaded. Try again in a moment.</Banner></div>
  const current = versions.active_version
  const cur = versions.items.find(v => v.version === current)
  const record = trackRecord(bench, current, mine.length)
  const modelInfo = (health as (typeof health & { model?: { policy: string; model_id: string | null; verified: boolean } }) | null)?.model
  const history = [...versions.items].filter(v => v.valid).sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
  const tools = (cur?.tools ?? []).map(t => TOOL_NAMES[t] ?? t)
  return <div className="flex flex-col gap-8">
    <PageHeader title="Your agent" supporting="The investigator in use, how it has done, and the upgrades it has earned. A new version goes live only if it does no worse on any test set, and only if you say yes." />
    <Reveal><Card variant="filled" large className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3"><span className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-title-s text-on-primary"><Icon name="smart_toy" size={20} fill />{versionWord(current)}</span>
        <Chip>{cur?.author === 'improver agent' ? 'Drafted by the improver' : 'Written by a person'}</Chip>{cur?.parent && <Chip>From {versionWord(cur.parent)}</Chip>}
        {modelInfo?.model_id && <Chip icon={<Icon name="neurology" size={16} />}>{modelInfo.model_id}</Chip>}</div>
      {tools.length > 0 && <p className="m-0 text-body-m text-on-surface">It can {tools.join(', ')}. It only reads: it cannot change anything.</p>}
      <div className="flex flex-col gap-1">{record.length === 0 ? <p className="m-0 text-body-m text-on-surface-variant">No test has been run for this version yet. Run the sample incidents on the Investigate page to measure it.</p> : record.map(r => <p key={r} className="m-0 text-body-l text-on-surface">{r}</p>)}</div>
      {cur?.change_spec?.Change && <p className="m-0 text-body-m text-on-surface-variant"><b className="font-medium">What changed from the version before:</b> {cur.change_spec.Change}</p>}
    </Card></Reveal>
    {waiting && <Banner icon={<Icon name="how_to_reg" />} actions={<Button variant="text" onClick={() => document.getElementById('train')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Decide now</Button>}>An upgrade is waiting for your decision. It passed the gate, and nothing changes until you say yes.</Banner>}
    <section id="train" aria-labelledby="train-title" className="flex scroll-mt-24 flex-col gap-3"><SectionHeader id="train-title" title="Train it" supporting="Watch it learn from its own mistakes, then decide whether the new version goes live." />
      <TrainPanel /></section>
    <section aria-labelledby="history-title" className="flex flex-col gap-3"><SectionHeader id="history-title" title="Every version, and where it came from" supporting="Each was written by a person or drafted by the improver, and measured on the same cases." />
      <Card variant="outlined" className="flex flex-col gap-4">
        <VersionTree items={versions.items} champion={current} />
        <ul className="m-0 flex list-none flex-col gap-3 p-0">{history.map(v => {
          const rec = trackRecord(bench, v.version, mine.length)
          return <li key={v.version} className="flex flex-col gap-1 border-t border-outline-variant pt-3 first:border-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-2"><span className="text-title-s text-on-surface">{versionWord(v.version)}{v.version === current ? ' (in use)' : v.version === history[history.length - 1]?.version ? ' (the first version)' : ''}</span>
              <Chip>{v.author === 'improver agent' ? 'Drafted by the improver' : 'Written by a person'}</Chip>{v.parent && <Chip>From {versionWord(v.parent)}</Chip>}
              {v.version !== current && !readOnly && <Button variant="text" onClick={() => setSwitchTo(v.version)}>Switch to this version…</Button>}</div>
            {v.change_spec?.Change && <p className="m-0 text-body-m text-on-surface-variant">{v.change_spec.Change}</p>}
            {rec.length > 0 && <p className="m-0 text-label-m text-on-surface-variant">{rec.join(' ')}</p>}
          </li>
        })}</ul>
      </Card></section>
    <section aria-labelledby="sets-title" className="flex flex-col gap-3"><SectionHeader id="sets-title" title="The cases every version is tested on" supporting="A new version must do no worse on any of them." />
      <FadeUp><Card variant="outlined" className="flex flex-col gap-4">
        <TestSet title={`Your confirmed incidents (${mine.length})`} icon="verified_user" line={mine.length === 0 ? 'None yet. After your postmortem, open an incident and choose \u201cConfirm the cause\u201d. It then becomes a test every upgrade must pass.' : `Incidents whose cause you confirmed. Current version: ${(() => { const r = resultOf(bench, current, 'confirmed', 'dev'); return r ? `${r.right} of ${r.total} proven` : 'not measured yet' })()}.`}
          items={mine.map(m => ({ id: m.incident_id, title: m.title ?? 'Incident' }))} />
        {(['petshop', 'controlled', 'loghub'] as const).map(id => {
          const d = (catalog ?? []).find(x => x.id === id)
          const source: SourceId = id === 'petshop' ? 'petshop' : id === 'controlled' ? 'training' : 'loghub'
          const r = id === 'petshop' ? resultOf(bench, current, 'petshop', 'heldout') : id === 'controlled' ? resultOf(bench, current, 'controlled', 'heldout') : null
          const items = incidents.filter(i => sourceOf(i) === source)
          return <TestSet key={id} title={id === 'controlled' ? 'Training cases (public)' : id === 'petshop' ? 'Amazon PetShop (public AWS metrics)' : 'LogHub (real server logs)'} icon="dataset"
            line={!d ? 'Loading\u2026' : d.incidents === 0 ? (d.reason ?? 'Not imported yet, so it is not used as a test set.') : `${d.incidents} incidents${d.unseen != null ? `, ${d.unseen} of them unseen` : ''}. ${id === 'loghub' ? 'No answer key: use \u201cConfirm the cause\u201d on one you investigate.' : r ? `Unseen: current version ${r.right} of ${r.total} proven.` : 'Not measured yet.'}`}
            items={items.map(i => ({ id: i.id, title: incidentTitle(i) }))} browse />
        })}
        {catalog === null && <Skeleton className="h-16 w-full" />}
      </Card></FadeUp></section>
    <section aria-labelledby="model-title" className="flex flex-col gap-3"><SectionHeader id="model-title" title="Which model answers" supporting="Every agent in the product uses it: the investigator, the repair agent and the improver." />
      <Card variant="outlined" className="flex flex-col gap-2">
        <p className="m-0 text-body-m text-on-surface">{health?.ai_investigator_available ? <>The model is <span className="font-mono text-body-s">{modelInfo?.model_id ?? 'configured'}</span>{modelInfo?.policy === 'free_only' ? ', a free one' : ''}.</> : (health?.ai_investigator_reason && !/INCIDENTIQ_|Set:/.test(health.ai_investigator_reason) ? health.ai_investigator_reason : 'No model is set up on this server.')}</p>
        {budget?.available && budget.limited && budget.remaining != null && <p className="m-0 text-body-m text-on-surface-variant">Free requests left today: <b className="font-medium text-on-surface">{budget.remaining}</b>{budget.limit ? ` of ${budget.limit}` : ''}. They reset at {budget.resets_at ?? '00:00 UTC'}.</p>}
        <ModelPicker />
      </Card></section>
    <section id="track-record" aria-labelledby="record-title" className="flex scroll-mt-24 flex-col gap-3"><SectionHeader id="record-title" title="Track record" supporting="Every version on the same cases, judged the same way." />
      <BenchmarkBoard embedded /></section>
    {switchTo && <MakeActive active={current} candidate={switchTo} open onClose={() => setSwitchTo(null)} onDone={load} />}
    <p className="m-0 text-label-m text-on-surface-variant"><Link href="/how-it-works">How the agent, the referee and the gate fit together</Link>{versions.history[0] ? ` · last change ${when(versions.history[0].at)}` : ''}</p>
  </div>
}
