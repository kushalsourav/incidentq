'use client'
import { answeredByText, DIFFERENT_MODEL_NOTE, differsFromBenchmarks, type AnsweredByItem } from '@/lib/answeredBy'
import { cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
/** "Answered by <model> via <provider>" from the saved record, plus a plain note when the model is not the one the benchmarks measured. Renders nothing when no answer was recorded. */
export function AnsweredBy({ items, pinnedProvider, className }: { items: AnsweredByItem[] | undefined | null; pinnedProvider?: string | null; className?: string }) {
  const text = answeredByText(items)
  if (!text) return null
  const different = differsFromBenchmarks(items, pinnedProvider)
  return <span className={cx('inline-flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
    <span>{text}</span>
    {different && <span className="inline-flex items-center gap-1 rounded-sm bg-tertiary-container px-2 py-0.5 text-label-m text-on-tertiary-container"><Icon name="swap_horiz" size={16} />{DIFFERENT_MODEL_NOTE}</span>}
  </span>
}
