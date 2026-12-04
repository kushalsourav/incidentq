'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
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

/** Every chapter is on the page from the first render. The replay above keeps its own play and skip controls; nothing here waits for it. */
function Gate({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion()
  return <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.long1, ease: ease.decelerate }}>{children}</motion.div>
}
const SHORT: Record<ChapterId, string> = { alert: 'What broke', investigation: 'Replay', verdict: 'Verdict', 'getting-better': 'Versions' }

/** Vertical stepper on expanded screens and up; primary tabs on compact and medium. The current step follows scrolling. */
function ChapterNav({ layout }: { layout: 'stepper' | 'tabs' }) {
  const [active, setActive] = useState<ChapterId>('alert')
  useEffect(() => {
    const els = CHAPTERS.map(c => document.getElementById(`chapter-${c.id}`)).filter((e): e is HTMLElement => !!e)
    const io = new IntersectionObserver(entries => { entries.filter(e => e.isIntersecting).forEach(e => setActive(e.target.getAttribute('data-chapter') as ChapterId)) }, { rootMargin: '-35% 0px -55% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [])
  const idx = CHAPTERS.findIndex(c => c.id === active)
  const stateOf = (i: number): StepState => (i === idx ? 'current' : i < idx ? 'done' : 'upcoming')
  if (layout === 'tabs') return <div className="sticky top-16 z-20 -mx-4 mb-4 bg-surface px-4 min-[600px]:-mx-6 min-[600px]:px-6"><Tabs ariaLabel="Chapters" variant="primary" value={active} onChange={id => scrollToChapter(id)}
    items={CHAPTERS.map(c => ({ value: c.id, label: SHORT[c.id], icon: <Icon name={['campaign', 'play_circle', 'gavel', 'trending_up'][c.n - 1]} size={22} fill={c.id === active} /> }))} /></div>
  return <div className="sticky top-24 rounded-md bg-surface-container-low p-4"><VerticalStepper ariaLabel="Chapters" onSelect={id => scrollToChapter(id as ChapterId)}
    steps={CHAPTERS.map((c, i) => ({ id: c.id, label: c.title, state: stateOf(i), supporting: undefined }))} /></div>
}

function CaseChapters() {
  const { run } = useCase()
  const noCause = !!run?.answer && run.answer.status !== 'diagnosed'
  return <>
    <Chapter id="alert" n={1} title="What broke"><AlertChapter /></Chapter>
    <Chapter id="investigation" n={2} title="The investigation"><InvestigationReplay /></Chapter>
    <Chapter id="verdict" n={3} title={noCause ? 'No cause named' : 'The verdict'}><Gate><VerdictChapter /></Gate></Chapter>
    <Chapter id="getting-better" n={4} title="Getting better"><Gate><VersionRace /><ImproveLinks /></Gate></Chapter>
  </>
}

export function CaseFile({ incidentId }: { incidentId: string }) {
  const { incidents, loaded, connected } = useApp()
  const asked = incidents.find(i => i.id === incidentId)
  // A live replay is a copy of an incident. Its page is the original's page, which lists the runs of every replay and opens the newest.
  const original = asked?.provenance?.replay_of ? incidents.find(i => i.id === asked.provenance?.replay_of) : undefined
  const incident = original ?? asked
  const router = useRouter()
  useEffect(() => { if (original) router.replace(`/incidents/${encodeURIComponent(original.id)}`) }, [original, router])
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
    action={<Link href="/incidents" className="state-layer inline-flex h-10 items-center gap-2 rounded-full border border-outline px-6 text-label-l no-underline hover:no-underline">Back to all cases</Link>}>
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
