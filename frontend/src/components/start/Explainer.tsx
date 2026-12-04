'use client'
import Link from 'next/link'
import { motion, Reveal, StaggerList, useReducedMotion } from '@/components/motion'
import { SectionHeader } from '@/components/shell'
import { Card, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { useLookupLimit } from '@/lib/limits'
import { FAMILY_WORDS, NODE_BY_ID, type Family, type NodeId } from '@/lib/machine'
import { dur, ease } from '@/lib/theme'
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
const LEGEND: Family[] = ['ai', 'rules', 'human']
type Stage = { id: string; title: string; icon: string; line: string; parts: NodeId[] }
/** The machine as three stages. Each stage holds its parts, coloured by what kind of part it is. */
const STAGES: Stage[] = [
  { id: 'investigate', title: 'Investigate', icon: 'travel_explore', line: 'An agent reads the alert and the data so far, and looks things up.', parts: ['data', 'detector', 'investigator', 'tools', 'evidence'] },
  { id: 'check', title: 'Check', icon: 'fact_check', line: 'Plain code tests every claim against the evidence.', parts: ['judge', 'verdict', 'repair'] },
  { id: 'improve', title: 'Improve', icon: 'trending_up', line: 'A wrong answer becomes a better version, once you approve it.', parts: ['improver', 'validator', 'benchmark', 'gate', 'approval'] },
]
/** A line between two stages with one small dot travelling along it. The dot rests in the middle when motion is reduced. */
function Arrow({ vertical }: { vertical?: boolean }) {
  const reduce = useReducedMotion()
  const to = reduce ? { opacity: 1 } : { opacity: [0, 1, 1, 0] }
  return <div aria-hidden className={cx('items-center text-outline', vertical ? 'flex h-10 flex-col min-[840px]:hidden' : 'hidden w-14 min-[840px]:flex')}>
    <div className={cx('relative flex-1 bg-outline-variant', vertical ? 'w-0.5' : 'h-0.5 w-full')}>
      <motion.span className="absolute size-2.5 rounded-full bg-primary" style={vertical ? { left: -4, top: reduce ? '45%' : undefined } : { top: -4, left: reduce ? '45%' : undefined }}
        initial={false} animate={reduce ? to : { ...to, ...(vertical ? { top: ['0%', '100%'] } : { left: ['0%', '100%'] }) }}
        transition={reduce ? { duration: 0 } : { duration: 1.8, ease: 'linear', repeat: Infinity, repeatDelay: 0.4 }} />
    </div>
    <Icon name={vertical ? 'arrow_downward' : 'arrow_forward'} size={16} />
  </div>
}
/** How it works, compact and read-only: three stages with the parts of each, coloured by kind, and the colour legend. */
export function HowItWorksStrip() {
  const reduce = useReducedMotion()
  return <section aria-labelledby="how-title" className="flex flex-col gap-3">
    <Reveal><SectionHeader id="how-title" title="How it works" supporting="Three stages. Each part is coloured by what kind of part it is." /></Reveal>
    <Card variant="outlined" className="flex flex-col gap-4">
      <div className="flex flex-col items-stretch min-[840px]:flex-row" role="list" aria-label="The three stages of IncidentIQ">
        {STAGES.map((st, i) => <div key={st.id} className="contents">
          <motion.div role="listitem" initial={reduce ? false : { opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.3 }} transition={{ duration: dur.medium2, delay: i * 0.12, ease: ease.decelerate }}
            className="flex min-w-0 flex-1 flex-col gap-3 rounded-md bg-surface-container-low p-4">
            <div className="flex items-center gap-2"><span className="grid size-9 place-items-center rounded-full bg-primary-container text-on-primary-container"><Icon name={st.icon} size={20} /></span><h3 className="m-0 text-title-m text-on-surface">{st.title}</h3></div>
            <p className="m-0 text-body-s text-on-surface-variant">{st.line}</p>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{st.parts.map(id => { const n = NODE_BY_ID[id]
              return <li key={id}><span title={n.what} className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-2 text-label-l', FAMILY_WORDS[n.family].container)}><Icon name={n.icon} size={16} />{n.title}</span></li> })}</ul>
          </motion.div>
          {i < STAGES.length - 1 && <><Arrow /><Arrow vertical /></>}
        </div>)}
      </div>
      <div className="flex flex-wrap items-center gap-4 text-label-m text-on-surface-variant">
        {LEGEND.map(f => <span key={f} className="inline-flex items-center gap-2"><i className={cx('inline-block size-3 rounded-full', FAMILY_WORDS[f].dot)} />{f === 'ai' ? 'An AI agent' : f === 'rules' ? 'Rules, no AI' : 'A person decides'}</span>)}
        <span className="inline-flex items-center gap-2"><i className={cx('inline-block size-3 rounded-full', FAMILY_WORDS.data.dot)} />Data</span>
        <Link href="/how-it-works" className="ml-auto text-label-l">See every part in motion</Link>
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
