'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, CountUp, motion, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, Card, CardHeader, CircularProgress, Divider, EmptyState, Icon, LinearProgress, Skeleton, Verdict } from '@/components/ui'
import { Gavel, RotateCw } from '@/components/ui/icons'
import { postJson, type Evaluation } from '@/lib/api'
import { cachedGet } from '@/lib/cases'
import { CHECKS, checkResult, EXPECTED_SOURCE, RESULT_WORDS, uncappedScore, verdictOf, type CheckResult } from '@/lib/judge'
import { dur, ease } from '@/lib/theme'
import { useCase } from './CaseContext'

const ROW_MS = 0.4
const MARK: Record<CheckResult, { icon: string; cls: string }> = {
  pass: { icon: 'check_circle', cls: 'text-success' }, fail: { icon: 'cancel', cls: 'text-error' },
  na: { icon: 'remove_circle_outline', cls: 'text-on-surface-variant' }, unverified: { icon: 'remove_circle_outline', cls: 'text-on-surface-variant' }, withheld: { icon: 'lock', cls: 'text-on-surface-variant' },
}

export function CrossExamination() {
  const { run, evaluation, scoring, replay, refresh } = useCase()
  const { health } = useApp()
  const reduce = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { once: true, amount: 0.3 })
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

  // the score counts up, a ceiling drops where a critical failure caps it, the number is clamped, and the verdict lands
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

  if (!run) return <EmptyState icon={<Gavel size={28} />} title="Nothing to cross-examine">There is no saved investigation for this case.</EmptyState>
  if (!run.answer) return <EmptyState icon={<Gavel size={28} />} title="The referee has nothing to check">{run.status === 'limit_reached' ? 'The investigator used all its lookups without an answer, so there was no claim to test.' : 'This run saved no answer.'}</EmptyState>
  if (evaluation.status === 'loading') return <div className="space-y-3"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-64 w-full" /></div>
  if (evaluation.status === 'error') return <EmptyState tone="danger" icon={<Gavel size={28} />} title="The referee's findings could not be loaded">{evaluation.error}</EmptyState>
  if (!ev) return <EmptyState icon={<Gavel size={28} />} title="The referee has not looked at this run yet"
    action={!health?.read_only ? <Button variant="tonal" disabled={busy} onClick={evaluate} icon={<RotateCw size={18} />}>{busy ? 'Checking…' : 'Have the referee check it'}</Button> : undefined}>
    The checks are deterministic code run over the saved steps and answer.{err && <span className="mt-2 block text-error">{err}</span>}</EmptyState>

  const score = verdict.score
  const shownScore = phase === 'clamped' || phase === 'idle' ? score : capped ? uncapped : score
  const unlabeled = ev.verification_status === 'unverified'
  const capPct = verdict.cap ?? 40
  const ringValue = score == null ? 0 : (phase === 'idle' ? 0 : phase === 'clamped' ? score : capped ? (uncapped ?? 0) : score) / 100

  return <div ref={root} className="grid grid-cols-1 gap-6 min-[840px]:grid-cols-12">
    <div className="min-w-0 min-[840px]:col-span-8">
      <p className="m-0 mb-3 flex items-center gap-2 text-body-m text-on-surface-variant"><Gavel size={20} /> An independent referee checks the AI&apos;s work.</p>
      <Card variant="outlined" className="!p-0">
        <ul className="m-0 list-none p-0">
          {rows.map((r, i) => { const res = checkResult(r.metric); const d = inView ? i * ROW_MS : 0; const m = MARK[res]
            return <motion.li key={r.id} initial={reduce ? false : { opacity: 0, x: -12 }} animate={inView || reduce ? { opacity: 1, x: 0 } : { opacity: 0, x: -12 }} transition={{ delay: d, duration: dur.medium2, ease: ease.decelerate }}
              className={'flex items-center gap-4 px-4 py-3 ' + (i > 0 ? 'border-t border-outline-variant ' : '') + (res === 'fail' ? 'bg-error-container/40' : '')}>
              <Icon name={m.icon} fill size={24} className={m.cls} />
              <div className="min-w-0 flex-1"><div className="text-body-l text-on-surface">{r.title}</div>
                <div className="text-body-s text-on-surface-variant">{res === 'unverified' && r.id === 'root_cause_accuracy' ? 'This case has no known answer to compare with.' : RESULT_WORDS[res]}</div>
                {(res === 'pass' || res === 'fail') && r.metric?.value != null && <LinearProgress value={r.metric.value} tone={res === 'pass' ? 'success' : 'error'} className="mt-2" label={r.title} />}</div>
            </motion.li> })}
        </ul>
      </Card>
      <p className="mb-0 mt-3 text-body-s text-on-surface-variant">The referee is deterministic code, not another AI.</p>

      <div className="mt-6">
        {unlabeled ? <p className="m-0 text-body-m text-on-surface-variant">This case has no known answer, so the referee cannot say whether the root cause is right.</p>
          : <><Button variant="outlined" onClick={reveal} aria-expanded={known.open} icon={<Icon name={known.open ? 'visibility_off' : 'visibility'} size={20} />}>{known.open ? 'Hide the known answer' : 'Reveal the case’s known answer'}</Button>
            <AnimatePresence>{known.open && <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: dur.medium3, ease: ease.decelerate }} className="mt-4">
              <Card variant="outlined" className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-2">
                <div><div className="text-label-m text-warning">Known answer</div>
                  {known.error ? <p className="m-0 text-body-m text-error">{known.error}</p> : !known.ev ? <Skeleton className="mt-1 h-10 w-full" />
                    : known.ev.ground_truth ? <><p className="m-0 mt-1 text-body-l text-on-surface">{known.ev.ground_truth.expected_outcome === 'root_cause' ? (known.ev.ground_truth.root_cause ?? 'A root cause is expected.') : known.ev.ground_truth.expected_outcome === 'healthy' ? 'Nothing is wrong: the case is healthy.' : 'The evidence cannot support a root cause.'}</p>
                      <p className="mb-0 mt-2 text-body-s text-on-surface-variant">Source: {EXPECTED_SOURCE(known.ev)}</p></>
                      : <p className="m-0 text-body-m text-on-surface-variant">The known answer is hidden for this unseen case.</p>}</div>
                <div><div className="text-label-m text-tertiary">The AI&apos;s answer</div><p className="m-0 mt-1 text-body-l text-on-surface">{run.answer.status === 'diagnosed' ? run.answer.root_cause : 'There is not enough evidence to name a cause.'}</p></div>
              </Card></motion.div>}</AnimatePresence></>}
      </div>
    </div>

    <div className="min-w-0 space-y-4 min-[840px]:col-span-4">
      <Card variant="elevated" large>
        <CardHeader overline="The referee's ruling" title="Verdict" />
        <div data-tour="stamp" className="mt-4 min-h-14">{phase === 'clamped' && <Verdict kind={verdict.kind} size="lg" tone={verdict.tone} delay={0.05}>{verdict.text}</Verdict>}</div>
        {phase === 'clamped' && verdict.kind === 'nocause' && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="mb-0 mt-3 text-body-m text-on-surface">The case has a known cause, so &ldquo;not enough evidence&rdquo; counts as a miss.</motion.p>}
        {phase === 'clamped' && verdict.kind === 'declined' && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="mb-0 mt-3 text-body-m text-on-surface">The evidence cannot support a cause, so declining to name one is the right answer.</motion.p>}
        <Divider className="my-4" />
        <div className="flex items-center gap-4">
          {score == null ? <span className="text-title-l text-on-surface-variant">Not scored</span> : <>
            <CircularProgress value={ringValue} size={96} stroke={8} tone={verdict.kind === 'proven' ? 'success' : capped ? 'error' : 'primary'} marker={capped && (phase === 'ceiling' || phase === 'clamped') ? capPct / 100 : null}>
              <span className="text-headline-s tabular-nums text-on-surface">{phase === 'idle' ? 0 : <CountUp key={phase === 'clamped' && capped ? 'to-cap' : 'up'} value={shownScore ?? 0} from={phase === 'clamped' && capped ? uncapped ?? 0 : 0} duration={phase === 'clamped' && capped ? 0.5 : 1.2} decimals={0} />}</span></CircularProgress>
            <div className="min-w-0 text-body-m text-on-surface-variant"><div className="text-title-s text-on-surface">Score, for reference</div>
              {capped && phase === 'clamped' ? `Counted up to ${Math.round(uncapped as number)}, then held at ${capPct} because a critical check failed.` : unlabeled ? 'Evidence and process quality only. Whether the root cause is right is not verified.' : 'Weighted result of the checks.'}</div></>}
        </div>
      </Card>

      <AnimatePresence>{flagged.length > 0 && inView && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: rows.length * ROW_MS }}>
        <Card variant="filled" className="!bg-error-container text-on-error-container"><CardHeader title="Claims with no evidence behind them" />
          <ul className="m-0 mt-2 list-none space-y-2 p-0">{flagged.map((f, i) => <motion.li key={f.ref} initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: rows.length * ROW_MS + 0.2 + i * 0.15, duration: dur.medium3, ease: ease.decelerate }} className="text-body-m">
            <span className="line-through decoration-error">{f.text}</span> <Badge tone="error">No evidence</Badge></motion.li>)}</ul></Card></motion.div>}</AnimatePresence>
      {replay.citedUnread.length > 0 && <p className="m-0 text-body-s text-on-surface-variant">{replay.citedUnread.length === 1 ? 'One cited line was' : `${replay.citedUnread.length} cited lines were`} never opened during the investigation.</p>}
    </div>
  </div>
}
