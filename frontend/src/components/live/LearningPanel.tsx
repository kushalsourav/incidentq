'use client'
import Link from 'next/link'
import { FadeUp, StaggerList, Typewriter, useReducedMotion } from '@/components/motion'
import { Card, Chip, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { gateSentence, SUITE_WORDS, versionWord, type ShiftStory } from '@/lib/shift'
import { ApprovalCard } from './ApprovalCard'
const DOING: Record<string, string> = { list_failures: 'reading the failures', get_run_trace: 'reading a failed run', get_evaluation: 'reading a referee check', get_evidence: 'looking at the evidence', read_version: 'reading the version', read_draft: 'reading its draft', write_draft: 'writing its draft', validate_draft: 'checking its draft', dry_run_tool_spec: 'trying a new tool', list_primitives: 'looking at what a tool can be made of', finish: 'finishing' }
/** What the improver is doing now, so a long step is not silent: its latest model request, and whether its first draft was turned down. */
const working = (story: ShiftStory, champion: string) => {
  const s = story.improverStep
  const base = `The improver is working on ${versionWord(champion)}`
  const doing = s ? `: request ${s.call} of 20${s.tool ? `, ${DOING[s.tool] ?? s.tool.replace(/_/g, ' ')}` : ', waiting for the model'}` : ', reading how it did'
  const again = story.draftRejected > 0 ? ' Its first draft did not pass the checks, so it is trying again.' : ''
  return `${base}${doing}. A free model can be slow.${again}`
}
const HEADINGS = ['Problem', 'Change', 'Expected effect', 'Risks'] as const
/** The sections of the change description as the improver has written them so far; a section still holding the template text counts as not written yet. */
const sections = (spec: string) => HEADINGS.map(h => {
  const m = new RegExp(`##\\s*${h}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`, 'i').exec(spec)
  const text = (m?.[1] ?? '').trim()
  return { heading: h, text: text && !/^TODO/i.test(text) ? text : '' }
})
/** The draft appears here each time the improver writes it: its change description, how its instructions differ from the version it started from, and any setting it changed. The model answers in whole messages, so this updates per write, not per word. */
function DraftLive({ draft, open }: { draft: NonNullable<ShiftStory['draftLive']>; open: boolean }) {
  const reduce = useReducedMotion()
  const parts = sections(draft.spec)
  return <details open={open} className="rounded-md border border-outline-variant bg-surface px-4 py-3">
    <summary className="cursor-pointer text-title-s text-on-surface">{open ? 'The draft, as it is being written' : 'The full draft'} <span className="text-label-m text-on-surface-variant">(write {draft.writes})</span></summary>
    <div className="mt-3 flex flex-col gap-3" aria-live="polite">
      {parts.map(p => <div key={p.heading} className="flex flex-col gap-0.5"><div className="text-label-l text-on-surface-variant">{p.heading}</div>
        {p.text ? <p className="m-0 whitespace-pre-wrap text-body-m text-on-surface">{open && !reduce ? <Typewriter key={p.text} text={p.text} speed={4} /> : p.text}</p> : <p className="m-0 text-body-m text-on-surface-variant">Not written yet</p>}</div>)}
      {draft.changed.length > 0 && <div className="flex flex-col gap-0.5"><div className="text-label-l text-on-surface-variant">Settings it changed</div><ul className="m-0 list-disc pl-5 text-body-m text-on-surface">{draft.changed.map(c => <li key={c}>{c}</li>)}</ul></div>}
      <div className="flex flex-col gap-0.5"><div className="text-label-l text-on-surface-variant">Its instructions, against the version it started from</div>
        {draft.diff.length === 0 ? <p className="m-0 text-body-m text-on-surface-variant">No change to the instructions yet.</p>
          : <pre className="m-0 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-surface-container p-3 font-mono text-body-s">{draft.diff.map((l, i) => <span key={i} className={cx('block', l.startsWith('+') ? 'text-success' : l.startsWith('-') ? 'text-error' : 'text-on-surface-variant')}>{l}</span>)}</pre>}</div>
    </div>
  </details>
}
/** Appears when learning starts: what the agent is learning from, what it changed, how it did on the practice and unseen incidents, the gate's decision, the one choice that is yours, and the re-runs. */
export type Testing = { version: string; split: string; done: number; total: number; reused: boolean }
export function LearningPanel({ story, canDecide, busy, error, onDecide, finishedText, titles, testing }: { story: ShiftStory; canDecide: boolean; busy: boolean; error: string; onDecide: (approve: boolean) => void; finishedText: string | null; titles?: Map<string, string>; testing?: Testing | null }) {
  if (!story.learning) return null
  const l = story.learning
  const lc = story.learningCases
  const mistakes = (lc?.thisRun ?? l.failures) + (lc?.practice ?? 0)
  const draft = story.drafts[story.drafts.length - 1]
  const tests = Object.entries(story.tests)
  const gate = gateSentence(story, titles)
  const heading = lc?.cheaper ? 'It got everything right. It is trying to make the version cheaper.'
    : lc && lc.thisRun === 0 && lc.practice > 0 ? 'It got this one right. It is still learning from the practice incidents it got wrong.'
    : mistakes > 0 ? `Learning from ${mistakes} mistake${mistakes === 1 ? '' : 's'}` : 'Looking for a better version'
  const title = (t: string | null) => (t ?? 'Incident').replace(/ at \d\d:\d\d UTC$/, '')
  return <FadeUp><Card variant="outlined" large className="flex flex-col gap-4" aria-live="polite">
    <div className="flex items-center gap-2 text-title-l text-on-surface"><Icon name="school" fill className="text-primary" />{heading}</div>
    <p className="m-0 text-body-m text-on-surface-variant">{!draft ? working(story, l.champion)
      : `It drafted ${versionWord(draft.version)} from ${versionWord(l.champion)}. A draft goes live only if it does no worse on any incident, and only if you agree.`}</p>
    {story.draftLive && <DraftLive draft={story.draftLive} open={!draft} />}
    {story.changes.length > 0 && <div className="flex flex-col gap-1"><div className="text-label-l text-on-surface-variant">What changed</div>
      <ul className="m-0 list-disc space-y-0.5 pl-5 text-body-m text-on-surface">{story.changes.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
    {testing && !testing.reused && testing.done < testing.total && !story.gate && !story.promote && <div className="flex flex-col gap-1" aria-live="polite">
      <p className="m-0 flex items-center gap-2 text-body-m text-on-surface"><Icon name="progress_activity" size={18} className="animate-spin motion-reduce:animate-none text-primary" />{draft ? 'Testing' : 'Measuring'} {versionWord(testing.version)} on the {testing.split === 'dev' ? 'practice' : 'unseen'} incidents{draft ? '' : ' first'}: {testing.done} of {testing.total} done</p>
      <p className="m-0 text-label-m text-on-surface-variant">Both versions are tested on the same nine incidents, practice first, then unseen. Each one is a full investigation, so this takes a few minutes. A saved result is reused, not run again.</p></div>}
    {tests.length > 0 && <div className="flex flex-col gap-1"><div className="text-label-l text-on-surface-variant">How it did on the test incidents, against {versionWord(l.champion)}</div>
      <StaggerList className="space-y-1" gap={0.06}>{tests.map(([k, v]) => <div key={k} className="flex flex-wrap items-center gap-2 text-body-m"><span className="min-w-[200px] text-on-surface">{SUITE_WORDS[k] ?? k}</span>
        <Chip>{v.improved} better</Chip><Chip>{v.regressed} worse</Chip><Chip>{v.unchanged} the same</Chip></div>)}</StaggerList></div>}
    {gate && <p className="m-0 flex items-start gap-2 text-body-m text-on-surface"><Icon name={story.gate?.allowed ? 'shield_lock' : 'block'} size={20} fill className={story.gate?.allowed ? 'text-success' : 'text-error'} />{gate}</p>}
    {story.promote && <ApprovalCard candidate={story.promote.candidate} parent={story.promote.parent} canDecide={canDecide} busy={busy} error={error} onDecide={onDecide} />}
    {finishedText && <p className="m-0 text-body-m font-medium text-on-surface">{finishedText}</p>}
    {story.reruns.length > 0 && <div className="flex flex-col gap-1 border-t border-outline-variant pt-3"><div className="text-label-l text-on-surface-variant">Tried again with {versionWord(story.championNow)}: this sample and the practice incidents the old version got wrong</div>
      <StaggerList className="space-y-1" gap={0.1}>{story.reruns.map(r => <div key={r.index} className="flex items-center gap-2 text-body-m">
        <Icon name={r.before ? 'verified' : 'cancel'} size={18} fill className={r.before ? 'text-success' : 'text-error'} /><Icon name="arrow_forward" size={16} className="text-outline" />
        <Icon name={r.after ? 'verified' : 'cancel'} size={18} fill className={r.after ? 'text-success' : 'text-error'} />
        <span className="min-w-0 truncate">{r.incidentId ? <Link href={`/incidents/${encodeURIComponent(r.incidentId)}`}>{title(r.title)}</Link> : title(r.title)}: {r.before && r.after ? 'still proven' : r.after ? 'now proven' : 'still not proven'}{r.before && !r.after ? ' (no longer proven)' : ''}</span></div>)}</StaggerList>
      <p className="m-0 text-label-m text-on-surface-variant">These are incidents it saw while learning. They show whether the fix works on them, not that it holds on new ones.</p></div>}
  </Card></FadeUp>
}
