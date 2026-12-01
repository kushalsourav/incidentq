'use client'
import { Gavel, Lock, Minus, RotateCw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, CountUp, DrawLine, FillBar, motion, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, EmptyState, Skeleton, Stamp } from '@/components/ui'
import { postJson, type Evaluation } from '@/lib/api'
import { cachedGet } from '@/lib/cases'
import { CHECKS, checkResult, EXPECTED_SOURCE, RESULT_WORDS, uncappedScore, verdictOf, type CheckResult } from '@/lib/judge'
import { easeOut, palette } from '@/lib/theme'
import { useCase } from './CaseContext'

const ROW_MS = 0.4

function Mark({ result, delay }: { result: CheckResult; delay: number }) {
  const reduce = useReducedMotion()
  const tone = result === 'pass' ? palette.success : result === 'fail' ? palette.danger : palette.fg3
  return <motion.span className="grid size-7 shrink-0 place-items-center rounded-full border" style={{ borderColor: tone, background: `color-mix(in srgb, ${tone} 14%, transparent)` }}
    initial={reduce ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay, type: 'spring', stiffness: 420, damping: 16 }}>
    {result === 'pass' ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden><DrawLine d="M5 12.5l4.5 4.5L19 7.5" stroke={tone} strokeWidth={3} delay={delay + 0.1} duration={0.3} /></svg>
      : result === 'fail' ? <X size={15} color={tone} aria-hidden /> : result === 'withheld' ? <Lock size={13} color={tone} aria-hidden /> : <Minus size={15} color={tone} aria-hidden />}
  </motion.span>
}

