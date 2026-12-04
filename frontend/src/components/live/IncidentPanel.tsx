'use client'
import Link from 'next/link'
import { useMemo } from 'react'
import { AnsweredBy } from '@/components/AnsweredBy'
import { FadeUp } from '@/components/motion'
import { RepairPreview } from '@/components/repair/RepairPreview'
import { SectionHeader } from '@/components/shell'
import { Banner, Card, Chip, cx, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { RAN_OUT_TIP, ranOutLabel } from '@/lib/outcome'
import { useLookupLimit } from '@/lib/limits'
import { derive, lastOf, repairFromEvents, type OrchEvent, type OrchRun } from '@/lib/live'
import { FinishedInvestigation } from './FinishedInvestigation'
import { IncomingChart } from './IncomingChart'
/** How an incident ended, in the referee's words. */
export function verdictOfEvents(events: OrchEvent[], limit?: number | null): { word: string; tone: 'good' | 'bad' | 'idle'; icon: string; scored: boolean; tip?: string } | null {
  const judge = lastOf(events, 'judge_result')?.data
  if (!judge) return null
  if (judge.passed) return { word: 'Proven', tone: 'good', icon: 'verified', scored: true }
  const inv = events.filter(e => e.kind === 'agent_finished' && e.data.agent === 'investigator').pop()?.data
  if (!inv?.answer_status) return { word: ranOutLabel(limit), tone: 'bad', icon: 'timer', scored: false, tip: RAN_OUT_TIP }
  return { word: inv.answer_status === 'insufficient_evidence' ? 'Declined to name a cause' : 'Not proven', tone: 'bad', icon: 'cancel', scored: true }
}
const TONE = { good: 'bg-success-container text-on-success-container', bad: 'bg-error-container text-on-error-container', idle: 'bg-surface-container-high text-on-surface-variant' }
/** One incident: the alert, the data coming in, the investigation, the referee's verdict and, for a proven cause, the proposed fix. */
export function IncidentPanel({ run, events, readOnly, caption }: { run: OrchRun | null; events: OrchEvent[]; readOnly: boolean; caption?: string }) {
  const views = useMemo(() => derive(events), [events])
  const repair = useMemo(() => repairFromEvents(events), [events])
  const anomaly = lastOf(events, 'anomaly_detected')?.data
  const paused = lastOf(events, 'stream_paused')?.data
  const judge = lastOf(events, 'judge_result')?.data
  const finishedEv = lastOf(events, 'run_finished')?.data
  const investigated = events.filter(e => e.kind === 'agent_finished' && e.data.agent === 'investigator').pop()?.data
  const limit = useLookupLimit()
  const verdict = verdictOfEvents(events, limit)
  const finished = run?.status === 'completed' || run?.status === 'failed' || !!finishedEv
  const streaming = run?.replay?.status === 'running'
  const band = anomaly?.window_start ? { from: Date.parse(anomaly.window_start) - 2 * 60_000, to: Date.parse(anomaly.window_end ?? anomaly.window_start) + 5 * 60_000 } : null
  const feed = views.investigate.feed.filter(f => f.kind !== 'thought').slice(-6)
  const noAlert = finishedEv?.outcome === 'no_anomaly'
  if (!run && events.length === 0) return <Skeleton className="h-64 w-full" />
  return <div className="flex flex-col gap-6">
    <section aria-labelledby="alert-title" className="flex flex-col gap-3">
      <SectionHeader id="alert-title" title={caption ?? 'The incident'} />
      <Card variant="outlined" className="flex flex-col gap-3">
        <p className="m-0 flex items-start gap-2 text-title-m text-on-surface" aria-live="polite"><Icon name={anomaly ? 'notifications_active' : noAlert ? 'notifications_off' : 'sensors'} className={cx('mt-0.5', anomaly ? 'text-error' : 'text-outline')} />
          {anomaly ? <span>{anomaly.summary}</span> : noAlert ? <span>Nothing changed on the entry service, so nobody was paged.</span> : <span>Watching the data come in. Nothing has changed yet.</span>}</p>
        {anomaly && <p className="m-0 text-label-m text-on-surface-variant">The alert says something changed, not why. The stream pauses after it, so the investigator sees only what had arrived.</p>}
        <IncomingChart incidentId={run?.incident_id ?? null} streaming={!!streaming} band={band} pausedAt={anomaly?.window_start ? Date.parse(anomaly.window_start) : null} note={paused?.note ?? null} focus={anomaly?.details?.metric ? { service: anomaly.service, metric: anomaly.details.metric } : null} />
      </Card>
    </section>
    {(views.investigate.state !== 'idle' || finished) && !noAlert && <section aria-labelledby="inv-title" className="flex flex-col gap-3">
      <SectionHeader id="inv-title" title="The investigation" supporting="What the agent looked at, step by step." />
      {!finished ? <Card variant="outlined"><ul className="m-0 list-none space-y-1 p-0 text-body-m text-on-surface" aria-live="polite">
        {feed.length === 0 ? <li className="flex items-center gap-2"><Icon name="progress_activity" className="animate-spin motion-reduce:animate-none text-primary" />The agent is getting started…</li>
          : feed.map((f, i) => <li key={`${i}-${f.text}`} className="flex items-start gap-2"><Icon name="chevron_right" size={18} className="mt-0.5 text-outline" />{f.text}</li>)}</ul></Card>
        : run?.incident_id && investigated ? <FinishedInvestigation incidentId={run.incident_id} /> : <Card variant="outlined" className="text-body-m text-on-surface-variant">The agent ended without an answer.</Card>}
    </section>}
    {verdict && <FadeUp><section aria-labelledby="verdict-title" className="flex flex-col gap-3">
      <SectionHeader id="verdict-title" title="The referee" supporting="Plain code, no AI. It tests every claim against the evidence." />
      <Card variant="filled" className="flex flex-wrap items-center gap-3">
        <span title={verdict.tip} className={cx('inline-flex h-10 items-center gap-2 rounded-md px-4 text-title-s', TONE[verdict.tone])}><Icon name={verdict.icon} size={20} fill />{verdict.word}</span>
        {verdict.scored && judge?.score != null && <Chip>Referee score {Math.round(judge.score)} of 100</Chip>}
        {investigated?.confidence != null && investigated.answer_status && <Chip>The agent said {Math.round(investigated.confidence * 100)}% (the model&rsquo;s own estimate)</Chip>}
        {judge && !judge.scored && <span className="text-body-m text-on-surface-variant">{judge.note}</span>}
        {run?.incident_id && <Link href={`/incidents/${encodeURIComponent(run.incident_id)}`} className="ml-auto text-label-l">Open the case file</Link>}
      </Card>
      {investigated && (investigated.answered_by?.length ?? 0) > 0 && <p className="m-0 text-label-m text-on-surface-variant"><AnsweredBy items={investigated.answered_by} pinnedProvider={investigated.pinned_provider} /></p>}
    </section></FadeUp>}
    {judge?.passed && repair.plan && <section aria-labelledby="fix-title" className="flex flex-col gap-3">
      <SectionHeader id="fix-title" title="The proposed fix" supporting="Only a proven cause gets one. Nothing is changed anywhere." />
      <RepairPreview plan={repair.plan} explanation={repair.explanation} simulated={repair.simulated} readyAfterMinutes={repair.readyAfterMinutes} awaiting={null} readOnly={readOnly} />
    </section>}
    {finishedEv?.outcome && ['failed', 'budget'].includes(finishedEv.outcome) && <Banner icon={<Icon name="error" />}>{finishedEv.message ?? 'This step stopped.'}</Banner>}
  </div>
}
