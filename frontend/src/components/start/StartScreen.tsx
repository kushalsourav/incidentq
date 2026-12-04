'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { SingleRun } from '@/components/live/SingleRun'
import { motion, Reveal, StaggerList, useReducedMotion, WordReveal } from '@/components/motion'
import { SectionHeader } from '@/components/shell'
import { Banner, Button, Card, LinkButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { ensureJudgeCode } from '@/lib/judgeCode'
import { useModels } from '@/lib/models'
import { recordedNote, runSample, type SampleTarget } from '@/lib/sample'
import { dur, ease } from '@/lib/theme'
import type { CatalogEntry } from '@/lib/catalog'
import { HowInvestigates, HowItWorksStrip, WhatIs } from './Explainer'
import { SampleGroups } from './SampleGroups'
/** Investigate: three ways to bring an incident. Pick a sample, and that one incident is investigated right here, ending with the verdict and the way on to the full page. */
export function StartScreen() {
  const { connected, health } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  const reduce = useReducedMotion()
  const { choice: model } = useModels()
  const readOnly = !!health?.read_only
  const runId = params.get('run')
  const rec = params.get('rec')
  const at = params.get('at')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (runId) document.getElementById('this-incident')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [runId])
  const pick = async (s: CatalogEntry) => {
    setError('')
    if (health?.judge?.enabled && !(await ensureJudgeCode())) return
    setBusy(true)
    try {
      const t: SampleTarget = await runSample(s, { model, readOnly })
      if (t.runId === null) { setError(t.reason === 'readonly' ? 'This read-only demo has no saved run of that sample yet.' : 'That sample cannot run now, and it has no saved run to play. Try another one.'); return }
      router.replace(`/?run=${encodeURIComponent(t.runId)}${t.recording ? `&rec=${t.reason}&at=${encodeURIComponent(t.at)}` : ''}`, { scroll: false })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const note = rec && at && (rec === 'budget' || rec === 'model' || rec === 'readonly') ? recordedNote(rec, at) : null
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
    <section id="samples" aria-labelledby="samples-title" className="flex scroll-mt-24 flex-col gap-4">
      <Reveal><SectionHeader id="samples-title" title="Sample incidents" supporting="Six incidents from four public sources. Run one and watch the investigation." /></Reveal>
      <SampleGroups onRun={s => void pick(s)} busy={busy} readOnly={readOnly} />
    </section>
    {runId && <section id="this-incident" aria-labelledby="this-title" className="flex scroll-mt-24 flex-col gap-4">
      <Reveal><SectionHeader id="this-title" title="This incident" supporting="Watch the investigation, then the referee's verdict." /></Reveal>
      {note && <Banner icon={<Icon name="history" />}>{note}</Banner>}
      <SingleRun key={runId} runId={runId} readOnly={readOnly} paced={rec ? 6 : null} />
    </section>}
    <WhatIs />
    <HowItWorksStrip />
    <HowInvestigates />
  </div>
}
