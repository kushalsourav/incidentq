'use client'
import { Reveal } from '@/components/motion'
import { PageHeader, SectionHeader } from '@/components/shell'
import { Card } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { Anatomy } from './Anatomy'

const TRUST: { icon: string; title: string; text: string; tone: string }[] = [
  { icon: 'psychology', title: 'The agents propose', text: 'The investigator is IncidentIQ\u2019s own tool-calling agent: it reads evidence with read-only tools and writes an answer. The improver is a LangChain agent with middleware: it studies development failures and drafts the next version as JSON and text. LangGraph runs the loop around them. Neither can act on anything outside its own record or folder.', tone: 'bg-tertiary-container text-on-tertiary-container' },
  { icon: 'gavel', title: 'The rule-based parts decide', text: 'The detector, the referee, the validator and the gate are plain code. The same inputs give the same result. They never ask a model whether something is true.', tone: 'bg-primary-container text-on-primary-container' },
  { icon: 'build', title: 'Only a proven cause may be repaired', text: 'Rules pick the cheapest action that can be undone, for the component the referee proved. A short agent explains it, and a person approves anything risky. Repairs are simulated on dataset replays: nothing real is changed and no recovery is claimed.', tone: 'bg-primary-container text-on-primary-container' },
  { icon: 'how_to_reg', title: 'A person has the last word', text: 'The gate can only ask for approval. A person approves or rejects, and an agent can never activate a version.', tone: 'bg-secondary-container text-on-secondary-container' },
  { icon: 'database', title: 'The data is the ground', text: 'Public datasets, hand-written training cases and imported logs. Known causes are kept away from the agents and shown only to the referee.', tone: 'bg-surface-container-highest text-on-surface' },
]
export function AboutScreen() {
  return <div className="space-y-8">
    <PageHeader title="How IncidentIQ is put together" supporting="A proving ground for AI incident agents. Our own agent investigates incidents, an independent referee checks every claim, and every new version is measured before it takes over." />
    <Reveal><Card large><Anatomy /></Card></Reveal>
    <section aria-labelledby="trust"><SectionHeader id="trust" title="What each kind of part is trusted with" />
      <div className="grid gap-4 min-[840px]:grid-cols-2">{TRUST.map((t, i) => <Reveal key={t.title} delay={i * 0.06}><div className={`flex h-full gap-4 rounded-md p-4 ${t.tone}`}>
        <Icon name={t.icon} size={28} fill /><div><h3 className="m-0 text-title-m">{t.title}</h3><p className="m-0 mt-1 text-body-m opacity-90">{t.text}</p></div></div></Reveal>)}</div></section>
    <Reveal><Card variant="outlined" className="flex gap-4"><Icon name="construction" size={28} /><div><h3 className="m-0 text-title-m text-on-surface">How it was built</h3>
      <p className="m-0 mt-1 text-body-m text-on-surface-variant">The code, specs, hooks and steering of this project were written with Kiro. Kiro is a development tool: nothing above runs inside it, and no part of the running system calls it.</p></div></Card></Reveal>
  </div>
}
