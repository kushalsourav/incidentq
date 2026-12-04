'use client'
/** "Try it on real AWS outages": one call that starts a batch, or, when it cannot run today, points at the latest saved one and says why. */
import { listShifts, planShift, startShift, type Shift } from './shift'
export const SHOW_INCIDENTS = 3
export const SHOW_SPEED = 4
export type Reason = 'budget' | 'model' | 'judge' | 'readonly' | 'busy' | 'none'
export type ShowTarget = { id: string; recording: false } | { id: string; recording: true; reason: Reason; at: string } | { id: null; reason: Reason }
const dayOf = (s: Shift) => s.created_at
export const recordingNote = (reason: Reason, at: string): string => {
  const date = new Date(at).toLocaleDateString([], { dateStyle: 'long' })
  const why = reason === 'budget' ? 'Today\u2019s free requests are used up.' : reason === 'judge' ? 'Today\u2019s batches for all judges are used up.' : reason === 'model' ? 'No model is set up on this server.' : reason === 'readonly' ? 'This is a read-only demo.' : 'A batch is already running.'
  return `${why} This is a recording of a real run from ${date}.`
}
async function latestSaved(): Promise<Shift | null> {
  const all = await listShifts().catch(() => [] as Shift[])
  return all.find(s => s.status === 'completed') ?? all.find(s => s.status === 'stopped') ?? null
}
/** Starts a fresh batch with the fixed defaults (3 unseen incidents picked at random, 4x, the current version). Falls back to the latest recording. */
export async function startShow(opts: { model?: string; readOnly?: boolean } = {}): Promise<ShowTarget> {
  const fallback = async (reason: Reason): Promise<ShowTarget> => { const s = await latestSaved(); return s ? { id: s.id, recording: true, reason, at: dayOf(s) } : { id: null, reason } }
  if (opts.readOnly) return fallback('readonly')
  const plan = await planShift(SHOW_INCIDENTS, opts.model).catch(() => null)
  if (!plan || !plan.available) return fallback('model')
  if (plan.sufficient === false) return fallback('budget')
  if (plan.judge && plan.judge.shifts_used >= plan.judge.shifts_limit) return fallback('judge')
  if ((plan.available_incidents ?? 1) === 0) return fallback('none')
  try { return { id: (await startShift(SHOW_INCIDENTS, opts.model, undefined, { random: true, speed: SHOW_SPEED })).id, recording: false } } catch (e) {
    if (e instanceof Error && /still active|waiting for a decision/i.test(e.message)) return fallback('busy')
    throw e
  }
}
