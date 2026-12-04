'use client'
import Link from 'next/link'
import { Chip, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { Benchmark } from '@/lib/api'
import type { CatalogEntry } from '@/lib/catalog'
import { classifyBenchmarkCase, isGood, OUTCOME_WORDS, type OutcomeKind } from '@/lib/outcome'
const DATASET: Record<string, string> = { petshop: 'Amazon PetShop', rcaeval: 'RCAEval', loghub: 'LogHub', example: 'Example case' }
const ICON: Record<string, string> = { proven: 'verified', declined: 'verified', wrong: 'cancel', guessing: 'cancel', nocause: 'help', undetermined: 'help', ranout: 'timer', unscored: 'help', pending: 'remove' }
const WORD: Partial<Record<OutcomeKind, string>> = { nocause: 'No cause', undetermined: 'No cause', ranout: 'Stopped', wrong: 'Wrong', guessing: 'Wrong' }
function Result({ kind }: { kind: OutcomeKind | null }) {
  if (!kind || kind === 'pending') return <span className="text-on-surface-variant">Not tested yet</span>
  return <span className={cx('inline-flex items-center gap-1', isGood(kind) ? 'text-success' : kind === 'wrong' || kind === 'guessing' ? 'text-error' : 'text-on-surface-variant')}><Icon name={ICON[kind] ?? 'help'} size={18} fill />{WORD[kind] ?? OUTCOME_WORDS[kind]}</span>
}
/** What the version in use is tested on: the nine incidents with an answer key, which set each belongs to, and how the version did on each. */
export function TestedOn({ entries, results }: { entries: CatalogEntry[]; results: { dev: Benchmark | null; heldout: Benchmark | null } }) {
  const scored = entries.filter(e => e.learning && e.answer === 'known').sort((a, b) => (a.learning === b.learning ? a.n - b.n : a.learning === 'practice' ? -1 : 1))
  const unkeyed = entries.filter(e => e.answer === 'none')
  const outcome = (e: CatalogEntry): OutcomeKind | null => {
    const bm = e.learning === 'practice' ? results.dev : results.heldout
    const c = bm?.cases.find(x => x.incident_id === e.id)
    return bm ? (c ? classifyBenchmarkCase(c).kind : null) : null
  }
  return <div className="flex flex-col gap-3">
    <p className="m-0 text-body-m text-on-surface-variant">Practice: the improver may learn from these. Unseen: only the gate sees them, so they show real improvement.</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse text-body-m">
      <thead><tr className="text-left text-label-m text-on-surface-variant"><th className="py-2 pr-3 font-medium">Incident</th><th className="py-2 pr-3 font-medium">Dataset</th><th className="py-2 pr-3 font-medium">Set</th><th className="py-2 pr-3 font-medium">Answer key</th><th className="py-2 font-medium">Version in use</th></tr></thead>
      <tbody>
        {scored.map(e => <tr key={e.id} className="border-t border-outline-variant">
          <td className="py-2 pr-3"><Link href={`/incidents/${encodeURIComponent(e.id)}`}>{e.title}</Link></td>
          <td className="py-2 pr-3"><Chip>{DATASET[e.dataset] ?? e.dataset}</Chip></td>
          <td className="py-2 pr-3">{e.learning === 'practice' ? 'Practice' : 'Unseen'}</td><td className="py-2 pr-3">Yes</td>
          <td className="py-2"><Result kind={outcome(e)} /></td></tr>)}
        {unkeyed.map(e => <tr key={e.id} className="border-t border-outline-variant text-on-surface-variant">
          <td className="py-2 pr-3"><Link href={`/incidents/${encodeURIComponent(e.id)}`}>{e.title}</Link></td>
          <td className="py-2 pr-3"><Chip>{DATASET[e.dataset] ?? e.dataset}</Chip></td>
          <td className="py-2" colSpan={3}>Not used for testing: no answer key</td></tr>)}
        <tr className="border-t border-outline-variant text-on-surface-variant"><td className="py-2 pr-3">Your confirmed incidents (0)</td><td className="py-2" colSpan={4}>After a postmortem, open an incident and choose Confirm the cause. It is then added here.</td></tr>
      </tbody></table></div>
  </div>
}
