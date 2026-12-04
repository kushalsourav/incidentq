'use client'
/** Start one sample incident, or fall back to its recording when it cannot run today. */
import type { Sample } from '@/components/start/SamplePicker'
import { getBudget, startLive } from './live'
export type SampleTarget = { runId: string; recording: false } | { runId: string; recording: true; reason: 'budget' | 'model' | 'readonly'; at: string } | { runId: null; reason: 'budget' | 'model' | 'readonly' | 'none' }
export const SAMPLE_SPEED = 30
export const recordedNote = (reason: 'budget' | 'model' | 'readonly', at: string) => {
  const date = new Date(at).toLocaleDateString([], { dateStyle: 'long' })
  const why = reason === 'budget' ? 'Today\u2019s free requests are used up.' : reason === 'model' ? 'No model is set up on this server.' : 'This is a read-only demo.'
  return `${why} This is a recording of a real run from ${date}.`
}
export async function runSample(s: Sample, opts: { model?: string; readOnly?: boolean }): Promise<SampleTarget> {
  const recording = (reason: 'budget' | 'model' | 'readonly'): SampleTarget => (s.last_run ? { runId: s.last_run.run_id, recording: true, reason, at: s.last_run.at } : { runId: null, reason })
  if (opts.readOnly) return recording('readonly')
  const budget = await getBudget(undefined, opts.model).catch(() => null)
  if (!budget || !budget.available) return recording('model')
  if (budget.sufficient_for_investigation === false) return recording('budget')
  const r = await startLive(SAMPLE_SPEED, { dataset: s.dataset, issue: s.id, fullLoop: false, model: opts.model })
  return { runId: r.id, recording: false }
}
