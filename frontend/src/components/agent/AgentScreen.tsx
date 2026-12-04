'use client'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { FadeUp, Reveal, StaggerList } from '@/components/motion'
import { PageHeader, SectionHeader } from '@/components/shell'
import { Banner, Card, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type AgentVersions, type Benchmark } from '@/lib/api'
import { latestByVersion, rightCount, totalCount } from '@/lib/benchmarks'
import { getCatalog, type Catalog } from '@/lib/catalog'
import { getBudget, type Budget } from '@/lib/live'
import { listShifts, type Shift } from '@/lib/shift'
import { FamilyTree } from './FamilyTree'
import { InUse } from './InUse'
import { SwitchDialog } from './SwitchDialog'
import { TestedOn } from './TestedOn'
import { WaitingApproval } from './WaitingApproval'
const STEPS = [
  { icon: 'play_circle', text: 'You run an incident on Investigate.' },
  { icon: 'edit_note', text: 'If it gets incidents wrong, the improver drafts a better version.' },
  { icon: 'fact_check', text: 'The draft is tested on the practice and unseen incidents below. The gate allows it only if it is no worse on any.' },
  { icon: 'how_to_reg', text: 'You approve, and it becomes the version in use.' },
]
const resultOf = (list: Benchmark[], version: string, split: string) => { const b = latestByVersion(list, 'catalog', split).get(version); return b && totalCount(b) ? { right: rightCount(b), total: totalCount(b) } : null }
/** Your agent: the version in use and how it did, how it learns, what it is tested on, every version in one family tree with an easy way to switch, and which model answers. */
export function AgentScreen() {
  const { health } = useApp()
  const readOnly = !!health?.read_only
  const [versions, setVersions] = useState<AgentVersions | null | undefined>(undefined)
  const [bench, setBench] = useState<Benchmark[]>([])
  const [full, setFull] = useState<{ dev: Benchmark | null; heldout: Benchmark | null }>({ dev: null, heldout: null })
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [budget, setBudget] = useState<Budget | null>(null)
  const [waiting, setWaiting] = useState<Shift | null>(null)
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  const load = useCallback(() => {
    api<AgentVersions>('/api/agent-versions').then(setVersions).catch(() => setVersions(null))
    api<{ items: Benchmark[] }>('/api/benchmarks').then(r => setBench(r.items.filter(b => b.status === 'completed'))).catch(() => setBench([]))
    getCatalog().then(setCatalog).catch(() => setCatalog({ datasets: [], incidents: [] }))
    listShifts().then(s => setWaiting(s.find(x => x.status === 'awaiting_decision') ?? null)).catch(() => setWaiting(null))
  }, [])
  useEffect(load, [load])
  useEffect(() => { getBudget(undefined, undefined).then(setBudget).catch(() => setBudget(null)) }, [])
  const current = versions?.active_version ?? ''
  useEffect(() => {  // the full results of the version in use, for the table
    if (!current) return
    let live = true
    const pull = async (split: 'dev' | 'heldout') => { const b = latestByVersion(bench, 'catalog', split).get(current); return b ? api<Benchmark>(`/api/benchmarks/${encodeURIComponent(b.id)}`).catch(() => null) : null }
    void Promise.all([pull('dev'), pull('heldout')]).then(([dev, heldout]) => { if (live) setFull({ dev, heldout }) })
    return () => { live = false }
  }, [bench, current])
  const titles = useMemo(() => new Map((catalog?.incidents ?? []).map(e => [e.id, e.title])), [catalog])
  const header = <PageHeader title="Your agent" supporting="The investigator in use, how it did, and the versions it could become. A new version goes live only if it is no worse on any test incident, and only if you say yes." />
  if (versions === undefined) return <div className="flex flex-col gap-6">{header}<Skeleton className="h-48 w-full" /></div>
  if (versions === null) return <div className="flex flex-col gap-6">{header}<Banner icon={<Icon name="cloud_off" />}>The versions could not be loaded. Try again in a moment.</Banner></div>
  const cur = versions.items.find(v => v.version === current)
  const modelInfo = (health as (typeof health & { model?: { policy: string; model_id: string | null; verified: boolean } }) | null)?.model
  const slot = health?.providers?.slots?.find(s => s.provider === 'openrouter')
  return <div className="flex flex-col gap-8">
    {header}
    <Reveal><div className="flex flex-col gap-4">
      <InUse version={cur} model={modelInfo?.model_id ?? null} unseen={resultOf(bench, current, 'heldout')} practice={resultOf(bench, current, 'dev')} />
      {waiting && <WaitingApproval shift={waiting} readOnly={readOnly} onDecided={load} />}
    </div></Reveal>
    <section aria-labelledby="learns-title" className="flex flex-col gap-3"><SectionHeader id="learns-title" title="How your agent learns" />
      <StaggerList className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2 min-[1200px]:grid-cols-4" gap={0.08}>
        {STEPS.map((s, i) => <Card key={s.text} variant="outlined" className="flex flex-col gap-2">
          <span className="grid size-10 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name={s.icon} size={22} /></span>
          <p className="m-0 text-body-m text-on-surface"><b className="font-medium">{i + 1}.</b> {s.text}</p></Card>)}
      </StaggerList></section>
    <section aria-labelledby="sets-title" className="flex flex-col gap-3"><SectionHeader id="sets-title" title="What it is tested on" />
      <FadeUp><Card variant="outlined" className="flex flex-col gap-3">{catalog === null ? <Skeleton className="h-40 w-full" /> : <TestedOn entries={catalog.incidents} results={full} />}</Card></FadeUp></section>
    <section aria-labelledby="history-title" className="flex flex-col gap-3"><SectionHeader id="history-title" title="Versions" supporting="Each version under the one it was built from, with how it did on the unseen and the practice incidents." />
      <Card variant="outlined" className="flex flex-col gap-4"><FamilyTree versions={versions} bench={bench} current={current} readOnly={readOnly} onSwitch={setSwitchTo} /></Card></section>
    <section aria-labelledby="model-title" className="flex flex-col gap-3"><SectionHeader id="model-title" title="Model" supporting="Every agent in a run uses the model picked on Investigate: the investigator, the repair agent and the improver." />
      <Card variant="outlined" className="flex flex-col gap-1">
        <p className="m-0 text-body-m text-on-surface">{health?.ai_investigator_available ? <>Automatic: Gemini, then OpenRouter. In use today: <span className="font-mono text-body-s">{modelInfo?.model_id ?? 'configured'}</span>.</> : (health?.ai_investigator_reason && !/INCIDENTIQ_|Set:/.test(health.ai_investigator_reason) ? health.ai_investigator_reason : 'No model is set up on this server.')}</p>
        {(budget?.available && budget.limited && budget.remaining != null) ? <p className="m-0 text-body-m text-on-surface-variant">Free requests left today: <b className="font-medium text-on-surface">{budget.remaining}</b>{budget.limit ? ` of ${budget.limit}` : slot?.day_limit ? ` of ${slot.day_limit}` : ''}. They reset at {budget.resets_at ?? '00:00 UTC'}.</p> : null}
      </Card></section>
    {switchTo && <SwitchDialog current={current} candidate={switchTo} titles={titles} open onClose={() => setSwitchTo(null)} onDone={load} />}
    <p className="m-0 text-label-m text-on-surface-variant"><Link href="/how-it-works">How the agent, the referee and the gate fit together</Link></p>
  </div>
}
