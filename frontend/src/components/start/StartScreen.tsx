'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { LoopView } from '@/components/live/LoopView'
import { SingleRun } from '@/components/live/SingleRun'
import { motion, Reveal, StaggerList, useReducedMotion, WordReveal } from '@/components/motion'
import { SectionHeader } from '@/components/shell'
import { Banner, Button, Card, LinkButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { ensureJudgeCode } from '@/lib/judgeCode'
import { useModels } from '@/lib/models'
import { recordedNote, runSample, type SampleTarget } from '@/lib/sample'
import { planLoop, recordingFrom, startLoop } from '@/lib/loop'
import { getShift, listShifts, stopShift } from '@/lib/shift'
import { getCatalog } from '@/lib/catalog'
import { dur, ease } from '@/lib/theme'
import type { CatalogEntry } from '@/lib/catalog'
import { HowInvestigates, HowItWorksStrip, WhatIs } from './Explainer'
import { RunControls } from './RunControls'
import { SampleGroups } from './SampleGroups'
/** Investigate: three ways to bring an incident. Pick a sample and press Run: one run is the whole loop, from the stream to the improver's new version and your decision. */
export function StartScreen() {
  const { connected, health } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  const reduce = useReducedMotion()
  const { choice: model } = useModels()
  const readOnly = !!health?.read_only
  const loopId = params.get('loop')
  const runId = params.get('run')
  const rec = params.get('rec')
  const at = params.get('at')
  const [sample, setSample] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  useEffect(() => { getCatalog().then(c => setSample(s => s || (c.incidents.find(e => e.sample && e.available)?.id ?? ''))).catch(() => undefined) }, [])
  // reloading the page reconnects to the run that is going
  useEffect(() => {
    if (loopId || runId) return
    listShifts().then(all => { const live = all.find(s => (s.state?.kind === 'loop' || (s as unknown as { options?: { kind?: string } }).options?.kind === 'loop' || s.incidents === 1) && (s.status === 'running' || s.status === 'awaiting_decision')); if (live) router.replace(`/?loop=${encodeURIComponent(live.id)}`, { scroll: false }) }).catch(() => undefined)
  }, [loopId, runId, router])
  useEffect(() => {  // is the run still going?
    if (!loopId) { setRunning(false); return }
    let live = true
    const pull = () => getShift(loopId).then(s => { if (live) setRunning(s.status === 'running' || s.status === 'awaiting_decision') }).catch(() => undefined)
    void pull()
    const t = window.setInterval(pull, 3000)
    return () => { live = false; window.clearInterval(t) }
  }, [loopId])
  useEffect(() => { if (loopId || runId) document.getElementById('this-incident')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [loopId, runId])
  const choose = (s: CatalogEntry) => { setSample(s.id); document.getElementById('run-controls')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
  const run = async () => {
    setError('')
    if (health?.judge?.enabled && !(await ensureJudgeCode())) return
    setBusy(true)
    try {
      const entry = (await getCatalog()).incidents.find(e => e.id === sample)
      const plan = await planLoop(sample, model).catch(() => null)
      if (readOnly || !plan || plan.mode === 'recording' || plan.mode === 'none') {
        if (plan?.recording) { router.replace(`/?loop=${encodeURIComponent(plan.recording.shift_id)}&rec=1&at=${encodeURIComponent(plan.recording.at)}`, { scroll: false }); return }
        const t: SampleTarget = entry ? await runSample(entry, { model, readOnly }) : { runId: null, reason: 'none' }
        if (t.runId === null) { setError('That sample cannot run now, and it has no recording to play. Try another one.'); return }
        router.replace(`/?run=${encodeURIComponent(t.runId)}${t.recording ? `&rec=${t.reason}&at=${encodeURIComponent(t.at)}` : ''}`, { scroll: false })
        return
      }
      const shift = await startLoop(sample, model)
      router.replace(`/?loop=${encodeURIComponent(shift.id)}`, { scroll: false })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const stop = () => { if (loopId) void stopShift(loopId) }
  const note = rec && at ? (rec === '1' ? recordingFrom(at) : rec === 'budget' || rec === 'model' || rec === 'readonly' ? recordedNote(rec, at) : null) : null
  return <div className="flex flex-col gap-10">
    <section className="max-w-[860px]" aria-labelledby="start-title">
      <h1 id="start-title" className="m-0 text-headline-m text-on-surface"><WordReveal text="What broke?" /></h1>
      <motion.p initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: dur.long1, ease: ease.decelerate }}
        className="m-0 mt-1 max-w-[72ch] text-body-l text-on-surface-variant">
        Bring the evidence. An agent investigates, a referee with no AI checks every claim, and you get a cause you can trust or an honest &ldquo;not proven&rdquo;.</motion.p>
    </section>
    {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
    <section aria-label="Three ways to bring an incident">
      <StaggerList className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-3 min-[840px]:gap-6" gap={0.1} delay={0.3}>
        <Card variant="filled" large className="flex h-full flex-col gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-primary text-on-primary"><Icon name="smart_display" size={28} /></span>
          <h2 className="m-0 text-title-l text-on-surface">Try a sample incident</h2>
          <p className="m-0 flex-1 text-body-m text-on-surface-variant">Pick one of six real or published incidents, from AWS metrics to a microservice benchmark to real server logs. No setup.</p>
          <div className="pt-1"><Button variant="filled" onClick={() => document.getElementById('samples')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} disabled={!connected && !readOnly} icon={<Icon name={busy ? 'progress_activity' : 'south'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{busy ? 'Starting\u2026' : 'Choose a sample'}</Button></div></Card>
        <Card variant="elevated" large className="flex h-full flex-col gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name="upload_file" size={28} /></span>
          <h2 className="m-0 text-title-l text-on-surface">Upload your files</h2>
          <p className="m-0 flex-1 text-body-m text-on-surface-variant">Logs or metrics from your own incident. Get the health of each component, an investigation, and the referee&rsquo;s check.</p>
          <div className="pt-1"><LinkButton variant="outlined" href="/new/system" icon={<Icon name="upload" size={18} />}>Upload files</LinkButton></div></Card>
        <Card variant="elevated" large className="flex h-full flex-col gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name="campaign" size={28} /></span>
          <h2 className="m-0 text-title-l text-on-surface">Paste a public outage</h2>
          <p className="m-0 flex-1 text-body-m text-on-surface-variant">Copy the status updates of a real outage from the provider&rsquo;s own status-history page, paste them here, and see what is proven and what is still unknown.</p>
          <div className="pt-1"><LinkButton variant="outlined" href="/new/outage" icon={<Icon name="edit_note" size={18} />}>Paste updates</LinkButton></div></Card>
      </StaggerList>
    </section>
    <section id="run-controls" aria-label="Run" className="scroll-mt-24"><RunControls sample={sample} onSample={setSample} running={running} busy={busy} disabled={(!connected && !readOnly) || !sample} onRun={() => void run()} onStop={stop} readOnly={readOnly} /></section>
    <section id="samples" aria-labelledby="samples-title" className="flex scroll-mt-24 flex-col gap-4">
      <Reveal><SectionHeader id="samples-title" title="Sample incidents" supporting="Six incidents from four public sources. Pick one to select it above." /></Reveal>
      <SampleGroups onRun={choose} busy={busy || running} readOnly={readOnly} selected={sample} />
    </section>
    {(loopId || runId) && <section id="this-incident" aria-labelledby="this-title" className="flex scroll-mt-24 flex-col gap-4">
      <Reveal><SectionHeader id="this-title" title="This run" supporting="The investigation, the referee, the repair, and what the agent learned from it." /></Reveal>
      {loopId ? <LoopView key={loopId} shiftId={loopId} readOnly={readOnly} note={note} paced={rec ? 6 : null} />
        : <><Banner icon={<Icon name="history" />}>{note ?? 'Replay of a saved run.'}</Banner><SingleRun key={runId} runId={runId!} readOnly={readOnly} paced={rec ? 6 : null} /></>}
    </section>}
    <WhatIs />
    <HowItWorksStrip />
    <HowInvestigates />
  </div>
}
