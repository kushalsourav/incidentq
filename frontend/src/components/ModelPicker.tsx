'use client'
import { cx } from '@/components/ui'
import { Select } from '@/components/ui'
import { choiceLine, isChoiceId, showPicker, useModels } from '@/lib/models'
export const NOT_BENCHMARKED = 'Gemini is not the model the benchmarks measured.'
/** Which model answers the next run. Hidden until Gemini keys have been added, because until then there is nothing to choose. */
export function ModelPicker({ className, disabled }: { className?: string; disabled?: boolean }) {
  const { list, choice, setChoice } = useModels()
  if (!list || !showPicker(list)) return null
  return <div className={cx('flex flex-col gap-1', className)}>
    <Select label="Model" aria-label="Model for the next run" value={choice} disabled={disabled} className="w-full min-[700px]:w-[360px]" onChange={e => { if (isChoiceId(e.target.value)) setChoice(e.target.value) }}>
      {list.choices.map(c => <option key={c.id} value={c.id} disabled={!c.available}>{choiceLine(c)}</option>)}</Select>
    {choice === 'gemini' && <span className="text-label-m text-on-surface-variant">{NOT_BENCHMARKED}</span>}
  </div>
}
