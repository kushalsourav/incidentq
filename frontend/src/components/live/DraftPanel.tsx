'use client'
import { useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { FadeUp, motion, StaggerList, useReducedMotion } from '@/components/motion'
import { Banner, Button, Card, CardHeader, Chip, cx, LinearProgress, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { listTitle } from '@/lib/cases'
import { allOf, lastOf, type OrchEvent, type OrchRun } from '@/lib/live'
import { dur, ease } from '@/lib/theme'

const OUTCOME: Record<string, { word: string; tone: string; icon: string }> = {
  improved: { word: 'Better', tone: 'bg-success-container text-on-success-container', icon: 'arrow_upward' },
  regressed: { word: 'Worse', tone: 'bg-error-container text-on-error-container', icon: 'arrow_downward' },
  unchanged: { word: 'Same', tone: 'bg-surface-container-highest text-on-surface-variant', icon: 'remove' },
  incomparable: { word: 'Could not compare', tone: 'bg-warning-container text-on-warning-container', icon: 'help' },
}

function Diff({ text }: { text: string }) {
  const [all, setAll] = useState(false)
  const lines = text.split('\n').filter(l => l && !l.startsWith('---') && !l.startsWith('+++'))
  const shown = all ? lines : lines.slice(0, 40)
  return <div>
    <pre className="m-0 max-h-[360px] overflow-auto rounded-md bg-surface-container p-3 font-mono text-label-m leading-5" aria-label="Instruction changes">
      {shown.map((l, i) => <div key={i} className={cx('whitespace-pre-wrap break-words', l.startsWith('+') && 'bg-success-container/60 text-on-success-container', l.startsWith('-') && 'bg-error-container/60 text-on-error-container', l.startsWith('@@') && 'text-on-surface-variant')}>{l}</div>)}</pre>
    {lines.length > 40 && <Button variant="text" onClick={() => setAll(a => !a)}>{all ? 'Show fewer lines' : `Show all ${lines.length} lines`}</Button>}
  </div>
}

function SpecCard({ spec, dry }: { spec: any; dry: string[] }) {
  return <Card variant="outlined" className="space-y-2">
    <CardHeader overline="Tool spec, JSON over read-only primitives" title={<span className="font-mono">{spec.name}</span>} supporting={spec.description} />
    <div className="flex flex-wrap gap-1">{spec.steps.map((s: string, i: number) => <Chip key={i} icon={<span className="font-mono text-label-s">{i + 1}</span>}>{s}</Chip>)}</div>
    {Object.keys(spec.parameters?.properties ?? {}).length > 0 && <p className="m-0 text-label-m text-on-surface-variant">Parameters: {Object.keys(spec.parameters.properties).join(', ')}</p>}
    {dry.length > 0 && <div><div className="text-label-m text-on-surface-variant">The improver's dry run on a development case</div><pre className="m-0 max-h-32 overflow-auto rounded-sm bg-surface-container p-2 font-mono text-label-s">{dry[dry.length - 1]}</pre></div>}
  </Card>
}

function Benchmarks({ events }: { events: OrchEvent[] }) {
  const { incidents } = useApp()
  const titles = useMemo(() => new Map(incidents.map(i => [i.id, listTitle(i)])), [incidents])
  const compared = allOf(events, 'benchmark_compared')
  const progress = lastOf(events, 'benchmark_progress')
  if (!compared.length && !progress) return null
  return <section aria-label="Benchmarks" className="space-y-3">
    <h3 className="m-0 text-title-m text-on-surface">Parent against candidate</h3>
    {progress && !compared.some(c => c.data.suite === progress.data.suite && c.data.split === progress.data.split && c.data.parent === progress.data.version) && progress.data.status !== 'completed' && <div className="space-y-1"><div className="text-label-m text-on-surface-variant">{progress.data.version} on {progress.data.suite === 'petshop' ? 'real AWS' : 'training'} cases, {progress.data.split === 'heldout' ? 'held out' : 'development'}: {progress.data.done} of {progress.data.total}</div>
      <LinearProgress value={progress.data.total ? (100 * progress.data.done) / progress.data.total : 0} label="Benchmark progress" /></div>}
    <StaggerList className="space-y-3" gap={0.08}>{compared.map(c => <Card key={c.id} variant="outlined" className="space-y-2">
      <CardHeader overline={c.data.split === 'heldout' ? 'Held out: the improver never sees these cases' : 'Development cases'} title={c.data.suite === 'petshop' ? 'Real AWS data (public PetShop dataset)' : 'Training cases'}
        supporting={`${c.data.parent} against ${c.data.candidate}`} />
      <div className="flex flex-wrap gap-2">{Object.entries(c.data.summary as Record<string, number>).filter(([, n]) => n > 0 || c.data.summary).map(([k, n]) => <span key={k} className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-3 text-label-l', OUTCOME[k]?.tone)}><Icon name={OUTCOME[k]?.icon ?? 'remove'} size={16} />{OUTCOME[k]?.word ?? k}: {n}</span>)}</div>
      {c.data.cases && <ul className="m-0 list-none space-y-1 p-0">{c.data.cases.map((r: { incident_id: string; outcome: string }) => <li key={r.incident_id} className="flex items-center justify-between gap-3 border-t border-outline-variant pt-1 text-body-m">
        <span className="min-w-0 truncate">{titles.get(r.incident_id) ?? 'Case'}</span><span className={cx('inline-flex h-6 shrink-0 items-center gap-1 rounded-sm px-2 text-label-m', OUTCOME[r.outcome]?.tone)}><Icon name={OUTCOME[r.outcome]?.icon ?? 'remove'} size={14} />{OUTCOME[r.outcome]?.word ?? r.outcome}</span></li>)}</ul>}
    </Card>)}</StaggerList>
  </section>
}

/** The improver's draft, step by step: change spec, instruction diff, tool specs, validation, benchmarks, gate, approval. */
export function DraftPanel({ events, run, readOnly, onDecide, onNext, busy }: {
  events: OrchEvent[]; run: OrchRun | null; readOnly: boolean; onDecide: (approve: boolean, reason: string) => void; onNext: () => void; busy: boolean
}) {
  const reduce = useReducedMotion()
  const [reason, setReason] = useState('')
  const draft = lastOf(events, 'draft_ready')?.data
  const validation = [...allOf(events, 'validation_result')]
  const rejected = lastOf(events, 'draft_rejected')
  const gate = lastOf(events, 'gate_result')?.data
  const awaiting = lastOf(events, 'awaiting_approval')
  const approval = lastOf(events, 'approval_recorded')?.data
  const activated = lastOf(events, 'activated')?.data
  const dryRuns = allOf(events, 'agent_step').filter(e => e.data.agent === 'improver' && e.data.tool === 'dry_run_tool_spec' && e.data.result)
  if (!draft && !validation.length && !rejected) return <Card variant="outlined" className="grid min-h-40 place-items-center text-center text-body-m text-on-surface-variant">The improver's draft appears here when a run fails and the improver starts work.</Card>
  const waiting = !!awaiting && !approval && run?.status === 'awaiting_approval'
  return <div className="space-y-4">
    {validation.length > 0 && <div className="flex flex-wrap gap-2" aria-label="Validation">{validation.map(v => <span key={v.id} className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-3 text-label-l', v.data.ok ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container')}>
      <Icon name={v.data.ok ? 'check_circle' : 'error'} size={16} />{v.data.source === 'validator' ? 'Validator' : 'Improver check'}: {v.data.ok ? 'valid' : `${v.data.errors.length} problem${v.data.errors.length === 1 ? '' : 's'}`}</span>)}</div>}
    {validation.filter(v => !v.data.ok).slice(-1).map(v => <ul key={v.id} className="m-0 list-disc pl-5 text-body-s text-error">{v.data.errors.slice(0, 5).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>)}
    {rejected && <Banner icon={<Icon name="block" />}>The validator rejected the draft twice, so nothing was written and no version exists.</Banner>}
    {draft && <FadeUp><Card variant="filled" large className="space-y-3">
      <CardHeader overline="Written by the improver agent, not active" title={<span>{draft.version} <span className="text-on-surface-variant">from {draft.parent}</span></span>}
        trailing={<Chip icon={<Icon name="description" size={16} />}>Change spec</Chip>} />
      {draft.change_spec && <dl className="m-0 grid gap-x-4 gap-y-2 text-body-m min-[600px]:grid-cols-[140px_1fr]">{['Problem', 'Change', 'Expected effect', 'Risks'].map(k => <div key={k} className="contents"><dt className="text-label-l text-on-surface-variant">{k}</dt><dd className="m-0">{draft.change_spec[k]}</dd></div>)}</dl>}
      <p className="m-0 text-label-m text-on-surface-variant">The expected effect is the improver's own claim. Only the benchmarks below measure it.</p>
    </Card></FadeUp>}
    {draft?.prompt_diff && <div className="space-y-1"><h3 className="m-0 text-title-m">What changed in the instructions</h3><Diff text={draft.prompt_diff} />{draft.config_diff && Object.keys(draft.config_diff).filter(k => JSON.stringify(draft.config_diff[k]) !== '{"added":[],"removed":[]}').length > 0 &&
      <p className="m-0 text-label-m text-on-surface-variant">Other changes: {Object.entries(draft.config_diff).filter(([, v]) => JSON.stringify(v) !== '{"added":[],"removed":[]}').map(([k, v]) => `${k.replace(/_/g, ' ')} ${JSON.stringify(v)}`).join('; ')}</p>}</div>}
    {(draft?.tool_specs?.length ?? 0) > 0 && <div className="space-y-2"><h3 className="m-0 text-title-m">New tools</h3><div className="grid gap-3 min-[900px]:grid-cols-2">{(draft?.tool_specs ?? []).map((s: any) => <SpecCard key={s.name} spec={s} dry={dryRuns.map(e => String(e.data.result))} />)}</div></div>}
    <Benchmarks events={events} />
    {gate && <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}>
      <Card variant="filled" large className="space-y-2">
        <div className="flex items-center gap-2 text-title-m"><Icon name={gate.allowed ? 'shield_lock' : 'block'} fill />{gate.allowed ? 'The gate asks for approval' : 'The gate blocked this version'}</div>
        {gate.reasons?.length > 0 && <ul className="m-0 list-disc pl-5 text-body-m">{gate.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>}
        {gate.notes?.map((n: string, i: number) => <p key={i} className="m-0 text-label-m text-on-surface-variant">{n}</p>)}
        <p className="m-0 text-label-m text-on-surface-variant">The gate can only ask. A person decides, and an agent can never activate a version.</p>
      </Card></motion.div>}
    {waiting && <Card variant="outlined" large className="space-y-3 !border-secondary">
      <div className="flex items-center gap-2 text-title-m"><Icon name="how_to_reg" fill />Your decision</div>
      {readOnly ? <Banner icon={<Icon name="lock" />}>This is a read-only demo. Approving and rejecting are switched off.</Banner> : <>
        <TextField label="Reason (kept with the version history)" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} />
        <div className="flex flex-wrap justify-end gap-2"><Button variant="outlined" disabled={busy} onClick={() => onDecide(false, reason)}>Reject</Button><Button variant="filled" disabled={busy} onClick={() => onDecide(true, reason)}>Approve and activate</Button></div></>}
    </Card>}
    {approval && !approval.approved && <Banner icon={<Icon name="cancel" />}>Rejected{approval.reason ? `: ${approval.reason}` : ''}. {draft?.version} stays on disk, inactive.</Banner>}
    {activated && <motion.div initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: dur.medium3, ease: ease.emphasized }}>
      <Card variant="filled" large className="flex flex-wrap items-center gap-4 !bg-success-container text-on-success-container">
        <Icon name="rocket_launch" size={32} fill /><div className="min-w-0 flex-1"><div className="text-title-l">{activated.version} is active</div><div className="text-body-m">New runs use it now. Nothing was redeployed.</div></div>
        {!readOnly && <Button variant="filled" disabled={busy} onClick={onNext} icon={<Icon name="skip_next" size={18} />}>Replay the next issue</Button>}
      </Card></motion.div>}
  </div>
}
