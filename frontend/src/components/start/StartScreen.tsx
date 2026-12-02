'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useApp } from '@/components/AppProvider'
import { CaseCard } from '@/components/cases/CaseCard'
import { useCaseSummaries } from '@/components/cases/useCaseSummaries'
import { DatasetCards } from './DatasetCards'
import { motion, Reveal, StaggerList, useReducedMotion, WordReveal } from '@/components/motion'
import { Banner, Button, Card, LinkButton, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { TOUR_CASE } from '@/config/featured'
import { listRuns, startLive } from '@/lib/live'
import { dur, ease } from '@/lib/theme'

const WAYS: { id: 'outage' | 'system' | 'demo'; icon: string; title: string; text: ReactNode; action: string }[] = [
  { id: 'outage', icon: 'campaign', title: 'A public outage', text: 'Someone else\u2019s service is down and you have only their status updates. Paste them and see what is proven and what is still unknown.', action: 'Paste updates' },
  { id: 'system', icon: 'upload_file', title: 'Your own system', text: 'You have logs or metrics from an incident. Upload the files and get health, an investigation and a referee\u2019s check.', action: 'Upload files' },
  { id: 'demo', icon: 'smart_display', title: 'Watch a demo', text: 'Real AWS data from the public PetShop dataset: a fault was injected, the metrics stream in, and the whole loop runs on screen. One click, one case.', action: 'Start the demo' },
]

/** First screen: one question, three ways in, then the latest cases. */
export function StartScreen() {
  const { incidents, loaded, connected, health } = useApp()
  const router = useRouter()
  const reduce = useReducedMotion()
  const readOnly = !!health?.read_only
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const recent = useMemo(() => [...incidents].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6), [incidents])
  const { summaries } = useCaseSummaries(recent)
  useEffect(() => { if (readOnly) listRuns().then(r => setSaved(r[0]?.id ?? null)).catch(() => setSaved(null)) }, [readOnly])

  const demo = async () => {
    if (readOnly) { router.push(saved ? `/live?run=${encodeURIComponent(saved)}` : '/live'); return }
    setBusy(true); setError('')
    try {
      let run
      try { run = await startLive(30, { issue: TOUR_CASE, fullLoop: false }) } catch { run = await startLive(30, { fullLoop: false }) }
      router.push(`/live?run=${encodeURIComponent(run.id)}`)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }

  return <div className="space-y-10">
    <section className="max-w-[860px]" aria-labelledby="start-title">
      <h1 id="start-title" className="m-0 text-headline-m text-on-surface"><WordReveal text="What broke?" /></h1>
      <motion.p initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: dur.long1, ease: ease.decelerate }}
        className="m-0 mt-1 max-w-[72ch] text-body-l text-on-surface-variant">
        Bring the evidence. An agent investigates, a referee with no AI checks every claim, and you get a cause you can trust or an honest &ldquo;not proven&rdquo;.</motion.p>
    </section>

    {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}

    <section aria-label="Three ways in">
      <StaggerList className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-3 min-[840px]:gap-6" gap={0.1} delay={0.4}>
        {WAYS.map(w => <Card key={w.id} variant="elevated" large className="flex h-full flex-col gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name={w.icon} size={28} /></span>
          <h2 className="m-0 text-title-l text-on-surface">{w.title}</h2>
          <p className="m-0 flex-1 text-body-m text-on-surface-variant">{w.text}</p>
          <div className="pt-1">{w.id === 'demo'
            ? <Button variant="filled" onClick={demo} disabled={busy || (!connected && !readOnly)} icon={<Icon name={busy ? 'progress_activity' : 'play_arrow'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{readOnly ? 'Replay a saved run' : busy ? 'Starting\u2026' : w.action}</Button>
            : <LinkButton variant="filled" href={w.id === 'outage' ? '/new/outage' : '/new/system'} icon={<Icon name={w.id === 'outage' ? 'edit_note' : 'upload'} size={18} />}>{w.action}</LinkButton>}</div>
        </Card>)}
      </StaggerList>
      <p className="mb-0 mt-3 text-body-s text-on-surface-variant">The demo uses the investigator model and today&rsquo;s free requests. When they are used up, the saved runs still replay on the Live screen.</p>
    </section>

    <DatasetCards />
    <section aria-labelledby="recent-title">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="recent-title" className="m-0 text-title-l text-on-surface">Recent cases</h2>
        <Link href="/cases" className="text-label-l">Browse all cases</Link>
      </div>
      {!loaded ? <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-[240px] rounded-md" />)}</div>
        : !connected ? <Card variant="outlined" className="flex items-center gap-3 text-body-m text-on-surface-variant"><Icon name="cloud_off" />The investigation service did not answer, so recent cases cannot be shown. Try again in a moment.</Card>
        : recent.length === 0 ? <Reveal><Card variant="outlined" className="flex flex-wrap items-center gap-3 text-body-m text-on-surface-variant"><Icon name="inbox" />No case yet. Pick one of the three ways in above.</Card></Reveal>
        : <StaggerList className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3" gap={0.05}>{recent.map(i => <CaseCard key={i.id} incident={i} summary={summaries[i.id]} />)}</StaggerList>}
    </section>
  </div>
}
