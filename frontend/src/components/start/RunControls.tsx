'use client'
import { useEffect, useMemo, useState } from 'react'
import { Button, Card, Select } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { providerName } from '@/lib/answeredBy'
import { getCatalog, type Catalog } from '@/lib/catalog'
import { planLoop, type LoopPlan } from '@/lib/loop'
import { useModels, type ModelChoice, type ModelChoiceId } from '@/lib/models'
const GROUP: Record<string, string> = { petshop: 'Amazon PetShop', rcaeval: 'RCAEval', loghub: 'LogHub', example: 'Example cases' }
/** The label of one model in the menu: Automatic, or the model's own id and who serves it. */
const modelLabel = (c: ModelChoice) => (c.id === 'auto' ? 'Automatic (OpenRouter, then Gemini)' : `${c.model ?? c.label} \u00b7 ${providerName(c.provider ?? c.id)}`)
/** The only two choices for a run, the one button, and what it will cost. While a run goes, the choices are locked and a link stops it after the current step. */
export function RunControls({ sample, onSample, running, busy, disabled, onRun, onStop, readOnly }: { sample: string; onSample: (id: string) => void; running: boolean; busy: boolean; disabled: boolean; onRun: () => void; onStop: () => void; readOnly: boolean }) {
  const { list, choice, setChoice } = useModels()
  const [cat, setCat] = useState<Catalog | null>(null)
  const [plan, setPlan] = useState<LoopPlan | null>(null)
  useEffect(() => { getCatalog().then(setCat).catch(() => setCat({ datasets: [], incidents: [] })) }, [])
  useEffect(() => {
    if (!sample) return
    let live = true
    const pull = () => planLoop(sample, choice).then(p => { if (live) setPlan(p) }).catch(() => { if (live) setPlan(null) })
    void pull()
    const again = () => void pull()
    window.addEventListener('iiq:model-call', again)  // the count of requests left follows every model call
    return () => { live = false; window.removeEventListener('iiq:model-call', again) }
  }, [sample, choice, running])
  const models = useMemo(() => (list?.choices ?? []).filter(c => c.id === 'auto' || c.configured), [list])
  const samples = useMemo(() => (cat?.datasets ?? []).filter(d => d.samples.length > 0), [cat])
  const [lo, hi] = plan?.typical ?? [150, 250]
  const note = plan?.mode === 'recording' ? (plan.reason === 'model' ? 'No model is set up on this server, so a recording plays.' : 'Today\u2019s free requests are used up, so a recording plays.')
    : plan?.mode === 'investigate' ? 'Not enough free requests for the learning steps today: this run stops after the repair.' : null
  return <Card variant="filled" large className="flex flex-col gap-4" aria-label="Run a sample">
    <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-1"><span className="text-label-l text-on-surface-variant" id="run-sample-label">Sample</span>
        <Select aria-label="Sample" value={sample} onChange={e => onSample(e.target.value)} disabled={running || busy}>
          {samples.flatMap(d => [<option key={`h-${d.id}`} value={`header-${d.id}`} disabled>{GROUP[d.id] ?? d.name}</option>, ...d.samples.map(s => <option key={s.id} value={s.id} disabled={!s.available}>{s.title}{s.available ? '' : ' (not imported yet)'}</option>)])}
        </Select></div>
      <div className="flex min-w-0 flex-col gap-1"><span className="text-label-l text-on-surface-variant" id="run-model-label">Model</span>
        <Select aria-label="Model" value={choice} onChange={e => setChoice(e.target.value as ModelChoiceId)} disabled={running || busy}>
          {models.map(c => <option key={c.id} value={c.id} disabled={!c.available}>{modelLabel(c)}{c.available ? '' : ' (not available now)'}</option>)}
        </Select></div>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-[240px] flex-1">
        <p className="m-0 text-body-m text-on-surface">This run uses about {lo}\u2013{hi} free requests{plan?.remaining != null ? ` \u00b7 ${plan.remaining} left today` : ''}</p>
        {note && <p className="m-0 text-label-m text-on-surface-variant">{note}</p>}
        {readOnly && <p className="m-0 text-label-m text-on-surface-variant">This is a read-only demo: a recording plays.</p>}
      </div>
      {running && <button type="button" className="state-layer rounded-full px-3 py-1 text-label-l text-primary" onClick={onStop}>Stop after this step</button>}
      <Button variant="filled" disabled={disabled || running || busy || !sample} onClick={onRun} icon={<Icon name={running || busy ? 'progress_activity' : 'play_arrow'} size={18} className={running || busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>{running || busy ? 'Running\u2026' : 'Run'}</Button>
    </div>
  </Card>
}
