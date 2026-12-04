'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { ShowView } from '@/components/live/ShowView'
import { Banner, Button, Card, Chip, ListItem, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { getBudget, type Budget } from '@/lib/live'
import { ensureJudgeCode } from '@/lib/judgeCode'
import { useModels } from '@/lib/models'
import { listShifts, type Shift } from '@/lib/shift'
import { recordingNote, startShow, type Reason } from '@/lib/show'
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
const STATUS: Record<string, string> = { running: 'Running', awaiting_decision: 'Waiting for you', completed: 'Finished', stopped: 'Stopped', failed: 'Stopped: error' }
const REASONS: Reason[] = ['budget', 'model', 'judge', 'readonly', 'busy', 'none']
/** Train it: three unseen incidents one after another, then the agent learns from the ones it got wrong, and you decide whether the new version goes live.
 *  When nothing is running the latest saved batch plays, so the story is always on screen. */
export function TrainPanel() {
  const { health } = useApp()
  const readOnly = !!health?.read_only
  const router = useRouter()
  const params = useSearchParams()
  const shiftId = params.get('shift')
  const rec = params.get('rec')
  const { choice: model } = useModels()
  const [shifts, setShifts] = useState<Shift[] | null>(null)
  const [budget, setBudget] = useState<Budget | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = useCallback(() => { listShifts().then(setShifts).catch(() => setShifts([])) }, [])
  useEffect(() => { refresh() }, [refresh, shiftId])
  const pullBudget = useCallback(() => { getBudget(undefined, model).then(setBudget).catch(() => setBudget(null)) }, [model])
  useEffect(() => { pullBudget() }, [pullBudget, shiftId])
  useEffect(() => {  // refresh after model calls, at most every 3 seconds
    let last = 0, timer: number | undefined
    const on = () => { const wait = Math.max(0, 3000 - (Date.now() - last)); window.clearTimeout(timer); timer = window.setTimeout(() => { last = Date.now(); pullBudget() }, wait) }
    window.addEventListener('iiq:model-call', on)
    return () => { window.removeEventListener('iiq:model-call', on); window.clearTimeout(timer) }
  }, [pullBudget])
  const active = shifts?.find(s => s.status === 'running' || s.status === 'awaiting_decision') ?? null
  const latest = shifts?.[0] ?? null
  const shownId = shiftId ?? active?.id ?? latest?.id ?? null
  const go = (id: string, reason?: string) => router.replace(`/agent?shift=${encodeURIComponent(id)}${reason ? `&rec=${reason}` : ''}#train`, { scroll: false })
  const train = async () => {
    setError('')
    if (health?.judge?.enabled && !(await ensureJudgeCode())) return
    setBusy(true)
    try {
      const t = await startShow({ model, readOnly })
      if (t.id === null) setError('Nothing can start now, and there is no saved batch to play.')
      else { go(t.id, t.recording ? t.reason : undefined); refresh() }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const shownShift = shifts?.find(s => s.id === shownId)
  const reason = rec && (REASONS as string[]).includes(rec) ? (rec as Reason) : null
  const note = reason && shownShift ? recordingNote(reason, shownShift.created_at) : null
  const saved = useMemo(() => (shifts ?? []).filter(s => s.status !== 'running' && s.status !== 'awaiting_decision'), [shifts])
  return <div className="flex flex-col gap-4">
    <Card variant="filled" large className="flex flex-wrap items-center gap-4">
      <div className="min-w-[260px] flex-1"><h3 className="m-0 text-title-l text-on-surface">Train it on 3 unseen incidents</h3>
        <p className="m-0 text-body-m text-on-surface-variant">Three incidents it has never seen (one from Amazon PetShop, one from RCAEval, one example case) stream in, one after another. The agent investigates each and the referee checks it. Then it learns from the ones it got wrong, and you decide whether the new version goes live. The incidents it got wrong are tried again with the new version.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        {budget?.available && budget.limited && budget.remaining != null && <Chip icon={<Icon name="bolt" size={16} />}>Free requests left today: {budget.remaining}</Chip>}
        {!readOnly && <Button variant="filled" icon={<Icon name={busy ? 'progress_activity' : 'model_training'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />} disabled={busy || !!active} onClick={() => void train()}>{busy ? 'Starting\u2026' : 'Train it on 3 unseen incidents'}</Button>}
      </div>
    </Card>
    {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
    {shifts === null ? <Skeleton className="h-48 w-full" />
      : shownId ? <ShowView key={shownId} shiftId={shownId} readOnly={readOnly} note={note} onRunAgain={() => void train()} runAgainBusy={busy || !!active} />
        : <Card variant="outlined" large className="grid min-h-40 place-items-center text-center"><div className="flex flex-col gap-3"><Icon name="model_training" size={40} className="mx-auto text-primary" /><p className="m-0 max-w-[60ch] text-body-l text-on-surface">{readOnly ? 'No saved batch is in this demo yet.' : 'It has not been trained yet. Train it on 3 unseen incidents to watch it learn.'}</p></div></Card>}
    {saved.length > 0 && <details className="rounded-md border border-outline-variant bg-surface px-4 py-3">
      <summary className="cursor-pointer text-title-s text-on-surface">Earlier batches</summary>
      <Card variant="outlined" className="mt-3 overflow-hidden !p-0"><ul className="m-0 list-none p-0">{saved.map((x, i) => <li key={x.id}>{i > 0 && <hr className="m-0 h-px border-0 bg-outline-variant" />}
        <ListItem lines={2} selected={x.id === shownId} onClick={() => go(x.id)} leading={<Icon name="model_training" size={24} />} headline={`Batch of ${x.incidents} unseen incidents`}
          supporting={`${when(x.created_at)}${x.champion_end && x.champion_end !== x.champion_start ? ' \u00b7 a new version took over' : ''}`} trailing={<Chip selected={false}>{STATUS[x.status] ?? x.status}</Chip>} /></li>)}</ul></Card>
    </details>}
  </div>
}
