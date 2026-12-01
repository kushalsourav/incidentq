'use client'
import { useState } from 'react'
import { FadeUp, motion, StaggerList, useReducedMotion } from '@/components/motion'
import { Banner, Button, Card, Chip, cx, IdChip, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { prettyComponent } from '@/lib/cases'
import type { HealthStatus } from '@/lib/health'
import { dur, ease } from '@/lib/theme'

export type RepairAction = { id: string; title: string; description: string; cost: number; risk: number; blast_radius: string; reversible: boolean; needs_approval: boolean; target: string; reason: string }
export type RepairPlan = {
  proven: boolean; component: string | null; not_proven_reason: string | null; action: RepairAction | null; alternatives: RepairAction[]; skipped: { id: string; title: string; reason: string }[]
  expected: { service: string; current_status: HealthStatus; expected_status: 'healthy' | 'unknown'; reason: string; evidence_ids: string[] }[]
  success_checks: { service: string; metric: string; text: string }[]; gate: { result: 'allowed' | 'needs_approval' | 'blocked'; reasons: string[] }; label: string; hold_minutes: number
}
export type RepairExplanation = { justification: string; runbook_steps: string[]; source: string; note?: string }

const GATE = {
  allowed: { word: 'Allowed', tone: 'bg-success-container text-on-success-container', icon: 'verified' },
  needs_approval: { word: 'Needs approval', tone: 'bg-warning-container text-on-warning-container', icon: 'how_to_reg' },
  blocked: { word: 'Blocked', tone: 'bg-error-container text-on-error-container', icon: 'block' },
} as const
const STATUS_WORD: Record<HealthStatus, string> = { degraded: 'Degraded', slower: 'Slower', healthy: 'Healthy', no_data: 'No data' }
const nm = (s: string) => prettyComponent(s.replace(/_AWS::.*$/, ''))

/** "If the repair is applied": the planner's choice, the repair gate, what each service is expected to do, and when we would call it live. Always labelled as a simulation. */
export function RepairPreview({ plan, explanation, simulated, readyAfterMinutes, awaiting, onDecide, busy, readOnly, emptyText }: {
  plan: RepairPlan | null; explanation?: RepairExplanation | null; simulated?: { sentence: string; simulated_at: string } | null; readyAfterMinutes?: number | null
  awaiting?: { reasons: string[] } | null; onDecide?: (approve: boolean, reason: string) => void; busy?: boolean; readOnly?: boolean; emptyText?: string
}) {
  const reduce = useReducedMotion()
  const [reason, setReason] = useState('')
  if (!plan) return <Card variant="outlined" className="flex items-center gap-3 text-body-m text-on-surface-variant"><Icon name="build_circle" size={24} />{emptyText ?? 'Repair planning not run yet.'}</Card>
  const g = GATE[plan.gate.result]
  const a = plan.action
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2"><Chip icon={<Icon name="science" size={16} />}>{plan.label}</Chip>
      {readyAfterMinutes != null && <Chip icon={<Icon name="timer" size={16} />}>Repair ready {readyAfterMinutes < 1 ? 'in under a minute' : `${Math.round(readyAfterMinutes)} min`} after the warning</Chip>}</div>
    <FadeUp><Card variant="filled" large className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className={cx('inline-flex h-10 items-center gap-2 rounded-md px-4 text-title-s', g.tone)}><Icon name={g.icon} size={20} fill />{g.word}</span>
        <div className="min-w-0 flex-1">{a ? <><div className="text-title-m text-on-surface">{a.title} on {nm(plan.component as string)}</div><div className="text-body-m text-on-surface-variant">{a.description}</div></> : <div className="text-title-m text-on-surface">No repair is chosen</div>}</div></div>
      {a && <div className="flex flex-wrap gap-2"><Chip>Cost {a.cost} of 5</Chip><Chip>Risk {a.risk} of 5</Chip><Chip icon={<Icon name={a.reversible ? 'undo' : 'block'} size={16} />}>{a.reversible ? 'Can be undone' : 'Cannot be undone'}</Chip><Chip>Touches the {a.blast_radius}</Chip></div>}
      <ul className="m-0 list-disc pl-5 text-body-m text-on-surface">{plan.gate.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
      {explanation?.justification && <div className="space-y-2 border-t border-outline-variant pt-3">
        <div className="flex flex-wrap items-center gap-2 text-label-l text-on-surface-variant"><Icon name="notes" size={18} />Why this action<Chip>{explanation.source === 'model' ? 'Written by the repair agent' : 'Fixed template'}</Chip></div>
        <p className="m-0 text-body-m text-on-surface">{explanation.justification}</p>
        {explanation.runbook_steps.length > 0 && <ol className="m-0 list-decimal pl-5 text-body-m text-on-surface">{explanation.runbook_steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
        {explanation.note && <p className="m-0 text-label-m text-on-surface-variant">{explanation.note}</p>}</div>}
      {plan.alternatives.length > 0 && <div className="border-t border-outline-variant pt-3 text-body-m"><div className="mb-1 text-label-l text-on-surface-variant">Other options, in order</div>
        <ul className="m-0 list-none space-y-1 p-0">{plan.alternatives.map(x => <li key={x.id}><b className="font-medium">{x.title}.</b> <span className="text-on-surface-variant">{x.reason}</span></li>)}</ul></div>}
    </Card></FadeUp>
    {awaiting && !simulated && <Card variant="outlined" large className="space-y-3 !border-secondary">
      <div className="flex items-center gap-2 text-title-m"><Icon name="how_to_reg" fill />The gate wants a person to decide</div>
      <ul className="m-0 list-disc pl-5 text-body-m">{awaiting.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
      {readOnly || !onDecide ? <Banner icon={<Icon name="lock" />}>This is a read-only view. Approving and rejecting are switched off.</Banner> : <>
        <TextField label="Reason (kept with the run)" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} />
        <div className="flex flex-wrap justify-end gap-2"><Button variant="outlined" disabled={busy} onClick={() => onDecide(false, reason)}>Reject the repair</Button><Button variant="filled" disabled={busy} onClick={() => onDecide(true, reason)}>Approve the simulated repair</Button></div></>}
    </Card>}
    {simulated && <motion.div initial={reduce ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: dur.medium3, ease: ease.emphasized }}>
      <Card variant="filled" className="flex items-center gap-3 !bg-tertiary-container text-on-tertiary-container"><Icon name="play_circle" size={28} fill /><div><div className="text-title-m">{simulated.sentence}</div><div className="text-label-m">At {simulated.simulated_at.slice(11, 19)} UTC. Nothing was changed anywhere.</div></div></Card></motion.div>}
    {plan.expected.length > 0 && <section aria-label="Expected effect on each service" className="space-y-2">
      <h3 className="m-0 text-title-m text-on-surface">What we expect for each service</h3>
      <StaggerList className="space-y-2" gap={0.05}>{plan.expected.map(e => <div key={e.service} className="rounded-md border border-outline-variant bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 truncate text-title-s" title={e.service}>{nm(e.service)}</span>
          <Chip>{STATUS_WORD[e.current_status]}</Chip><Icon name="arrow_forward" size={18} className="text-outline" />
          <span className={cx('inline-flex h-8 items-center rounded-sm px-3 text-label-l', e.expected_status === 'healthy' ? 'bg-success-container text-on-success-container' : 'bg-surface-container-highest text-on-surface-variant')}>{e.expected_status === 'healthy' ? 'Expected healthy' : 'Unknown'}</span></div>
        <p className="m-0 mt-1 text-body-m text-on-surface-variant">{e.reason}</p>
        {e.evidence_ids.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{e.evidence_ids.map((id, i) => <IdChip key={id} label={`[${i + 1}]`} id={id} />)}</div>}</div>)}</StaggerList></section>}
    {plan.success_checks.length > 0 && <section aria-label="Success checks" className="space-y-2">
      <h3 className="m-0 text-title-m text-on-surface">We will call it fixed when</h3>
      <ul className="m-0 list-none space-y-1 p-0">{plan.success_checks.map((c, i) => <li key={i} className="flex items-start gap-2 text-body-m text-on-surface"><Icon name="radio_button_unchecked" size={20} className="mt-0.5 text-outline" />{c.text}</li>)}</ul>
      <p className="m-0 text-label-m text-on-surface-variant">Each limit comes from that service&apos;s own earlier readings, with 25% room.</p></section>}
  </div>
}
