'use client'
import Link from 'next/link'
import { FadeUp, StaggerList } from '@/components/motion'
import { Button, Card, Chip, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { gateSentence, SUITE_WORDS, versionWord, type ShiftStory } from '@/lib/shift'
/** Appears when learning starts: what the agent is learning from, what it changed, how it did on the test cases, the gate's decision and the one choice that is yours. */
export function LearningPanel({ story, canDecide, busy, error, onDecide, finishedText }: { story: ShiftStory; canDecide: boolean; busy: boolean; error: string; onDecide: (approve: boolean) => void; finishedText: string | null }) {
  if (!story.learning) return null
  const l = story.learning
  const draft = story.drafts[story.drafts.length - 1]
  const tests = Object.entries(story.tests)
  const gate = gateSentence(story)
  const waiting = !!story.promote
  return <FadeUp><Card variant="outlined" large className={cx('flex flex-col gap-4', waiting && '!border-2 !border-secondary')} aria-live="polite">
    <div className="flex items-center gap-2 text-title-l text-on-surface"><Icon name="school" fill className="text-primary" />Learning from {l.failures} mistake{l.failures === 1 ? '' : 's'}</div>
    <p className="m-0 text-body-m text-on-surface-variant">{!draft ? `The agent is reading how ${versionWord(l.champion)} failed on all of them together, looking for what they share.`
      : `It drafted ${versionWord(draft.version)} from ${versionWord(l.champion)}. A draft goes live only if it does better on cases it was not tuned on, and only if you agree.`}</p>
    {story.changes.length > 0 && <div className="flex flex-col gap-1"><div className="text-label-l text-on-surface-variant">What changed</div>
      <ul className="m-0 list-disc space-y-0.5 pl-5 text-body-m text-on-surface">{story.changes.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
    {tests.length > 0 && <div className="flex flex-col gap-1"><div className="text-label-l text-on-surface-variant">How it did on the same test cases, against {versionWord(l.champion)}</div>
      <StaggerList className="space-y-1" gap={0.06}>{tests.map(([k, v]) => <div key={k} className="flex flex-wrap items-center gap-2 text-body-m"><span className="min-w-[200px] text-on-surface">{SUITE_WORDS[k] ?? k}</span>
        <Chip>{v.improved} better</Chip><Chip>{v.regressed} worse</Chip><Chip>{v.unchanged} the same</Chip></div>)}</StaggerList></div>}
    {gate && <p className="m-0 flex items-start gap-2 text-body-m text-on-surface"><Icon name={story.gate?.allowed ? 'shield_lock' : 'block'} size={20} fill className={story.gate?.allowed ? 'text-success' : 'text-error'} />{gate}</p>}
    {waiting && story.promote && <div className="flex flex-col gap-3 border-t border-outline-variant pt-3">
      <p className="m-0 text-title-m text-on-surface">Promote {versionWord(story.promote.candidate)}?</p>
      {canDecide ? <div className="flex flex-wrap gap-2"><Button variant="filled" icon={<Icon name="rocket_launch" size={18} />} disabled={busy} onClick={() => onDecide(true)}>Approve the new version</Button>
        <Button variant="outlined" disabled={busy} onClick={() => onDecide(false)}>Keep the current one</Button></div>
        : <p className="m-0 text-body-m text-on-surface-variant">You are watching a recording, or a read-only demo, so the choice is switched off.</p>}
      {error && <p role="alert" className="m-0 text-body-m text-error">{error}</p>}</div>}
    {finishedText && <p className="m-0 text-body-m font-medium text-on-surface">{finishedText}</p>}
    {story.reruns.length > 0 && <div className="flex flex-col gap-1 border-t border-outline-variant pt-3"><div className="text-label-l text-on-surface-variant">The incidents it got wrong, tried again with {versionWord(story.championNow)}</div>
      <StaggerList className="space-y-1" gap={0.1}>{story.reruns.map(r => <div key={r.index} className="flex items-center gap-2 text-body-m"><Icon name="cancel" size={18} className="text-error" /><Icon name="arrow_forward" size={16} className="text-outline" />
        <Icon name={r.after ? 'verified' : 'cancel'} size={18} fill className={r.after ? 'text-success' : 'text-error'} /><span className="min-w-0 truncate">{r.incidentId ? <Link href={`/incidents/${encodeURIComponent(r.incidentId)}`}>{(r.title ?? 'Incident').replace(/ at \d\d:\d\d UTC$/, '')}</Link> : (r.title ?? 'Incident').replace(/ at \d\d:\d\d UTC$/, '')}: {r.after ? 'now proven' : 'still not proven'}</span></div>)}</StaggerList>
      <p className="m-0 text-label-m text-on-surface-variant">These are cases it saw while learning. They show whether the fix works on them, not that it holds on new incidents.</p></div>}
  </Card></FadeUp>
}
