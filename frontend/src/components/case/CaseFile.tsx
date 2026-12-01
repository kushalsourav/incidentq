'use client'
import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '@/components/AppProvider'
import { motion, Reveal, useReducedMotion } from '@/components/motion'
import { Button, EmptyState, Skeleton, Tabs, VerticalStepper, type StepState } from '@/components/ui'
import { Icon, SearchX } from '@/components/ui/icons'
import { Grid12 } from '@/components/shell'
import { useCaseSummary } from '@/components/cases/useCaseSummaries'
import { clearCaseCache } from '@/lib/cases'
import { dur, ease } from '@/lib/theme'
import { AlertChapter } from './AlertChapter'
import { CaseProvider, CHAPTERS, scrollToChapter, useCase, type ChapterId } from './CaseContext'
import { CrossExamination } from './CrossExamination'
import { InvestigationReplay } from './InvestigationReplay'
import { VerdictChapter } from './VerdictChapter'
import { VersionRace } from './VersionRace'
import { ImproveLinks } from './ImproveLinks'
import { Glance } from './Glance'

/** Chapter wrapper: anchor, overline, title, reveal on scroll. */
export function Chapter({ id, n, title, children }: { id: ChapterId; n: number; title: string; children: ReactNode }) {
  return <section id={`chapter-${id}`} data-chapter={id} aria-labelledby={`h-${id}`} className="scroll-mt-32 py-8 first:pt-0">
    <Reveal>
      <div className="mb-6"><div className="text-label-m text-primary">Chapter {n}</div><h2 id={`h-${id}`} className="m-0 text-headline-s text-on-surface">{title}</h2></div>
    </Reveal>
    {children}
  </section>
}

/**
 * Keeps the verdict out of sight until the replay has ended, was skipped, or the reader has lingered on the locked chapter
 * (so the page is never stuck). While locked, the real chapter is not rendered at all.
 */
function Gate({ children }: { children: ReactNode }) {
  const { run, steps, replay, replayDone, unlock, skipReplay } = useCase()
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const locked = !!run && steps.status === 'ready' && replay.steps.length > 0 && !replayDone
  useEffect(() => {
    if (!locked || !ref.current) return
    let timer = 0
    const io = new IntersectionObserver(([e]) => { window.clearTimeout(timer); if (e.isIntersecting) timer = window.setTimeout(unlock, 3000) }, { threshold: 0.5 })
    io.observe(ref.current)
    const tour = (e: Event) => { if ((e as CustomEvent<{ action: string }>).detail?.action === 'unlock') unlock() }
    window.addEventListener('iiq:tour', tour)
    return () => { window.clearTimeout(timer); io.disconnect(); window.removeEventListener('iiq:tour', tour) }
  }, [locked, unlock])
  if (!locked) return <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.long1, ease: ease.decelerate }}>{children}</motion.div>
  return <div ref={ref} className="grid min-h-[240px] place-items-center rounded-md bg-surface-container-highest p-6 text-center">
    <div className="max-w-sm"><Icon name="lock" size={32} className="text-on-surface-variant" /><p className="m-0 mb-4 mt-2 text-title-m text-on-surface">Finish or skip the replay to see this</p>
      <Button variant="text" onClick={() => { skipReplay(); unlock() }}>Skip to verdict</Button></div>
  </div>
}

const SHORT: Record<ChapterId, string> = { alert: 'Alert', investigation: 'Replay', verdict: 'Verdict', 'cross-examination': 'Judge', 'getting-better': 'Versions' }

