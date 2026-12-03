'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { StaggerList, motion, useReducedMotion } from '@/components/motion'
import { Banner, Button, Card, Chip, Dialog, SegmentedButton, Select, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { listTitle } from '@/lib/cases'
import { DATASET_ICON, dataTypeIcon, getCandidates, getCatalog, incidentLine, SPEEDS, type DatasetCard, type ReplayCandidate } from '@/lib/datasets'
import { ensureJudgeCode } from '@/lib/judgeCode'
import { startLive } from '@/lib/live'
import { startShift } from '@/lib/shift'
import { dur, ease } from '@/lib/theme'
/** The datasets in the catalog that can be streamed or browsed. Public outages and your own files have their own cards in the first row. */
const SHOWN = ['petshop', 'controlled', 'loghub']
export function DatasetCards() {
  const { connected, health } = useApp()
  const readOnly = !!health?.read_only
  const [cards, setCards] = useState<DatasetCard[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<DatasetCard | null>(null)
  useEffect(() => { if (!connected) return; getCatalog().then(c => { setCards(c.filter(d => SHOWN.includes(d.id))); setFailed(false) }).catch(() => setFailed(true)) }, [connected])
  return <section aria-labelledby="datasets-title" className="space-y-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="datasets-title" className="m-0 text-title-l text-on-surface">Pick a dataset</h2>
      <span className="text-body-s text-on-surface-variant">Stream an unseen case live, or browse what is already here.</span>
    </div>
    {failed || (!connected && cards === null) ? <Card variant="outlined" className="flex items-center gap-3 text-body-m text-on-surface-variant"><Icon name="cloud_off" />The list of datasets could not be loaded. Try again in a moment.</Card>
      : cards === null ? <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-3 min-[840px]:gap-6">{[0, 1, 2].map(i => <Skeleton key={i} className="h-[300px] rounded-md" />)}</div>
        : <StaggerList className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-3 min-[840px]:gap-6" gap={0.08} delay={0.1}>
          {cards.map(d => <DatasetCardView key={d.id} d={d} readOnly={readOnly} onRun={() => setOpen(d)} />)}</StaggerList>}
    <RunLiveDialog dataset={open} onClose={() => setOpen(null)} />
  </section>
}
function DatasetCardView({ d, readOnly, onRun }: { d: DatasetCard; readOnly: boolean; onRun: () => void }) {
  const blocked = readOnly ? 'This is a read-only demo, so nothing new can be streamed.' : d.replayable ? null : d.reason
  return <Card variant="outlined" large className="flex h-full flex-col gap-3" aria-label={d.name}>
    <div className="flex items-center gap-3">
      <span className="grid size-12 shrink-0 place-items-center rounded-full bg-secondary-container text-on-secondary-container"><Icon name={DATASET_ICON[d.id] ?? 'database'} size={28} /></span>
      <h3 className="m-0 text-title-l text-on-surface">{d.name}</h3>
    </div>
    <p className="m-0 flex-1 text-body-m text-on-surface-variant">{d.summary}</p>
    <div className="flex flex-wrap gap-2">
      <Chip icon={<Icon name={dataTypeIcon(d.data_type)} size={18} />}>{d.data_type}</Chip>
      <Chip>{incidentLine(d)}</Chip>
      {d.scenarios.length > 1 && <Chip>{d.scenarios.length} traffic scenarios</Chip>}
    </div>
    <p className="m-0 text-body-s text-on-surface-variant">{d.source}{d.licence ? ` · ${d.licence}` : ''}</p>
    {blocked && <p className="m-0 flex items-center gap-2 text-body-s text-on-surface-variant"><Icon name="info" size={18} />{blocked}</p>}
    <div className="flex flex-wrap gap-2 pt-1">
      <Button variant="filled" disabled={!!blocked} onClick={onRun} icon={<Icon name="play_arrow" size={18} />}>Run live</Button>
      {d.browse && d.incidents > 0 && <Link href={`/cases?tab=${d.browse}`} className="inline-flex h-10 items-center justify-center rounded-full px-6 text-label-l text-primary no-underline hover:no-underline state-layer">Browse cases</Link>}
    </div>
  </Card>
}
/** Choose a scenario, then either a surprise (the next unseen case) or a specific one, and a speed. Starts the live run and opens it. */
function RunLiveDialog({ dataset, onClose }: { dataset: DatasetCard | null; onClose: () => void }) {
  const router = useRouter()
  const reduce = useReducedMotion()
  const { incidents, health } = useApp()
  const [scenario, setScenario] = useState('')
  const [mode, setMode] = useState<'surprise' | 'pick'>('surprise')
  const [items, setItems] = useState<ReplayCandidate[] | null>(null)
  const [issue, setIssue] = useState('')
  const [speed, setSpeed] = useState<number>(SPEEDS[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = dataset?.id
  useEffect(() => { setScenario(''); setMode('surprise'); setIssue(''); setError(''); setItems(null); setBusy(false) }, [id])
  useEffect(() => {
    if (!id) return
    let live = true
    setItems(null); setIssue('')
    getCandidates(id, scenario || undefined).then(r => { if (live) setItems(r) }).catch(() => { if (live) setItems([]) })
    return () => { live = false }
  }, [id, scenario])
  const titles = useMemo(() => new Map(incidents.map(i => [i.id, listTitle(i)])), [incidents])
  const left = health?.judge?.enabled && health.judge.usage ? health.judge.usage.investigation.limit - health.judge.usage.investigation.used : null
  const empty = items !== null && items.length === 0
  const go = async () => {
    if (!dataset) return
    setError('')
    if (health?.judge?.enabled && !(await ensureJudgeCode())) return  // judge mode: the code comes first, then the run
    setBusy(true)
    try {
      const run = await startLive(speed, { dataset: dataset.id, scenario: scenario || undefined, issue: mode === 'pick' && issue ? issue : undefined, fullLoop: false })
      router.push(`/live?run=${encodeURIComponent(run.id)}`)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }
  const goShift = async () => {
    if (!dataset) return
    setError('')
    if (health?.judge?.enabled && !(await ensureJudgeCode())) return
    setBusy(true)
    try { router.push(`/live?shift=${encodeURIComponent((await startShift(5, undefined, scenario || undefined)).id)}`) } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }
  const scenarios = dataset?.scenarios ?? []
  return <Dialog open={!!dataset} onClose={onClose} title={dataset ? `Run ${dataset.name} live` : 'Run live'} icon={<Icon name="stream" size={24} />}
    actions={<><Button variant="text" onClick={onClose}>Cancel</Button>
      {dataset?.id === 'petshop' && <Button variant="tonal" disabled={busy} icon={<Icon name="local_fire_department" size={18} />} onClick={() => void goShift()} title="Five unseen incidents one after another, then the improver learns from the failures. You decide whether to promote what it drafts.">Start a shift of 5</Button>}
      <Button variant="filled" disabled={busy || empty || (mode === 'pick' && !issue) || items === null} onClick={() => void go()} icon={<Icon name={busy ? 'progress_activity' : 'play_arrow'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{busy ? 'Starting\u2026' : 'Start'}</Button></>}>
    <div className="space-y-4">
      <p className="m-0">The case streams in as it happened. The rules watch it, the investigator looks into it once something changes, and nothing here shows the known answer.</p>
      {scenarios.length > 1 && <div className="space-y-1"><span className="text-label-l text-on-surface">Traffic scenario</span>
        <div className="overflow-x-auto"><SegmentedButton ariaLabel="Traffic scenario" value={scenario} onChange={setScenario}
          options={[{ value: '', label: 'Any' }, ...scenarios.filter(s => s.unseen > 0).map(s => ({ value: s.id, label: s.name, count: s.unseen }))]} /></div>
        <span className="text-body-s">The number is how many unseen cases the scenario has.</span></div>}
      <div className="space-y-1"><span className="text-label-l text-on-surface">Which case</span>
        <div><SegmentedButton ariaLabel="Which case" value={mode} onChange={setMode} options={[{ value: 'surprise', label: 'Surprise me (unseen case)', icon: <Icon name="casino" size={18} /> }, { value: 'pick', label: 'Pick a case' }]} /></div></div>
      {mode === 'pick' && (items === null ? <Skeleton className="h-10 w-full" />
        : <Select label="Case" aria-label="Case to stream" value={issue} onChange={e => setIssue(e.target.value)} className="w-full">
          <option value="">Choose a case</option>
          {items.map(c => <option key={c.id} value={c.id}>{titles.get(c.id) ?? c.title}{c.replayed ? ' (streamed before)' : ''}</option>)}</Select>)}
      {empty && <Banner icon={<Icon name="info" />}>No unseen case is available{scenario ? ' for that scenario' : ''}.</Banner>}
      <div className="space-y-1"><span className="text-label-l text-on-surface">Speed</span>
        <div><SegmentedButton ariaLabel="Replay speed" value={String(speed)} onChange={v => setSpeed(Number(v))} options={SPEEDS.map(s => ({ value: String(s), label: `${s}×` }))} /></div>
        <span className="text-body-s">At 1× one minute of the data takes one second.</span></div>
      {left != null && <p className="m-0 text-body-s">Runs left today for all judges: {Math.max(0, left)}.</p>}
      {error && <motion.p role="alert" initial={reduce ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.short4, ease: ease.decelerate }} className="m-0 text-error">{error}</motion.p>}
    </div>
  </Dialog>
}
