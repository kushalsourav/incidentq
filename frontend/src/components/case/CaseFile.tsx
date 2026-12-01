'use client'
import Link from 'next/link'
import { ArrowLeft, SearchX } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '@/components/AppProvider'
import { motion, Reveal, useScroll, useSpring, useReducedMotion } from '@/components/motion'
import { Button, EmptyState, Skeleton } from '@/components/ui'
import { useCaseSummary } from '@/components/cases/useCaseSummaries'
import { AlertChapter } from './AlertChapter'
import { CaseProvider, CHAPTERS, scrollToChapter, useCase, type ChapterId } from './CaseContext'
import { CrossExamination } from './CrossExamination'
import { InvestigationReplay } from './InvestigationReplay'
import { VerdictChapter } from './VerdictChapter'
import { VersionRace } from './VersionRace'

/** Chapter wrapper: anchor, number, serif title, reveal on scroll. */
export function Chapter({ id, n, title, children }: { id: ChapterId; n: number; title: string; children: ReactNode }) {
  return <section id={`chapter-${id}`} data-chapter={id} aria-labelledby={`h-${id}`} className="scroll-mt-28 py-12 max-[1020px]:py-8">
    <Reveal>
      <div className="mb-6 flex items-baseline gap-3"><span className="font-mono text-xs uppercase tracking-[.2em] text-proof">Chapter {n}</span>
        <h2 id={`h-${id}`} className="font-display text-[clamp(30px,4vw,44px)] font-normal leading-none">{title}</h2></div>
    </Reveal>
    {children}
  </section>
}

