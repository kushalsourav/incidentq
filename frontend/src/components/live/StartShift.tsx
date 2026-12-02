'use client'
import { useEffect, useState } from 'react'
import { FadeUp } from '@/components/motion'
import { ModelPicker } from '@/components/ModelPicker'
import { Banner, Button, Card, SegmentedButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { planShift, startShift, type ShiftPlan } from '@/lib/shift'
const COUNTS = [3, 5, 8]
/** The one button: start a shift. The plan says what it could cost at most before anything runs. */
export function StartShift({ model, readOnly, blocked, onStarted }: { model: string; readOnly: boolean; blocked: boolean; onStarted: (id: string) => void }) {
  const [n, setN] = useState(5)
  const [plan, setPlan] = useState<ShiftPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setPlan(null); planShift(n, model).then(setPlan).catch(() => setPlan({ available: false, reason: 'The plan could not be read.', incidents: n, champion: '' })) }, [n, model, blocked])
  const go = async () => {
    setBusy(true); setError('')
    try { onStarted((await startShift(n, model)).id) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const judgeLeft = plan?.judge ? plan.judge.shifts_limit - plan.judge.shifts_used : null
  const enough = plan?.available && plan.sufficient !== false && (plan.available_incidents ?? 1) > 0 && judgeLeft !== 0
  const reason = !plan ? '' : !plan.available ? (plan.reason ?? '') : plan.sufficient === false ? `Not enough free-model requests are left today for ${n} incidents. Try fewer.` : (plan.available_incidents ?? 1) === 0 ? 'No unseen PetShop incident is imported.' : judgeLeft === 0 ? 'Today\u2019s shifts for all judges are used up. Saved shifts still replay below.' : ''
  return <FadeUp><Card variant="filled" large className="space-y-4">
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-[260px] flex-1 space-y-1"><h2 className="m-0 flex items-center gap-2 text-title-l text-on-surface"><Icon name="local_fire_department" fill className="text-primary" />Start a shift</h2>
        <p className="m-0 text-body-m text-on-surface-variant">Unseen real AWS incidents stream in one after another. The champion{plan?.champion ? ` (${plan.champion})` : ''} investigates each one, the referee judges it, and a proven cause gets a simulated repair. Failures go into a bank. When two have gathered, or the shift ends with one, the improver learns from them together. You decide whether to promote what it drafts.</p></div>
      <div className="flex flex-col items-end gap-2">
        <SegmentedButton ariaLabel="How many incidents" value={String(n)} onChange={v => setN(Number(v))} options={COUNTS.map(c => ({ value: String(c), label: `${c} incidents` }))} />
        <ModelPicker disabled={readOnly} />
        <Button variant="filled" icon={<Icon name="play_arrow" size={18} />} disabled={readOnly || busy || blocked || !enough} onClick={go} title={reason}>Start a shift</Button></div></div>
    {readOnly && <Banner icon={<Icon name="lock" />}>This is a read-only demo. Starting a shift is switched off, but saved shifts replay below.</Banner>}
    {blocked && <Banner icon={<Icon name="hourglass_top" />}>A shift or a run is still going. Finish it first.</Banner>}
    {plan && <p className="m-0 text-label-m text-on-surface-variant" aria-live="polite">{plan.available
      ? <>At most <b className="font-medium text-on-surface">{plan.total}</b> model requests could be spent{plan.parts ? ` (investigations ${plan.parts.incidents}, improver ${plan.parts.improver}, the new version on the test set ${plan.parts.candidate_benchmarks}${plan.parts.champion_benchmarks ? `, the champion on it ${plan.parts.champion_benchmarks}` : ''}, trying the failures again ${plan.parts.failure_bank_reruns})` : ''}.
          {plan.limited ? <> Free requests left today: <b className="font-medium text-on-surface">{plan.remaining}</b>{plan.limit ? ` of ${plan.limit}` : ''}, plus a reserve of {plan.reserve}.</> : ' This model has no daily limit.'}
          {plan.champion_rerun && plan.champion_rerun.length > 0 ? ` The champion is measured again first: ${plan.champion_rerun.join('; ')}.` : ''}
          {judgeLeft != null ? ` Shifts left today for all judges: ${judgeLeft}.` : ''}
          {' '}The test set is fixed and small ({plan.test_set ? `${plan.test_set['petshop/dev']} real AWS development cases, ${plan.test_set['petshop/heldout']} held out, ${plan.test_set['controlled/dev']} training cases` : ''}), the same for both versions, and never one of the incidents streamed.</>
      : plan.reason}</p>}
    {reason && plan?.available && <p className="m-0 text-label-m text-error" role="status">{reason}</p>}
    {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
  </Card></FadeUp>
}
