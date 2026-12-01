'use client'
import { Reveal } from '@/components/motion'
import { PageHeader, SectionHeader } from '@/components/shell'
import { Card } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { Anatomy } from './Anatomy'

const TRUST: { icon: string; title: string; text: string; tone: string }[] = [
  { icon: 'psychology', title: 'The AI part proposes', text: 'The investigator reads evidence with read-only tools and writes an answer. Every claim must point to a row it opened. Its confidence is its own estimate, not a measurement.', tone: 'bg-tertiary-container text-on-tertiary-container' },
  { icon: 'gavel', title: 'The rule-based parts decide', text: 'The detector, the judge and the promotion gate are plain code. The same inputs give the same result. They never ask a model whether something is true.', tone: 'bg-primary-container text-on-primary-container' },
  { icon: 'auto_awesome', title: 'Kiro builds the next version', text: 'Failures become proposals. A person reviews each one, then Kiro writes the next investigator version as files that can be diffed, benchmarked and rolled back.', tone: 'bg-secondary-container text-on-secondary-container' },
  { icon: 'database', title: 'The data is the ground', text: 'Public datasets, hand-written training cases and imported logs. Known causes are kept away from the investigator and shown only to the judge.', tone: 'bg-surface-container-highest text-on-surface' },
]
export function AboutScreen() {
  return <div className="space-y-8">
    <PageHeader title="How IncidentIQ is put together" supporting="A proving ground for AI incident agents. Our own agent investigates incidents, an independent referee checks every claim, and every new version is measured before it takes over." />
    <Reveal><Card large><Anatomy /></Card></Reveal>
    <section aria-labelledby="trust"><SectionHeader id="trust" title="What each kind of part is trusted with" />
      <div className="grid gap-4 min-[840px]:grid-cols-2">{TRUST.map((t, i) => <Reveal key={t.title} delay={i * 0.06}><div className={`flex h-full gap-4 rounded-md p-4 ${t.tone}`}>
        <Icon name={t.icon} size={28} fill /><div><h3 className="m-0 text-title-m">{t.title}</h3><p className="m-0 mt-1 text-body-m opacity-90">{t.text}</p></div></div></Reveal>)}</div></section>
  </div>
}