/**
 * Keeps the verdict out of sight until the replay has ended, was skipped, or the reader has lingered on the locked chapter
 * (so the page is never stuck). While locked, the real chapter is not rendered at all: no blurred text to read around.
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
  if (!locked) return <motion.div initial={reduce ? false : { opacity: 0, filter: 'blur(12px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} transition={{ duration: 0.9 }}>{children}</motion.div>
  return <div ref={ref} className="relative min-h-[300px] overflow-hidden rounded-2xl border border-dashed border-hairline">
    <div aria-hidden className="space-y-3 p-6 opacity-60 blur-[6px]">{[92, 78, 85, 60].map((w, i) => <div key={i} className="h-6 rounded-md bg-surface-3" style={{ width: `${w}%` }} />)}<div className="h-24 rounded-xl bg-surface-2" /></div>
    <div className="absolute inset-0 grid place-items-center bg-bg/40 p-6 text-center">
      <div className="max-w-sm"><p className="mb-3 mt-0 font-display text-[26px] leading-tight">Finish or skip the replay to see the verdict</p>
        <Button onClick={() => { skipReplay(); unlock() }}>Skip to the verdict</Button></div>
    </div>
  </div>
}

/** Sticky chapter rail on desktop (a line fills as you scroll) and a horizontal scroller on small screens. */
function ChapterRail({ containerRef }: { containerRef: React.RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState<ChapterId>('alert')
  const { scrollYProgress } = useScroll({ target: containerRef, offset: ['start 35%', 'end 65%'] })
  const fill = useSpring(scrollYProgress, { stiffness: 120, damping: 28 })
  useEffect(() => {
    const els = CHAPTERS.map(c => document.getElementById(`chapter-${c.id}`)).filter((e): e is HTMLElement => !!e)
    const io = new IntersectionObserver(entries => {
      entries.filter(e => e.isIntersecting).forEach(e => setActive(e.target.getAttribute('data-chapter') as ChapterId))
    }, { rootMargin: '-35% 0px -55% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [])
  const idx = CHAPTERS.findIndex(c => c.id === active)
  return <>
    <nav aria-label="Chapters" className="sticky top-24 hidden h-fit w-[190px] shrink-0 self-start min-[1021px]:block">
      <div className="relative pl-6">
        <div className="absolute bottom-2 left-[7px] top-2 w-px bg-hairline" />
        <motion.div className="absolute left-[7px] top-2 w-px origin-top bg-proof shadow-[0_0_8px_var(--color-proof)]" style={{ scaleY: fill, bottom: 8 }} />
        <ol className="m-0 flex list-none flex-col gap-5 p-0">
          {CHAPTERS.map((c, i) => <li key={c.id}>
            <button type="button" onClick={() => scrollToChapter(c.id)} aria-current={active === c.id ? 'step' : undefined}
              className={'relative text-left text-[13px] transition-colors ' + (active === c.id ? 'text-fg' : i < idx ? 'text-fg-2' : 'text-fg-3 hover:text-fg-2')}>
              <span className={'absolute -left-6 top-[3px] size-[15px] rounded-full border-2 transition-all ' + (i <= idx ? 'border-proof bg-proof/30' : 'border-hairline bg-bg') + (active === c.id ? ' shadow-glow-proof' : '')} />
              <span className="mr-1.5 font-mono text-xs text-fg-3">{c.n}</span>{c.title}</button>
          </li>)}
        </ol>
      </div>
    </nav>
    <nav aria-label="Chapters" className="sticky top-14 z-20 -mx-4 mb-2 overflow-x-auto border-b border-hairline bg-bg/85 px-4 backdrop-blur-xl min-[1021px]:hidden">
      <ol className="m-0 flex min-w-max list-none gap-1 p-0 py-2">
        {CHAPTERS.map(c => <li key={c.id}><button type="button" onClick={() => scrollToChapter(c.id)} aria-current={active === c.id ? 'step' : undefined}
          className={'rounded-full px-3 py-1 text-[13px] whitespace-nowrap transition-colors ' + (active === c.id ? 'bg-proof-soft text-proof' : 'text-fg-3')}>{c.n} {c.title}</button></li>)}
      </ol>
    </nav>
  </>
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
    <Chapter id="getting-better" n={5} title="Getting better"><Gate><VersionRace /></Gate></Chapter>
  </>
}

export function CaseFile({ incidentId }: { incidentId: string }) {
  const { incidents, loaded, connected } = useApp()
  const incident = incidents.find(i => i.id === incidentId)
  const { summary, error } = useCaseSummary(incident)
  const container = useRef<HTMLDivElement>(null)

  if (!loaded) return <div className="mx-auto max-w-[1100px] space-y-4 px-6 py-12"><Skeleton className="h-14 w-2/3" /><Skeleton className="h-6 w-1/3" /><Skeleton className="h-72 w-full" /></div>
  if (!incident) return <div className="mx-auto max-w-[760px] px-6 py-16"><EmptyState tone="neutral" icon={<SearchX size={22} />} title={connected ? 'This case is not in the archive' : 'The case archive is not reachable'}
    action={<Link href="/" className="ghost no-underline hover:no-underline"><ArrowLeft size={14} /> Back to all cases</Link>}>
    {connected ? 'It may have been merged into another case or removed.' : 'Try again in a moment.'}</EmptyState></div>
  if (error) return <div className="mx-auto max-w-[760px] px-6 py-16"><EmptyState tone="danger" icon={<SearchX size={22} />} title="This case could not be opened" action={<Button onClick={() => location.reload()}>Try again</Button>}>{error}</EmptyState></div>
  if (!summary) return <div className="mx-auto max-w-[1100px] space-y-4 px-6 py-12"><Skeleton className="h-14 w-2/3" /><Skeleton className="h-6 w-1/3" /><Skeleton className="h-72 w-full" /></div>

  return <CaseProvider incident={incident} summary={summary}>
    <div className="mx-auto flex max-w-[1500px] gap-10 px-6 pb-32 pt-6 max-[1020px]:block max-[1020px]:px-4">
      <ChapterRail containerRef={container} />
      <div ref={container} className="min-w-0 flex-1">
        <Link href="/" className="mb-2 inline-flex items-center gap-1.5 text-[13px] text-fg-3 no-underline hover:text-fg hover:no-underline"><ArrowLeft size={14} /> All cases</Link>
        <CaseChapters />
      </div>
    </div>
  </CaseProvider>
}
