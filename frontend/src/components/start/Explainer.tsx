'use client'
import Link from 'next/link'
import { Reveal, StaggerList } from '@/components/motion'
import { SectionHeader } from '@/components/shell'
import { Card, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { useLookupLimit } from '@/lib/limits'
import { FAMILY_WORDS, NODES, type Family } from '@/lib/machine'
/** What IncidentIQ is, in three sentences. */
export function WhatIs() {
  return <section aria-labelledby="what-title" className="flex flex-col gap-3">
    <Reveal><SectionHeader id="what-title" title="What is IncidentIQ" /></Reveal>
    <Reveal delay={0.05}><div className="flex max-w-[80ch] flex-col gap-2 text-body-l text-on-surface">
      <p className="m-0">An AI agent investigates an incident.</p>
      <p className="m-0">A referee with no AI checks every claim against the evidence: proven, or honestly not proven.</p>
      <p className="m-0">When the agent is wrong it drafts a better version of itself, which goes live only if it does better on incidents it has never seen and you approve.</p>
    </div></Reveal>
  </section>
}
const ORDER = ['data', 'detector', 'investigator', 'tools', 'evidence', 'judge', 'verdict', 'repair', 'improver', 'validator', 'benchmark', 'gate', 'approval'] as const
const LEGEND: Family[] = ['ai', 'rules', 'human']
/** The machine in one read-only strip: each part, coloured by what it is, with the colour legend. */
export function HowItWorksStrip() {
  const byId = new Map(NODES.map(n => [n.id, n]))
  return <section aria-labelledby="how-title" className="flex flex-col gap-3">
    <Reveal><SectionHeader id="how-title" title="How it works" supporting="Each part of the machine, and what kind of part it is." /></Reveal>
    <Card variant="outlined" className="flex flex-col gap-3">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1 gap-y-2 p-0" aria-label="The parts of IncidentIQ in order">
        {ORDER.map((id, i) => { const n = byId.get(id); if (!n) return null
          return <li key={id} className="flex items-center gap-1">
            <span title={n.what} className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-2 text-label-l', FAMILY_WORDS[n.family].container)}><Icon name={n.icon} size={16} />{n.title}</span>
            {i < ORDER.length - 1 && <Icon name="arrow_forward" size={16} className="text-outline" />}
          </li> })}
      </ol>
      <div className="flex flex-wrap items-center gap-4 text-label-m text-on-surface-variant">
        {LEGEND.map(f => <span key={f} className="inline-flex items-center gap-2"><i className={cx('inline-block size-3 rounded-full', FAMILY_WORDS[f].dot)} />{f === 'ai' ? 'An AI agent' : f === 'rules' ? 'Rules, no AI' : 'A person decides'}</span>)}
        <Link href="/how-it-works" className="ml-auto text-label-l">See it in motion</Link>
      </div>
    </Card>
  </section>
}
/** The four steps of one investigation. */
export function HowInvestigates() {
  const limit = useLookupLimit()
  const steps = [
    { icon: 'visibility', title: 'It sees the alert and the data so far', text: 'Nothing else: no answer key, no later data.' },
    { icon: 'travel_explore', title: 'It looks things up', text: `With read-only tools: metric comparisons, log searches and the service map, up to ${limit ?? 'a fixed number of'} lookups.` },
    { icon: 'edit_note', title: 'It names a cause, or says there is not enough', text: 'Every claim cites the evidence it rests on.' },
    { icon: 'gavel', title: 'The referee checks every citation', text: 'A repair is proposed only for a proven cause, and never run.' },
  ]
  return <section aria-labelledby="inv-how-title" className="flex flex-col gap-3">
    <Reveal><SectionHeader id="inv-how-title" title="How the investigator works" /></Reveal>
    <StaggerList className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2 min-[1200px]:grid-cols-4" gap={0.08}>
      {steps.map((s, i) => <Card key={s.title} variant="outlined" className="flex flex-col gap-2">
        <span className="grid size-10 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name={s.icon} size={22} /></span>
        <div className="text-title-s text-on-surface">{i + 1}. {s.title}</div>
        <p className="m-0 text-body-m text-on-surface-variant">{s.text}</p>
      </Card>)}
    </StaggerList>
  </section>
}