export function CrossExamination() {
  const { run, evaluation, scoring, replay, refresh } = useCase()
  const { health } = useApp()
  const reduce = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { once: true, amount: 0.35 })
  const [phase, setPhase] = useState<'idle' | 'counting' | 'ceiling' | 'clamped'>('idle')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [known, setKnown] = useState<{ open: boolean; ev: Evaluation | null; error: string }>({ open: false, ev: null, error: '' })

  const ev = evaluation.data
  const verdict = useMemo(() => verdictOf(run, ev, scoring), [run, ev, scoring])
  const uncapped = ev && ev.score_cap_applied ? uncappedScore(ev, scoring) : null
  const capped = !!ev?.score_cap_applied && uncapped != null && verdict.cap != null
  const rows = useMemo(() => CHECKS.map(c => ({ ...c, metric: ev?.metrics.find(m => m.id === c.id) })), [ev])
  const unsupported = useMemo(() => {
    const raw = ev?.metrics.find(m => m.id === 'unsupported_claim_rate')?.details?.unsupported
    return Array.isArray(raw) ? (raw as string[]) : []
  }, [ev])
  const flagged = useMemo(() => {
    const a = run?.answer
    if (!a) return []
    return unsupported.map(ref => {
      if (ref === 'root_cause') return { ref, text: a.root_cause ?? 'The root cause' }
      const [k, n] = ref.split(':'); const idx = Number(n)
      return k === 'claim' ? { ref, text: a.claims[idx]?.text ?? ref } : { ref, text: a.hypotheses[idx]?.statement ?? ref }
    })
  }, [unsupported, run])

  // score sequence: count up, ceiling drops, number clamps, stamp lands
  const total = rows.length * ROW_MS + 0.6
  useEffect(() => {
    if (!inView || !ev) return
    if (reduce) { setPhase('clamped'); return }
    const timers: number[] = [window.setTimeout(() => setPhase('counting'), total * 1000)]
    if (capped) { timers.push(window.setTimeout(() => setPhase('ceiling'), total * 1000 + 1500), window.setTimeout(() => setPhase('clamped'), total * 1000 + 2300)) }
    else timers.push(window.setTimeout(() => setPhase('clamped'), total * 1000 + 1000))
    return () => timers.forEach(window.clearTimeout)
  }, [inView, ev, capped, total, reduce])

  const evaluate = async () => {
    if (!run) return
    setBusy(true); setErr('')
    try { await postJson(`/api/investigations/${encodeURIComponent(run.id)}/evaluations`, {}); refresh(); setBusy(false) }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }
  const reveal = async () => {
    if (known.open) { setKnown(k => ({ ...k, open: false })); return }
    setKnown({ open: true, ev: null, error: '' })
    if (!ev) return
    try { const full = await cachedGet<Evaluation>(`/api/evaluations/${encodeURIComponent(ev.id)}`); setKnown({ open: true, ev: full, error: '' }) }
    catch (e) { setKnown({ open: true, ev: null, error: e instanceof Error ? e.message : String(e) }) }
  }

  if (!run) return <EmptyState icon={<Gavel size={22} />} title="Nothing to cross-examine">There is no saved investigation for this case.</EmptyState>
  if (!run.answer) return <EmptyState icon={<Gavel size={22} />} title="The judge has nothing to check">{run.status === 'limit_reached' ? 'The investigator ran out of steps without an answer, so there was no claim to test.' : 'This run saved no answer.'}</EmptyState>
  if (evaluation.status === 'loading') return <div className="space-y-3"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-64 w-full" /></div>
  if (evaluation.status === 'error') return <EmptyState tone="danger" icon={<Gavel size={22} />} title="The judge's findings could not be loaded">{evaluation.error}</EmptyState>
  if (!ev) return <EmptyState icon={<Gavel size={22} />} title="The judge has not looked at this run yet"
    action={!health?.read_only ? <Button variant="judge" disabled={busy} onClick={evaluate} icon={<RotateCw size={14} />}>{busy ? 'Checking…' : 'Have the judge check it'}</Button> : undefined}>
    The checks are deterministic code run over the saved steps and answer.{err && <span className="mt-2 block text-danger">{err}</span>}</EmptyState>

  const shown = phase === 'clamped' || phase === 'idle' ? verdict.score : capped ? uncapped : verdict.score
  const unlabeled = ev.verification_status === 'unverified'
  const capPct = verdict.cap ?? 40

  return <div ref={root} className="space-y-10">
    <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-8 max-[1020px]:grid-cols-1">
      <div>
        <p className="mt-0 flex items-center gap-2 text-[13px] text-judge"><Gavel size={15} /> An independent judge checks the AI&apos;s work.</p>
        <ul className="m-0 list-none space-y-2 p-0">
          {rows.map((r, i) => { const res = checkResult(r.metric); const d = inView ? i * ROW_MS : 0
            return <motion.li key={r.id} initial={reduce ? false : { opacity: 0, x: -16 }} animate={inView || reduce ? { opacity: 1, x: 0 } : { opacity: 0, x: -16 }} transition={{ delay: d, duration: 0.4, ease: easeOut }}
              className={'flex items-center gap-3 rounded-xl border bg-surface-1 px-3.5 py-2.5 ' + (res === 'fail' ? 'border-danger/40' : res === 'pass' ? 'border-hairline' : 'border-hairline opacity-80')}>
              <Mark result={res} delay={d + 0.15} />
              <div className="min-w-0 flex-1"><div className="text-[14px] text-fg">{r.title}</div>
                <div className="text-xs text-fg-3">{res === 'unverified' && r.id === 'root_cause_accuracy' ? 'This case has no known answer to compare with.' : RESULT_WORDS[res]}</div>
                {(res === 'pass' || res === 'fail') && r.metric?.value != null && <FillBar value={r.metric.value} tone={res === 'pass' ? 'success' : 'danger'} delay={d + 0.3} className="mt-1.5" height={4} />}</div>
            </motion.li> })}
        </ul>
        <p className="mb-0 mt-3 text-[13px] text-fg-3">The judge is deterministic code, not another AI.</p>
      </div>

      <div className="space-y-6">
        <div className="rounded-2xl border border-judge/30 bg-judge-soft p-6">
          <div className="text-xs uppercase tracking-[.18em] text-judge">The judge&apos;s ruling</div>
          <div data-tour="stamp" className="mt-3 min-h-[76px]">{phase === 'clamped' && <Stamp kind={verdict.kind} size="lg" delay={0.1}>{verdict.text}</Stamp>}</div>
          {phase === 'clamped' && verdict.kind === 'nocause' && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} className="mb-0 mt-4 text-[15px] text-fg">The case has a known cause, so &ldquo;not enough evidence&rdquo; counts as a miss.</motion.p>}
          {phase === 'clamped' && verdict.kind === 'declined' && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} className="mb-0 mt-4 text-[15px] text-fg">The evidence cannot support a cause, so declining to name one is the right answer.</motion.p>}
          <div className="mt-6 text-xs uppercase tracking-[.18em] text-fg-3">Score, for reference</div>
          {verdict.score == null ? <div className="mt-1 text-[22px] text-fg-2">Not scored</div> : <>
            <div className="mt-1 flex items-baseline gap-2 font-display text-[36px] leading-none text-fg-2">
              {phase === 'idle' ? <span className="text-fg-3">0</span> : <CountUp key={phase === 'clamped' && capped ? 'to-cap' : 'up'} value={shown ?? 0} from={phase === 'clamped' && capped ? uncapped ?? 0 : 0} duration={phase === 'clamped' && capped ? 0.5 : 1.2} decimals={0} />}
              <span className="text-[16px] text-fg-3">/ 100</span></div>
            <div className="relative mt-3 h-1.5 rounded-full bg-surface-3">
              <motion.div className="h-full rounded-full bg-judge/80" initial={reduce ? false : { width: 0 }} animate={{ width: `${Math.max(0, Math.min(100, phase === 'idle' ? 0 : phase === 'clamped' ? verdict.score : capped ? uncapped ?? 0 : verdict.score))}%` }}
                transition={{ duration: phase === 'clamped' && capped ? 0.5 : 1.2, ease: easeOut }} />
              {capped && (phase === 'ceiling' || phase === 'clamped') && <motion.div className="absolute -top-3 h-7 w-0.5 bg-danger shadow-[0_0_10px_var(--color-danger)]" style={{ left: `${capPct}%` }} initial={{ y: -24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }}>
                <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs text-danger">ceiling {capPct}</span></motion.div>}
            </div>
            {capped && phase === 'clamped' && <p className="mb-0 mt-3 text-[13px] text-fg-2">Counted up to {Math.round(uncapped as number)}, then held at {capPct} because a critical check failed.</p>}
            {unlabeled && <p className="mb-0 mt-3 text-[13px] text-fg-2">This score covers evidence and process quality only. Whether the root cause is right is not verified.</p>}
          </>}
        </div>

        <AnimatePresence>{flagged.length > 0 && inView && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: rows.length * ROW_MS }} className="rounded-2xl border border-danger/40 bg-danger-soft p-4">
          <div className="mb-2 text-xs uppercase tracking-[.18em] text-danger">Claims with no evidence behind them</div>
          {flagged.map((f, i) => <motion.div key={f.ref} initial={{ opacity: 0, x: -60, scale: 0.9 }} animate={{ opacity: 1, x: 0, scale: 1 }} transition={{ delay: rows.length * ROW_MS + 0.3 + i * 0.25, type: 'spring', stiffness: 160, damping: 18 }} className="mb-2 last:mb-0">
            <span className="relative inline text-[14px] text-fg-2">{f.text}
              <motion.span aria-hidden className="absolute left-0 right-0 top-1/2 h-px origin-left bg-danger" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: rows.length * ROW_MS + 0.9 + i * 0.25, duration: 0.5 }} /></span>
            <Badge tone="danger" className="ml-2">No evidence</Badge></motion.div>)}
        </motion.div>}</AnimatePresence>

        {replay.citedUnread.length > 0 && <p className="m-0 text-[13px] text-fg-3">{replay.citedUnread.length === 1 ? 'One cited line was' : `${replay.citedUnread.length} cited lines were`} never opened during the investigation.</p>}
      </div>
    </div>

    <div>
      {unlabeled ? <p className="m-0 text-[13px] text-fg-3">This case has no known answer, so the judge cannot say whether the root cause is right.</p>
        : <><Button onClick={reveal} aria-expanded={known.open}>{known.open ? 'Hide the known answer' : 'Reveal the case’s known answer'}</Button>
          <AnimatePresence>{known.open && <motion.div initial={{ opacity: 0, rotateX: -70 }} animate={{ opacity: 1, rotateX: 0 }} exit={{ opacity: 0, rotateX: -70 }} transition={{ duration: 0.55, ease: easeOut }} style={{ transformPerspective: 900, transformOrigin: 'top' }}
            className="mt-4 grid max-w-[900px] grid-cols-2 gap-4 rounded-2xl border border-judge/30 bg-surface-1 p-5 max-[760px]:grid-cols-1">
            <div><div className="mb-1 text-xs uppercase tracking-[.18em] text-judge">Known answer</div>
              {known.error ? <p className="m-0 text-[13px] text-danger">{known.error}</p> : !known.ev ? <Skeleton className="h-10 w-full" />
                : known.ev.ground_truth ? <><p className="m-0 text-[15px] text-fg">{known.ev.ground_truth.expected_outcome === 'root_cause' ? (known.ev.ground_truth.root_cause ?? 'A root cause is expected.') : known.ev.ground_truth.expected_outcome === 'healthy' ? 'Nothing is wrong: the case is healthy.' : 'The evidence cannot support a root cause.'}</p>
                  <p className="mb-0 mt-2 text-xs text-fg-3">Source: {EXPECTED_SOURCE(known.ev)}</p></>
                  : <p className="m-0 text-[13px] text-fg-3">The known answer is hidden for this held-out case.</p>}</div>
            <div><div className="mb-1 text-xs uppercase tracking-[.18em] text-claim">The AI&apos;s answer</div>
              <p className="m-0 text-[15px] text-fg">{run.answer.status === 'diagnosed' ? run.answer.root_cause : 'There is not enough evidence to name a cause.'}</p></div>
          </motion.div>}</AnimatePresence></>}
    </div>
  </div>
}
