'use client'
import { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { Button, Chip, cx, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { prettyComponent } from '@/lib/cases'
import type { Health, HealthService, HealthStatus } from '@/lib/health'
import { dur, ease } from '@/lib/theme'

const WORDS: Record<HealthStatus, { word: string; tone: string; icon: string }> = {
  degraded: { word: 'Degraded', tone: 'bg-error-container text-on-error-container', icon: 'error' },
  slower: { word: 'Slower', tone: 'bg-warning-container text-on-warning-container', icon: 'schedule' },
  healthy: { word: 'Healthy', tone: 'bg-success-container text-on-success-container', icon: 'check_circle' },
  no_data: { word: 'No data', tone: 'bg-surface-container-highest text-on-surface-variant', icon: 'help' },
}
const name = (s: string) => prettyComponent(s.replace(/_AWS::.*$/, ''))
const at = (iso: string | null) => (iso ? `${iso.slice(11, 16)} UTC` : null)

/** The main number in plain words. */
export function plainNumber(s: HealthService): string {
  if (s.ratio == null || !s.metric) return 'No readings yet'
  const m = s.metric.replace('.', ' ')
  if (s.kind === 'availability') return `${m} at ${Math.round(s.ratio * 100)}% of normal`
  return s.status === 'healthy' ? `${m} about normal` : `${m} ${s.ratio >= 1 ? `${s.ratio.toFixed(1)}× normal` : `${(1 / Math.max(s.ratio, 1e-9)).toFixed(1)}× below normal`}`
}

function Tile({ s, first }: { s: HealthService; first: boolean }) {
  const reduce = useReducedMotion()
  const w = WORDS[s.status]
  return <motion.li layout={!reduce} initial={reduce ? false : { opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={reduce ? undefined : { opacity: 0, scale: 0.92 }} transition={{ duration: dur.medium2, ease: ease.emphasized }}
    className={cx('flex min-w-0 flex-col gap-1 rounded-md border p-3 transition-colors duration-300', s.status === 'degraded' ? 'border-error' : s.status === 'slower' ? 'border-warning' : 'border-outline-variant', 'bg-surface')}>
    <div className="flex items-start gap-2"><span className="min-w-0 flex-1 truncate text-title-s text-on-surface" title={s.service}>{name(s.service)}</span>
      <span className={cx('inline-flex h-6 shrink-0 items-center gap-1 rounded-sm px-2 text-label-m transition-colors duration-300', w.tone)}><Icon name={w.icon} size={14} fill />{w.word}</span></div>
    <div className="text-body-m text-on-surface">{plainNumber(s)}</div>
    <div className="flex flex-wrap items-center gap-1 text-label-m text-on-surface-variant">
      {s.first_changed_at && <span>since {at(s.first_changed_at)}</span>}
      {first && <span className="inline-flex h-5 items-center gap-1 rounded-xs bg-primary px-1.5 text-label-s text-on-primary"><Icon name="flag" size={12} fill />First to change</span>}</div>
  </motion.li>
}

/** One tile per service, worst first. Services that did not change collapse into one line. */
export function ServiceBoard({ health, loading }: { health: Health | null; loading?: boolean }) {
  const [all, setAll] = useState(false)
  if (loading) return <Skeleton className="h-32 w-full" />
  if (!health || !health.services.length) return <div className="rounded-md border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant">No service has two readings yet, so there is nothing to compare.</div>
  const moved = health.services.filter(s => s.status === 'degraded' || s.status === 'slower')
  const calm = health.services.filter(s => !(s.status === 'degraded' || s.status === 'slower'))
  return <div className="space-y-3">
    <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3" aria-label="Services right now">
      <AnimatePresence initial={false}>{moved.map(s => <Tile key={s.service} s={s} first={s.service === health.first_to_change} />)}</AnimatePresence></ul>
    {moved.length > 0 && !health.first_to_change && health.changed_together > 1 && <p className="m-0 text-label-m text-on-surface-variant">{health.changed_together} services changed at the same reading, so none of them is marked first. Readings are minutes apart.</p>}
    {calm.length > 0 && <div className="space-y-2">
      <Button variant="text" icon={<Icon name={all ? 'expand_less' : 'expand_more'} size={18} />} onClick={() => setAll(a => !a)}>{calm.length} {calm.length === 1 ? 'service' : 'services'} healthy{calm.some(c => c.status === 'no_data') ? ' or without readings' : ''}</Button>
      {all && <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[600px]:grid-cols-2 min-[1200px]:grid-cols-3">{calm.map(s => <Tile key={s.service} s={s} first={false} />)}</ul>}</div>}
    <div className="flex flex-wrap gap-2"><Chip icon={<Icon name="info" size={16} />}>Each service is compared with its own earlier readings. This shows what changed, not why.</Chip></div>
  </div>
}
