'use client'
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { MakeActive } from '@/components/live/MakeActive'
import { VersionTree } from '@/components/live/VersionTree'
import { SectionHeader } from '@/components/shell'
import { Banner, Button, Card, Chip, Select, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type AgentVersions } from '@/lib/api'
const hasMetricTools = (v?: { tools: string[] | null; tool_specs?: unknown[] } | null) => !!v && ((v.tools ?? []).some(t => t === 'rank_metric_changes' || t === 'compare_windows') || (v.tool_specs?.length ?? 0) > 0)
/** Which investigator version is the champion, where each came from, and the one place to make another version active (through the gate, with a person's confirmation). */
export function VersionDesk() {
  const { health } = useApp()
  const readOnly = !!health?.read_only
  const [versions, setVersions] = useState<AgentVersions | null | undefined>(undefined)
  const [pick, setPick] = useState('')
  const [open, setOpen] = useState(false)
  const load = useCallback(() => { api<AgentVersions>('/api/agent-versions').then(setVersions).catch(() => setVersions(null)) }, [])
  useEffect(load, [load])
  if (versions === undefined) return <Skeleton className="h-40 w-full" />
  if (versions === null) return <Card variant="outlined" className="text-body-m text-on-surface-variant">The versions could not be loaded.</Card>
  const active = versions.active_version
  const chosen = versions.items.find(v => v.version === (pick || active)) ?? null
  const differs = !!chosen && chosen.version !== active && chosen.valid
  return <section aria-labelledby="versions-title" className="space-y-3">
    <SectionHeader id="versions-title" title="Investigator versions" supporting="The champion is the version every new incident uses. Shifts promote a new one only after you say yes." />
    <Card variant="outlined" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Select label="Version" aria-label="Investigator version" value={pick || active} onChange={e => setPick(e.target.value === active ? '' : e.target.value)} className="w-52">
          {versions.items.filter(v => v.valid).map(v => <option key={v.version} value={v.version}>{v.version}{v.version === active ? ' (champion)' : ''}</option>)}</Select>
        {differs && !readOnly && <Button variant="tonal" icon={<Icon name="swap_horiz" size={18} />} onClick={() => setOpen(true)}>Make {chosen!.version} active…</Button>}
        {chosen && <Chip>{chosen.author === 'improver agent' ? 'Drafted by the improver' : 'Written by a person'}</Chip>}
        {chosen?.parent && <Chip>From {chosen.parent}</Chip>}
      </div>
      {chosen && !hasMetricTools(chosen) && <Banner icon={<Icon name="warning" />}>{chosen.version} has no metric tools, and the real AWS incidents are metrics only. It can only search log rows, so expect it to run out of steps.</Banner>}
      {chosen?.change_spec?.Change && <p className="m-0 text-body-m text-on-surface"><b className="font-medium">What changed:</b> {chosen.change_spec.Change}</p>}
      <VersionTree items={versions.items} champion={active} />
    </Card>
    {open && chosen && <MakeActive active={active} candidate={chosen.version} open onClose={() => setOpen(false)} onDone={load} />}
  </section>
}