/** Vertical stepper on expanded screens and up; primary tabs on compact and medium. The current step follows scrolling. */
function ChapterNav({ layout }: { layout: 'stepper' | 'tabs' }) {
  const { replayDone, steps, replay } = useCase()
  const [active, setActive] = useState<ChapterId>('alert')
  useEffect(() => {
    const els = CHAPTERS.map(c => document.getElementById(`chapter-${c.id}`)).filter((e): e is HTMLElement => !!e)
    const io = new IntersectionObserver(entries => { entries.filter(e => e.isIntersecting).forEach(e => setActive(e.target.getAttribute('data-chapter') as ChapterId)) }, { rootMargin: '-35% 0px -55% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [])
  const idx = CHAPTERS.findIndex(c => c.id === active)
  const hasReplay = steps.status === 'ready' && replay.steps.length > 0
  const stateOf = (i: number): StepState => (i === idx ? 'current' : i < idx ? 'done' : i >= 2 && hasReplay && !replayDone ? 'locked' : 'upcoming')
  if (layout === 'tabs') return <div className="sticky top-16 z-20 -mx-4 mb-4 bg-surface px-4 min-[600px]:-mx-6 min-[600px]:px-6"><Tabs ariaLabel="Chapters" variant="primary" value={active} onChange={id => scrollToChapter(id)}
    items={CHAPTERS.map(c => ({ value: c.id, label: SHORT[c.id], icon: <Icon name={['campaign', 'play_circle', 'gavel', 'balance', 'trending_up'][c.n - 1]} size={22} fill={c.id === active} /> }))} /></div>
  return <div className="sticky top-24 rounded-md bg-surface-container-low p-4"><VerticalStepper ariaLabel="Chapters" onSelect={id => scrollToChapter(id as ChapterId)}
    steps={CHAPTERS.map((c, i) => ({ id: c.id, label: c.title, state: stateOf(i), supporting: stateOf(i) === 'locked' ? 'Opens after the replay' : undefined }))} /></div>
}

function CaseChapters() {
  const { run, replayDone, steps, replay } = useCase()
  const unlocked = replayDone || steps.status !== 'ready' || replay.steps.length === 0
  const noCause = unlocked && !!run?.answer && run.answer.status !== 'diagnosed'
  return <>
    <Chapter id="alert" n={1} title="The alert"><AlertChapter /></Chapter>
    <Chapter id="investigation" n={2} title="The investigation"><InvestigationReplay /></Chapter>
    <Chapter id="verdict" n={3} title={noCause ? 'No cause named' : 'The verdict'}><Gate><VerdictChapter /></Gate></Chapter>
    <Chapter id="cross-examination" n={4} title="The cross-examination"><Gate><CrossExamination /></Gate></Chapter>
    <Chapter id="getting-better" n={5} title="Getting better"><Gate><VersionRace /><ImproveLinks /></Gate></Chapter>
  </>
}

export function CaseFile({ incidentId }: { incidentId: string }) {
  const { incidents, loaded, connected } = useApp()
  const incident = incidents.find(i => i.id === incidentId)
  const [reloadKey, setReloadKey] = useState(0)
  const { summary, error } = useCaseSummary(incident, reloadKey)
  useEffect(() => {
    const changed = () => { clearCaseCache(); setReloadKey(k => k + 1) }
    window.addEventListener('iiq:case-changed', changed)
    return () => window.removeEventListener('iiq:case-changed', changed)
  }, [])
  const [wide, setWide] = useState(true)
  useEffect(() => { const q = window.matchMedia('(min-width: 840px)'); const f = () => setWide(q.matches); f(); q.addEventListener('change', f); return () => q.removeEventListener('change', f) }, [])

  const skeleton = <div className="space-y-4"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-5 w-1/3" /><Skeleton className="h-72 w-full" /></div>
  if (!loaded) return skeleton
  if (!incident) return <div className="mx-auto max-w-[760px] py-12"><EmptyState icon={<SearchX size={28} />} title={connected ? 'This case is not in the archive' : 'The case archive is not reachable'}
    action={<Link href="/cases" className="state-layer inline-flex h-10 items-center gap-2 rounded-full border border-outline px-6 text-label-l no-underline hover:no-underline">Back to all cases</Link>}>
    {connected ? 'It may have been merged into another case or removed.' : 'Try again in a moment.'}</EmptyState></div>
  if (error) return <div className="mx-auto max-w-[760px] py-12"><EmptyState tone="danger" icon={<SearchX size={28} />} title="This case could not be opened" action={<Button variant="outlined" onClick={() => location.reload()}>Try again</Button>}>{error}</EmptyState></div>
  if (!summary) return skeleton

  return <CaseProvider incident={incident} summary={summary}>
    <Glance />
    {!wide && <ChapterNav layout="tabs" />}
    <Grid12>
      {wide && <div className="col-span-3"><ChapterNav layout="stepper" /></div>}
      <div className={wide ? 'col-span-9 min-w-0' : 'col-span-4 min-w-0 min-[600px]:col-span-8'}><CaseChapters /></div>
    </Grid12>
  </CaseProvider>
}
