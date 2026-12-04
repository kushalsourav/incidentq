'use client'
import { motion, useReducedMotion } from '@/components/motion'
import { Button, Chip, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { AgentVersion, AgentVersions, Benchmark } from '@/lib/api'
import { latestByVersion, rightCount, totalCount } from '@/lib/benchmarks'
import { deltaOf, gateDecision, parentOf, visibleVersions, type Rate } from '@/lib/evolution'
import { versionWord } from '@/lib/shift'
import { dur, ease } from '@/lib/theme'
import { whatChanged } from '@/lib/versionDiff'
type Node = { v: AgentVersion; kids: Node[] }
const SETS = [{ suite: 'catalog', split: 'heldout', label: 'Unseen', of: 5 }, { suite: 'catalog', split: 'dev', label: 'Practice', of: 4 }] as const
const rate = (list: Benchmark[], version: string, suite: string, split: string): Rate => { const b = latestByVersion(list, suite, split).get(version); return b && totalCount(b) ? { solved: rightCount(b), total: totalCount(b) } : null }
function build(shown: AgentVersion[], all: AgentVersion[]): Node[] {
  const nodes = new Map(shown.map(v => [v.version, { v, kids: [] as Node[] }]))
  const roots: Node[] = []
  for (const n of nodes.values()) { const p = parentOf(n.v, all); const parent = p ? nodes.get(p.version) : undefined; if (parent) parent.kids.push(n); else roots.push(n) }
  return roots
}
function Delta({ n, label }: { n: number; label: string }) {
  const tone = n > 0 ? 'bg-success-container text-on-success-container' : n < 0 ? 'bg-error-container text-on-error-container' : 'bg-surface-container-highest text-on-surface-variant'
  return <span className={cx('inline-flex h-7 items-center gap-1 rounded-sm px-2 text-label-m', tone)}><Icon name={n > 0 ? 'arrow_upward' : n < 0 ? 'arrow_downward' : 'remove'} size={14} />{label} {n > 0 ? `+${n}` : n}</span>
}
/** The versions as one family tree: the first version, the ones a person wrote after it, and the improver's candidates under the version each was drafted from. Every node shows how it did on the unseen and the practice incidents. */
export function FamilyTree({ versions, bench, current, readOnly, onSwitch }: { versions: AgentVersions; bench: Benchmark[]; current: string; readOnly: boolean; onSwitch: (version: string) => void }) {
  const reduce = useReducedMotion()
  const { shown, hidden, candidate } = visibleVersions(versions.items, current, bench)
  const roots = build(shown, versions.items)
  const row = (n: Node, depth: number, i: number): React.ReactNode => {
    const v = n.v, parent = parentOf(v, versions.items)
    const inUse = v.version === current
    const rates = SETS.map(s => ({ ...s, r: rate(bench, v.version, s.suite, s.split), before: parent ? rate(bench, parent.version, s.suite, s.split) : null }))
    const measured = rates.some(x => x.r)
    const decision = gateDecision(versions.history, v.version)
    const added = parent ? whatChanged(parent, v) : []
    return <li key={v.version} className="list-none">
      {parent && <div className="mb-2 ml-1 flex flex-col gap-1 border-l-2 border-outline-variant pl-3">
        <div className="text-label-l text-on-surface">What it changed compared with {parent.version}</div>
        {added.length > 0 ? <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{added.map(t => <li key={t} className="flex items-start gap-2 text-body-s text-on-surface-variant"><Icon name="arrow_right_alt" size={16} className="mt-0.5 text-primary" />{t}</li>)}</ul>
          : <span className="text-body-s text-on-surface-variant">No difference in the version files.</span>}
        <div className="flex flex-wrap gap-1">{rates.map(x => { const d = deltaOf(x.before, x.r); return d == null ? null : <Delta key={x.label} label={x.label} n={d} /> })}</div>
      </div>}
      <motion.div initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate, delay: Math.min(0.5, (depth + i) * 0.08) }}
        className={cx('flex flex-col gap-2 rounded-md p-4', inUse ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container-low')}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-title-m">{inUse && <Icon name="military_tech" size={18} fill />}{versionWord(v.version)}</span>
          {inUse && <Chip selected>In use</Chip>}
          {v.version === candidate && !inUse && <Chip>Newest candidate</Chip>}
          <Chip>{v.author === 'improver agent' ? 'Drafted by the improver' : 'Written by a person'}{v.author === 'improver agent' && parent ? `, from ${parent.version}` : ''}</Chip>
          {decision && <Chip>{decision === 'blocked' ? 'The gate blocked it' : decision === 'forced' ? 'Promoted by force' : 'The gate passed it'}</Chip>}
          {!inUse && !readOnly && <Button variant="text" className="ml-auto" onClick={() => onSwitch(v.version)}>Switch to this version</Button>}
        </div>
        <div className={cx('flex flex-wrap gap-x-6 gap-y-1 text-body-m', inUse ? 'text-on-primary-container' : 'text-on-surface')}>
          {measured && rates.map(x => <span key={x.label}>{x.label}: {x.r ? `${x.r.solved} of ${x.r.total} proven` : 'not tested yet'}</span>)}
          {!measured && <span className="text-on-surface-variant">Not tested yet</span>}
        </div>
      </motion.div>
      {n.kids.length > 0 && <ul className="m-0 mt-3 flex list-none flex-col gap-4 border-l border-outline-variant pl-5 pt-1" style={{ marginLeft: 12 }}>{n.kids.map((k, j) => row(k, depth + 1, j))}</ul>}
    </li>
  }
  return <div className="flex flex-col gap-4">
    <ul className="m-0 flex list-none flex-col gap-4 p-0" aria-label="Investigator versions, from the first to the newest candidate">{roots.map((r, i) => row(r, 0, i))}</ul>
    {hidden.length > 0 && <details className="text-body-m">
      <summary className="cursor-pointer text-label-l text-primary">Older drafts ({hidden.length})</summary>
      <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">{hidden.map(h => <li key={h.version}><Chip>{h.version} · {h.author === 'improver agent' ? 'draft' : 'written by a person'}{parentOf(h, versions.items) ? ` · from ${parentOf(h, versions.items)!.version}` : ''}</Chip></li>)}</ul>
      <p className="mb-0 mt-2 text-body-s text-on-surface-variant">None of these has test results. Their files are kept.</p>
    </details>}
    <History events={versions.history} />
  </div>
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "4 Dec, 19:40: switched to v4 by you" for the latest changes of the version in use. */
function History({ events }: { events: AgentVersions['history'] }) {
  const moves = events.filter(e => ['activated', 'activated_without_improvement', 'forced', 'rolled_back'].includes(e.kind)).slice(0, 3)
  if (moves.length === 0) return null
  const when = (iso: string) => { const d = new Date(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
  const who = (a: string) => (a === 'user' ? 'you' : /approval|orchestrator/.test(a) ? 'you, after a run' : a)
  return <div className="flex flex-col gap-0.5 text-label-m text-on-surface-variant" aria-label="History">
    <span className="text-label-l text-on-surface">History</span>
    {moves.map(e => <span key={e.id}>{when(e.at)}: {e.kind === 'rolled_back' ? 'rolled back to' : 'switched to'} {e.version} by {who(e.actor)}{e.kind === 'forced' ? ' (a person\u2019s decision, though it was worse somewhere)' : ''}</span>)}
  </div>
}
