'use client'
import { motion, useReducedMotion } from '@/components/motion'
import { Card } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { AgentVersion } from '@/lib/api'
import { dur, ease } from '@/lib/theme'
type Result = { right: number; total: number } | null
function Line({ label, r }: { label: string; r: Result }) {
  const reduce = useReducedMotion()
  return <div className="flex flex-col gap-1">
    <p className="m-0 text-body-l text-on-surface">{label}: {r ? `${r.right} of ${r.total} proven` : 'not tested yet'}</p>
    {r && <div className="h-2 max-w-[360px] overflow-hidden rounded-full bg-surface-container-highest" role="img" aria-label={`${label}: ${r.right} of ${r.total} proven`}>
      <motion.div className="h-full rounded-full bg-primary" initial={reduce ? false : { width: 0 }} animate={{ width: `${(r.right / r.total) * 100}%` }} transition={{ duration: dur.long2, ease: ease.emphasized }} /></div>}
  </div>
}
const abilities = (tools: string[]) => {
  const can = [tools.includes('search_evidence') && 'search logs', (tools.includes('compare_windows') || tools.includes('rank_metric_changes')) && 'compare metrics before and during an incident', tools.includes('component_neighbors') && 'follow the service map'].filter(Boolean) as string[]
  return can.length ? `It can ${can.length > 1 ? `${can.slice(0, -1).join(', ')} and ${can[can.length - 1]}` : can[0]}.` : 'It can read the evidence of an incident.'
}
/** The version in use: who wrote it, which model answers, what it can do and how it did on the unseen and the practice incidents. */
export function InUse({ version, model, unseen, practice }: { version: AgentVersion | undefined; model: string | null; unseen: Result; practice: Result }) {
  if (!version) return null
  const limit = version.limits?.max_steps
  return <Card variant="filled" large className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-2 text-title-l text-on-surface"><Icon name="smart_toy" size={24} fill className="text-primary" />
      Version {version.version.replace(/^v/i, '')} <span className="text-body-l text-on-surface-variant">· {version.author === 'improver agent' ? `drafted by the improver${version.parent ? `, from ${version.parent}` : ''}` : 'written by a person'}{model ? ` · ${model}` : ''}</span></div>
    <p className="m-0 text-body-m text-on-surface">Reads only. {abilities(version.tools ?? [])}{limit ? ` Up to ${limit} lookups.` : ''}</p>
    <div className="flex flex-col gap-3"><Line label="Unseen incidents" r={unseen} /><Line label="Practice incidents" r={practice} /></div>
  </Card>
}
