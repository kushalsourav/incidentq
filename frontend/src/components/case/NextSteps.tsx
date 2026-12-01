'use client'
import { useState, type ReactNode } from 'react'
import { StaggerList } from '@/components/motion'
import { Card, CardHeader, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { fmtClock } from '@/lib/fmt'
import type { Story } from '@/lib/outage'
import { useCase } from './CaseContext'

const WORKAROUND = /work\s?around|alternative|web (?:version|app)|use the (?:web|mobile)|in the meantime/i

/**
 * "What you can do now" for someone else's outage. Suggestions for your own side, each tied to what the provider's updates say.
 * Nothing here says how the provider's systems work.
 */
export function NextSteps({ story }: { story: Story | null }) {
  const { incident } = useCase()
  const [done, setDone] = useState<Record<number, boolean>>({})
  const links = ((incident.provenance as { links?: string[] } | undefined)?.links ?? []).slice(0, 3)
  const first = story?.markers.find(m => m.kind === 'first_report')
  const resolved = story?.markers.find(m => m.kind === 'resolved')
  const workaround = story?.events.find(e => WORKAROUND.test(e.text))
  const items: { text: ReactNode }[] = [
    { text: <>Watch the provider&rsquo;s own status page for new updates{links.length > 0 && <>: {links.map((l, i) => <span key={l}>{i > 0 && ', '}<a href={l} target="_blank" rel="noopener noreferrer">{new URL(l).hostname}</a></span>)}</>}.</> },
    ...(workaround ? [{ text: <>The update at {fmtClock(workaround.at)} UTC mentions a workaround: &ldquo;{workaround.text.length > 200 ? workaround.text.slice(0, 199) + '\u2026' : workaround.text}&rdquo; Check whether it applies to you before relying on it.</> }] : []),
    { text: <>Tell your own users what the provider has confirmed{first ? `, and since when (first report at ${fmtClock(first.at)} UTC)` : ''}, and that you are waiting on the provider.</> },
    { text: <>Write down when your own users first felt it, so you can compare with the provider&rsquo;s report once it is published.</> },
    ...(resolved ? [] : [{ text: <>The updates do not yet say the issue is resolved. Check again before telling your users it is over.</> }]),
  ]
  return <Card variant="outlined" className="!p-0"><div className="px-4 pt-4"><CardHeader title="What you can do now" supporting="Suggestions for your side only. They say nothing about how the provider's systems work." leading={<Icon name="checklist" className="text-primary" />} /></div>
    <StaggerList as="ul" className="m-0 list-none p-2" gap={0.06}>{items.map((it, i) => <div key={i} className="flex items-start gap-3 rounded-sm px-2 py-2">
      <button type="button" role="checkbox" aria-checked={!!done[i]} aria-label="Mark as done" onClick={() => setDone(d => ({ ...d, [i]: !d[i] }))} className="state-layer mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-xs border-2 border-on-surface-variant">
        {done[i] && <Icon name="check" size={14} className="text-primary" />}</button>
      <div className={cx('text-body-m', done[i] ? 'text-on-surface-variant line-through' : 'text-on-surface')}>{it.text}</div></div>)}</StaggerList>
    <p className="m-0 px-4 pb-3 text-label-m text-on-surface-variant">Ticks stay on your screen only.</p>
  </Card>
}
