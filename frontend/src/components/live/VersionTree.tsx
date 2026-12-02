'use client'
import { motion, useReducedMotion } from '@/components/motion'
import { cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { AgentVersion } from '@/lib/api'
import { dur, ease } from '@/lib/theme'
type Node = AgentVersion & { kids: Node[] }
const build = (items: AgentVersion[]): Node[] => {
  const by = new Map(items.map(v => [v.version, { ...v, kids: [] as Node[] }]))
  const roots: Node[] = []
  for (const n of by.values()) { const p = n.parent ? by.get(n.parent) : undefined; if (p) p.kids.push(n); else roots.push(n) }
  const order = (a: Node, b: Node) => a.version.localeCompare(b.version, undefined, { numeric: true })
  for (const n of by.values()) n.kids.sort(order)
  return roots.sort(order)
}
/** Which version came from which: the family tree of investigator versions. The champion is the one new incidents use; marks come from the shift's own events. */
export function VersionTree({ items, champion, marks = {} }: { items: AgentVersion[]; champion: string | null; marks?: Record<string, { text: string; tone: 'good' | 'bad' | 'wait' }> }) {
  const reduce = useReducedMotion()
  const roots = build(items.filter(v => v.valid))
  const row = (n: Node, depth: number, i: number): React.ReactNode => {
    const isChampion = n.version === champion
    const mark = marks[n.version]
    return <li key={n.version} className="list-none">
      <motion.div initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate, delay: Math.min(0.4, (depth + i) * 0.05) }}
        className="flex flex-wrap items-center gap-2 py-1">
        <span className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-3 text-label-l', isChampion ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface')}>
          {isChampion && <Icon name="military_tech" size={16} fill />}{n.version}</span>
        {isChampion && <span className="text-label-m text-primary">Champion</span>}
        {mark && <span className={cx('inline-flex h-6 items-center rounded-sm px-2 text-label-s', mark.tone === 'good' ? 'bg-success-container text-on-success-container' : mark.tone === 'bad' ? 'bg-error-container text-on-error-container' : 'bg-warning-container text-on-warning-container')}>{mark.text}</span>}
        <span className="text-label-m text-on-surface-variant">{n.author === 'improver agent' ? 'drafted by the improver' : 'written by a person'}{n.tools ? `, ${n.tools.length} tool${n.tools.length === 1 ? '' : 's'}` : ''}</span>
      </motion.div>
      {n.kids.length > 0 && <ul className="m-0 ml-4 space-y-0 border-l border-outline-variant pl-4">{n.kids.map((k, j) => row(k, depth + 1, j))}</ul>}
    </li>
  }
  if (roots.length === 0) return <p className="m-0 text-body-m text-on-surface-variant">No version is loaded.</p>
  return <ul className="m-0 p-0" aria-label="Investigator versions and where each came from">{roots.map((r, i) => row(r, 0, i))}</ul>
}
